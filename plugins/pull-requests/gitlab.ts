// GitLab, on gitlab.com and on hosts of one's own: merge requests, pipeline jobs, discussions. All through the REST API,
// whose fields change less between versions than those of GraphQL.

import { checkValue } from "@earendil-works/pi-roam/v1";
import { type Api, below, count, HostError, inTime, type Json, link, list, record, short, string, time } from "./api.ts";
import {
	type Check,
	type Details,
	type File,
	type Job,
	type LineComment,
	type MergeMethod,
	type Note,
	type Ref,
	RepoName,
	type Run,
	type Summary,
	type Thread,
	type Which,
} from "./contract.ts";
import { type Adapter, leavesOpen, within } from "./host.ts";

/** The most of one list that GitLab answers at once, and how many such pages are read of one. */
const PAGE = 100;
const PAGES = 20;

const project = (repo: string) => `projects/${encodeURIComponent(repo)}`;
const request = ({ repo, number }: Pick<Ref, "repo" | "number">) => `${project(repo)}/merge_requests/${number}`;

/** Reads a list page by page. `cut`: there may be more. */
async function pages(api: Api, path: string): Promise<{ readonly rows: readonly Json[]; readonly cut: boolean }> {
	const rows: Json[] = [];
	for (let page = 1; page <= PAGES; page++) {
		const some = list(await api.maybe(`${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE}&page=${page}`));
		rows.push(...some.map(record));
		if (some.length < PAGE) return { rows, cut: false };
	}
	return { rows, cut: true };
}

/** The repository of a merge request in a list, from its whole reference: `group/name!12`. */
const repoOf = (merge: Json) => string(below(merge, "references").full).replace(/!\d+$/, "");

/** `from`: the repository its branch is in, when that is another one. */
function summaryOf(host: string, repo: string, merge: Json, from = ""): Summary {
	const states: Readonly<Record<string, Summary["state"]>> = { merged: "merged", closed: "closed" };
	const branch = string(merge.source_branch);
	return {
		provider: "gitlab",
		ref: { host, repo, number: count(merge.iid) ?? 0 },
		title: string(merge.title),
		url: link(merge.web_url),
		state: states[string(merge.state)] ?? "open",
		draft: (merge.draft ?? merge.work_in_progress) === true,
		author: string(below(merge, "author").username),
		source: from === "" ? branch : `${from}:${branch}`,
		target: string(merge.target_branch),
		updatedAt: time(merge.updated_at),
	};
}

function mergeState(merge: Json): Details["merge"]["state"] {
	const why = string(merge.detailed_merge_status);
	switch (why) {
		case "mergeable":
			return "ready";
		case "conflict":
		case "broken_status":
			return "conflict";
		case "need_rebase":
			return "behind";
		case "draft_status":
			return "draft";
		case "checking":
		case "unchecked":
		case "preparing":
		case "approvals_syncing":
			return "checking";
		case "":
			// GitLab before 15.6.
			return merge.has_conflicts === true ? "conflict" : merge.merge_status === "can_be_merged" ? "ready" : "checking";
		default:
			return "blocked";
	}
}

/** GitLab itself decides between a merge commit, a rebase and a fast-forward; a person may only squash or not. */
function methodsOf(squash: string): MergeMethod[] {
	switch (squash) {
		case "never":
			return ["merge"];
		case "always":
			return ["squash"];
		case "default_on":
			return ["squash", "merge"];
		default:
			return ["merge", "squash"];
	}
}

function stateOf(job: Json): Check["state"] {
	const states: Readonly<Record<string, Check["state"]>> = {
		success: "passed",
		failed: job.allow_failure === true ? "skipped" : "failed",
		canceled: "skipped",
		skipped: "skipped",
		manual: "waiting",
		scheduled: "waiting",
	};
	return states[string(job.status)] ?? "running";
}

const jobName = (job: Json) => [string(job.stage), string(job.name)].filter(Boolean).join(" / ");

function checkOf(job: Json): Check {
	const url = link(job.web_url);
	// The pipeline of a fork's branch may have run in the fork, so the job says itself where it is.
	const [, repo = "", id = ""] = /^\/(.+)\/-\/jobs\/(\d{1,20})$/.exec(url === "" ? "" : new URL(url).pathname) ?? [];
	const logged = typeof job.started_at === "string" && id !== "" && checkValue(RepoName, repo) === undefined;
	return {
		id: string(job.id),
		name: jobName(job),
		state: stateOf(job),
		url,
		...(logged ? { job: { repo, id } } : {}),
	};
}

/** What is not done yet, so that it can be stopped. */
const GOING = ["created", "waiting_for_resource", "preparing", "pending", "running"];
const AGAIN = ["failed", "canceled"];

function runOf(pipeline: Json): Run {
	const status = string(pipeline.status);
	const ref = string(pipeline.ref);
	return {
		id: string(pipeline.id),
		name: [`#${string(pipeline.id)}`, string(pipeline.name)].filter(Boolean).join(" · "),
		branch: ref.replace(/^refs\/merge-requests\/(\d+)\/.*$/, "!$1"),
		event: string(pipeline.source).replaceAll("_", " "),
		state: stateOf(pipeline),
		at: time(pipeline.created_at),
		url: link(pipeline.web_url),
		again: AGAIN.includes(status),
		stop: GOING.includes(status),
	};
}

function jobOf(job: Json): Job {
	const status = string(job.status);
	return {
		id: string(job.id),
		name: jobName(job),
		state: stateOf(job),
		url: link(job.web_url),
		log: typeof job.started_at === "string",
		again: AGAIN.includes(status),
		stop: GOING.includes(status),
	};
}

/** The pipelines of the newest merge request of `branch`: GitLab keeps them under a name of their own. */
async function requestRuns(api: Api, repo: string, branch: string): Promise<readonly Json[]> {
	const named = `source_branch=${encodeURIComponent(branch)}&order_by=updated_at&per_page=20`;
	const merges = list(await api.maybe(`${project(repo)}/merge_requests?${named}`)).map(record);
	// A fork may have a branch of that name too.
	const merge = record(merges.find((each) => each.source_project_id === each.target_project_id));
	const number = count(merge.iid);
	if (number === undefined) return [];
	const rows = list(await api.maybe(`${project(repo)}/merge_requests/${number}/pipelines?per_page=30`)).map(record);
	// One of a fork is read and run there.
	return rows.filter((row) => row.project_id === merge.target_project_id);
}

function fileOf(diff: Json): File {
	const [path, before] = [string(diff.new_path), string(diff.old_path)];
	const patch = string(diff.diff);
	const lines = patch.split("\n");
	return {
		path,
		...(before === "" || before === path ? {} : { from: before }),
		state: diff.new_file === true ? "added" : diff.deleted_file === true ? "removed" : diff.renamed_file === true ? "renamed" : "modified",
		added: lines.filter((line) => line.startsWith("+")).length,
		removed: lines.filter((line) => line.startsWith("-")).length,
		patch,
	};
}

/**
 * Whether the account's comment `body` is on the request at `at`, on `line` if one is given: asked when GitLab gave no
 * answer to it. `undefined`: that can't be known either.
 */
async function isThere(api: Api, at: string, body: string, line?: LineComment): Promise<boolean | undefined> {
	try {
		const { rows, cut } = await pages(api, `${at}/discussions`);
		const there = rows.some((row) => {
			const note = record(list(row.notes)[0]);
			const position = below(note, "position");
			const same =
				line === undefined
					? note.position === undefined || note.position === null
					: position.new_path === line.path && count(position.old_line) === line.old && count(position.new_line) === line.new;
			return same && note.body === body && below(note, "author").username === api.account.login;
		});
		return there || (cut ? undefined : false);
	} catch {
		return undefined;
	}
}

/** Where a line comment belongs in the changes `version`. */
function positionOf(version: Json, { path, from, old, new: now }: LineComment): Json {
	return {
		position_type: "text",
		base_sha: version.base_commit_sha,
		start_sha: version.start_commit_sha,
		head_sha: version.head_commit_sha,
		new_path: path,
		old_path: from ?? path,
		...(old === undefined ? {} : { old_line: old }),
		...(now === undefined ? {} : { new_line: now }),
	};
}

const LISTS: Readonly<Record<Which, string>> = {
	open: "state=opened",
	review: "state=opened&reviewer_id=",
	mine: "state=all&author_id=",
	merged: "state=merged",
};

/** What the pipeline of the newest commit ran: its jobs, and the pipelines they started. */
async function checksOf(api: Api, repo: string, merge: Json) {
	const pipeline = record(merge.head_pipeline);
	const id = count(pipeline.id);
	// An older commit's pipeline says nothing about this one. One for the merged result has a commit of its own.
	const older = pipeline.source !== "merge_request_event" && pipeline.sha !== undefined && pipeline.sha !== merge.sha;
	if (id === undefined || older) return { checks: [], cut: false };
	const at = `projects/${count(pipeline.project_id) ?? encodeURIComponent(repo)}/pipelines/${id}`;
	const [jobs, bridges] = await Promise.all([pages(api, `${at}/jobs`), pages(api, `${at}/bridges`)]);
	const checks = [...jobs.rows, ...bridges.rows].map(checkOf);
	// A pipeline that can't be made has no jobs, only its own failure.
	const none = checks.length === 0 ? [checkOf({ ...pipeline, name: "pipeline" })] : checks;
	return { checks: none, cut: jobs.cut || bridges.cut };
}

const WHO = (note: Json) => below(note, "author");

export const gitlab: Adapter = {
	find: async (api, repo, branch, heads) => {
		const { host } = api.account;
		const own = record(await api.rest("GET", project(repo)));
		const parent = record(own.forked_from_project);
		const parentRepo = string(parent.path_with_namespace);
		const places = [...(parentRepo === "" ? [] : [parentRepo]), repo];
		const named = `source_branch=${encodeURIComponent(branch)}&order_by=updated_at&per_page=20`;
		const [whole, there, ...lists] = await Promise.all([
			parentRepo === "" ? undefined : api.maybe(project(parentRepo)),
			api.maybe(`${project(repo)}/repository/branches/${encodeURIComponent(branch)}`),
			...places.map((place) => api.maybe(`${project(place)}/merge_requests?${named}`)),
		]);
		const requests = lists.flatMap((answer, at) =>
			list(answer)
				.map(record)
				// Of a branch in the repository itself, or in this fork of it. Others have branches of that name too.
				.filter((merge) =>
					merge.source_project_id === merge.target_project_id
						? heads.has(places[at]!.toLowerCase())
						: merge.source_project_id === own.id,
				)
				.map((merge) =>
					summaryOf(host, places[at]!, merge, merge.source_project_id === merge.target_project_id ? "" : repo),
				),
		);
		const targets = [record(whole), own]
			.filter((place) => place.id !== undefined && place.archived !== true)
			.map((place) => ({ repo: string(place.path_with_namespace), base: string(place.default_branch) }));
		return { requests, targets, pushed: string(below(there, "commit").id) || undefined };
	},

	read: async (api, ref) => {
		const at = request(ref);
		const merge = record(await api.rest("GET", at));
		const [place, approvals, discussions, { checks, cut }] = await Promise.all([
			api.maybe(project(ref.repo)),
			api.maybe(`${at}/approvals`),
			pages(api, `${at}/discussions`),
			checksOf(api, ref.repo, merge),
		]);
		const other = merge.source_project_id !== merge.target_project_id;
		const from = other ? record(await api.maybe(`projects/${count(merge.source_project_id) ?? 0}`)) : {};
		const summary = summaryOf(ref.host, ref.repo, merge, string(from.path_with_namespace));
		const open = summary.state === "open";
		const url = summary.url;
		const noteOf = (note: Json): Note => ({
			id: string(note.id),
			author: string(WHO(note).username),
			...short(note.body),
			at: time(note.created_at),
			url: url === "" ? "" : `${url}#note_${string(note.id)}`,
		});
		const said = discussions.rows
			.map((row) => ({
				id: string(row.id),
				alone: row.individual_note === true,
				notes: list(row.notes)
					.map(record)
					// What GitLab itself notes down, such as a new commit.
					.filter((note) => note.system !== true),
			}))
			.filter(({ notes }) => notes.length > 0);
		const threads = said
			.filter(({ alone }) => !alone)
			.map(({ id, notes }): Thread => {
				const position = below(notes[0], "position");
				const path = string(position.new_path) || string(position.old_path);
				const line = count(position.new_line) ?? count(position.old_line);
				const open = notes.filter((note) => note.resolvable === true);
				return {
					id,
					...(path === "" ? {} : { path }),
					...(line === undefined ? {} : { line }),
					resolved: open.length > 0 && open.every((note) => note.resolved === true),
					resolvable: open.length > 0,
					notes: notes.map(noteOf),
				};
			});
		const head = string(merge.sha);
		const given = record(approvals);
		const approvers = list(given.approved_by).map((each) => string(below(each, "user").username));
		const needed = count(given.approvals_left) ?? 0;
		const { body, cut: bodyCut } = short(merge.description);
		const state = mergeState(merge);
		const details: Details = {
			summary,
			head,
			body,
			bodyCut,
			merge: {
				state: open ? state : "closed",
				why: string(merge.detailed_merge_status).replaceAll("_", " "),
				methods: open && head !== "" && below(merge, "user").can_merge === true ? methodsOf(string(record(place).squash_option)) : [],
			},
			review: {
				state:
					merge.detailed_merge_status === "requested_changes"
						? "changes"
						: needed > 0
							? "needed"
							: approvers.length > 0
								? "approved"
								: "none",
				approvers,
				offered: open && head !== "" && given.user_can_approve === true && given.user_has_approved !== true,
				// Its REST API has no way to.
				changes: false,
			},
			checks,
			threads,
			notes: inTime(said.filter(({ alone }) => alone).flatMap(({ notes }) => notes.map(noteOf))),
			cut: cut || discussions.cut,
		};
		const authors = new Map(
			said.flatMap(({ notes }) => notes.map((note) => [string(note.id), count(WHO(note).id)] as const)),
		);
		return { details, outsiders: (ids) => outsidersOf(api, ref.repo, authors, ids) };
	},

	act: async (api, ref, action) => {
		const at = request(ref);
		switch (action.kind) {
			case "comment":
				await api.rest("POST", `${at}/notes`, { body: action.body });
				return;
			case "reply":
				await api.rest("POST", `${at}/discussions/${encodeURIComponent(action.thread)}/notes`, { body: action.body });
				return;
			case "resolve":
				await api.rest("PUT", `${at}/discussions/${encodeURIComponent(action.thread)}`, { resolved: action.resolved });
				return;
			case "approve":
				await api.rest("POST", `${at}/approve`, { sha: action.head });
				return;
			case "merge":
				await api.rest("PUT", `${at}/merge`, { sha: action.head, squash: action.method === "squash" });
		}
	},

	create: async (api, { source, branch, repo, base, title, body, draft }) => {
		const target = source === repo ? undefined : count(record(await api.rest("GET", project(repo))).id);
		const made = await api.rest("POST", `${project(source)}/merge_requests`, {
			source_branch: branch,
			target_branch: base,
			title: draft && !/^draft:/i.test(title) ? `Draft: ${title}` : title,
			description: body,
			...(target === undefined ? {} : { target_project_id: target }),
		});
		return count(record(made).iid) ?? 0;
	},

	list: async (api, repo, which) => {
		const mine = which === "review" || which === "mine";
		const me = mine ? string(record(await api.rest("GET", "user")).id) : "";
		const asked = `${LISTS[which]}${me}&scope=all&order_by=updated_at&per_page=50`;
		const rows = list(await api.rest("GET", `${project(repo)}/merge_requests?${asked}`)).map(record);
		return { requests: rows.map((merge) => summaryOf(api.account.host, repo, merge)), cut: rows.length === 50 };
	},

	files: async (api, ref) => {
		const versions = `${request(ref)}/versions`;
		// The newest one first. Asked by its number, its changes are those of one commit.
		const newest = count(record(list(await api.rest("GET", `${versions}?per_page=1`))[0]).id);
		if (newest === undefined) return { head: "", version: "", files: [], cut: false };
		const version = record(await api.rest("GET", `${versions}/${newest}`));
		const files = within(list(version.diffs).map(record).map(fileOf));
		return { head: string(version.head_commit_sha), version: String(newest), files, cut: version.state === "overflow" };
	},

	review: async (api, ref, { head, version: seen, verdict, body, comments }) => {
		const at = request(ref);
		if (verdict === "changes") throw new HostError(0, "changes can only be asked for on its own page");
		// Checked before anything is sent: a review that approves is whole or not at all, as far as can be known.
		if (verdict === "approve" && record(await api.rest("GET", at)).sha !== head) throw new HostError(409, "new commits");
		const { rows } = comments.length === 0 ? { rows: [] } : await pages(api, `${at}/versions`);
		const version = rows.find((row) => string(row.id) === seen && row.head_commit_sha === head);
		if (comments.length > 0 && version === undefined) throw new HostError(409, "the commit is not in it any more");
		let sent = 0;
		const stopped = (failure: unknown, said: boolean, unsure: boolean) => {
			if (sent === 0 && !said && !unsure) throw failure;
			return { comments: sent, body: said, failure, unsure };
		};
		/** Writes one; what it failed with, and whether it may be there all the same. */
		const write = async (path: string, text: Json & { readonly body: string }, line?: LineComment) => {
			try {
				await api.rest("POST", `${at}/${path}`, text);
				return undefined;
			} catch (failure) {
				if (!leavesOpen(failure)) return { failure, unsure: false };
				const there = await isThere(api, at, text.body, line);
				return there === true ? undefined : { failure, unsure: there === undefined };
			}
		};
		for (const comment of comments) {
			const no = await write("discussions", { body: comment.body, position: positionOf(version!, comment) }, comment);
			if (no !== undefined) return stopped(no.failure, false, no.unsure);
			sent++;
		}
		const said = body.trim() !== "";
		const no = said ? await write("notes", { body }) : undefined;
		if (no !== undefined) return stopped(no.failure, false, no.unsure);
		try {
			// Once more does no harm, so an open end needs no care.
			if (verdict === "approve") await api.rest("POST", `${at}/approve`, { sha: head });
		} catch (failure) {
			return stopped(failure, said, false);
		}
		return { comments: sent, body: true };
	},

	runs: async (api, repo, of) => {
		const branch =
			of.kind === "branch" ? of.branch : of.kind === "default" ? string(record(await api.rest("GET", project(repo))).default_branch) : "";
		const only = branch === "" ? "" : `&ref=${encodeURIComponent(branch)}`;
		const [own, more] = await Promise.all([
			api.rest("GET", `${project(repo)}/pipelines?order_by=id&per_page=30${only}`),
			of.kind === "branch" ? requestRuns(api, repo, branch) : [],
		]);
		const rows = new Map([...list(own).map(record), ...more].map((row) => [count(row.id) ?? 0, row]));
		const newest = [...rows].sort(([one], [other]) => other - one).slice(0, 30);
		// Who may depends on the branch's protection too: GitLab says so when asked.
		return { runs: newest.map(([, row]) => runOf(row)), may: true };
	},

	jobs: async (api, repo, run) => {
		const at = `${project(repo)}/pipelines/${run}`;
		const [own, jobs, bridges] = await Promise.all([
			api.rest("GET", at),
			pages(api, `${at}/jobs`),
			pages(api, `${at}/bridges`),
		]);
		const rows = [...jobs.rows, ...bridges.rows].sort((one, other) => (count(one.id) ?? 0) - (count(other.id) ?? 0));
		const bridge = new Set(bridges.rows);
		return {
			run: runOf(record(own)),
			// A pipeline that another one started is no job: it has no log, and is run again there.
			jobs: rows.map((row) => (bridge.has(row) ? { ...jobOf(row), log: false, again: false, stop: false } : jobOf(row))),
			cut: jobs.cut || bridges.cut,
		};
	},

	log: (api, repo, job, most) => api.tail(`${project(repo)}/jobs/${job}/trace`, most),

	control: async (api, repo, { kind, id }) => {
		const paths = {
			retryRun: `pipelines/${id}/retry`,
			cancelRun: `pipelines/${id}/cancel`,
			retryJob: `jobs/${id}/retry`,
			cancelJob: `jobs/${id}/cancel`,
		};
		await api.rest("POST", `${project(repo)}/${paths[kind]}`);
	},

	// `glab` has one account for a host, so there is nothing to choose from.
	rank: async () => 1,

	waiting: async (api) => {
		const me = count(record(await api.rest("GET", "user")).id) ?? 0;
		const open = "state=opened&scope=all&order_by=updated_at&per_page=50";
		const [mine, review] = await Promise.all(
			["author_id", "reviewer_id"].map(async (who) => list(await api.rest("GET", `merge_requests?${open}&${who}=${me}`))),
		);
		const rows = (found: readonly unknown[] = []) =>
			found.map(record).map((merge) => summaryOf(api.account.host, repoOf(merge), merge));
		return { mine: rows(mine), review: rows(review), cut: [mine, review].some((found) => found?.length === 50) };
	},
};

/** Those of the comments `ids` whose `authors` are no members of the project `repo`, nor of a group above it. */
async function outsidersOf(
	api: Api,
	repo: string,
	authors: ReadonlyMap<string, number | undefined>,
	ids: readonly string[],
): Promise<ReadonlySet<string>> {
	const members = new Map<number | undefined, boolean>([[undefined, false]]);
	for (const author of new Set(ids.map((id) => authors.get(id)))) {
		if (members.has(author)) continue;
		members.set(author, (await api.maybe(`${project(repo)}/members/all/${author}`)) !== undefined);
	}
	return new Set(ids.filter((id) => members.get(authors.get(id)) !== true));
}

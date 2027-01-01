// GitHub, also GitHub Enterprise: pull requests, check runs and statuses, review threads.

import { type Api, below, count, HostError, inTime, type Json, link, list, nodes, record, short, string, time } from "./api.ts";
import type { Check, Details, File, Job, MergeMethod, Note, Ref, Run, Summary, Thread, Which } from "./contract.ts";
import { type Adapter, leavesOpen, within } from "./host.ts";

const SUMMARY = `number title url state isDraft headRefName baseRefName updatedAt author{login}
	headRepository{nameWithOwner} repository{nameWithOwner}`;

const FIND = `query($owner:String!,$name:String!,$branch:String!,$ref:String!){
	repository(owner:$owner,name:$name){...Place parent{...Place}}
}
fragment Place on Repository{
	nameWithOwner isArchived defaultBranchRef{name} ref(qualifiedName:$ref){target{oid}}
	pullRequests(headRefName:$branch,first:20,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${SUMMARY}}}
}`;

const NOTE = "id body createdAt url authorAssociation author{login __typename}";

const READ = `query($owner:String!,$name:String!,$number:Int!){
	repository(owner:$owner,name:$name){
		viewerPermission viewerDefaultMergeMethod mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
		pullRequest(number:$number){
			${SUMMARY}
			body headRefOid mergeable mergeStateStatus reviewDecision viewerDidAuthor
			latestOpinionatedReviews(first:50){nodes{state author{login}}}
			viewerLatestReview{state commit{oid}}
			commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){totalCount nodes{
				__typename
				... on CheckRun{databaseId name status conclusion detailsUrl checkSuite{workflowRun{workflow{name}}}}
				... on StatusContext{id context state targetUrl}
			}}}}}}
			reviewThreads(last:100){totalCount nodes{
				id isResolved viewerCanResolve viewerCanUnresolve path line originalLine
				comments(last:50){totalCount nodes{${NOTE}}}
			}}
			comments(last:100){totalCount nodes{${NOTE}}}
			reviews(last:50){nodes{${NOTE}}}
		}
	}
}`;

const WAITING = `query($mine:String!,$review:String!){
	mine:search(query:$mine,type:ISSUE,first:50){issueCount nodes{... on PullRequest{${SUMMARY}}}}
	review:search(query:$review,type:ISSUE,first:50){issueCount nodes{... on PullRequest{${SUMMARY}}}}
}`;

const LIST = `query($query:String!){
	search(query:$query,type:ISSUE,first:50){issueCount nodes{... on PullRequest{${SUMMARY}}}}
}`;

const LISTS: Readonly<Record<Which, string>> = {
	open: "is:open",
	review: "is:open review-requested:@me",
	mine: "author:@me",
	merged: "is:merged",
};

/** How many pages of 100 changed files are read. */
const FILE_PAGES = 5;

const FILES: Readonly<Record<string, File["state"]>> = { added: "added", copied: "added", removed: "removed", renamed: "renamed" };

const RANKS = ["", "READ", "TRIAGE", "WRITE", "MAINTAIN", "ADMIN"];
/** How much it takes to merge. */
const WRITE = RANKS.indexOf("WRITE");

const METHODS: Readonly<Record<MergeMethod, string>> = {
	merge: "mergeCommitAllowed",
	squash: "squashMergeAllowed",
	rebase: "rebaseMergeAllowed",
};

const MERGES: Readonly<Record<string, Details["merge"]["state"]>> = {
	CLEAN: "ready",
	HAS_HOOKS: "ready",
	// A check failed that is not required.
	UNSTABLE: "ready",
	BLOCKED: "blocked",
	BEHIND: "behind",
	DIRTY: "conflict",
	DRAFT: "draft",
};

const REVIEWS: Readonly<Record<string, Details["review"]["state"]>> = {
	APPROVED: "approved",
	CHANGES_REQUESTED: "changes",
	REVIEW_REQUIRED: "needed",
};

/** What an author has to be to the repository. An app is there because someone with the right to installed it. */
const INSIDE = ["OWNER", "MEMBER", "COLLABORATOR"];

function parts(repo: string): { readonly owner: string; readonly name: string } {
	const [owner = "", name = "", ...more] = repo.split("/");
	if (more.length > 0) throw new HostError(404, "no such repository");
	return { owner, name };
}

function summaryOf(host: string, pull: Json): Summary {
	const repo = string(below(pull, "repository").nameWithOwner);
	const from = string(below(pull, "headRepository").nameWithOwner);
	const branch = string(pull.headRefName);
	return {
		provider: "github",
		ref: { host, repo, number: count(pull.number) ?? 0 },
		title: string(pull.title),
		url: link(pull.url),
		state: pull.state === "MERGED" ? "merged" : pull.state === "CLOSED" ? "closed" : "open",
		draft: pull.isDraft === true,
		author: string(below(pull, "author").login),
		source: from === "" || from === repo ? branch : `${from}:${branch}`,
		target: string(pull.baseRefName),
		updatedAt: time(pull.updatedAt),
	};
}

function noteOf(note: Json): Note {
	const author = string(below(note, "author").login);
	return { id: string(note.id), author, ...short(note.body), at: time(note.createdAt), url: link(note.url) };
}

function checkOf(check: Json, repo: string): Check {
	if (check.__typename === "StatusContext") {
		const states: Readonly<Record<string, Check["state"]>> = { SUCCESS: "passed", PENDING: "running", EXPECTED: "waiting" };
		const state = states[string(check.state)] ?? "failed";
		return { id: string(check.id), name: string(check.context), state, url: link(check.targetUrl) };
	}
	const workflow = string(below(check, "checkSuite", "workflowRun", "workflow").name);
	const id = string(check.databaseId);
	// Only a job of GitHub's own has a workflow; its log is there once it ended.
	const logged = workflow !== "" && id !== "" && hasLog(check);
	return {
		id,
		...(logged ? { job: { repo, id } } : {}),
		name: [workflow, string(check.name)].filter(Boolean).join(" / "),
		state: stateOf(string(check.status), string(check.conclusion)),
		url: link(check.detailsUrl),
	};
}

/** Whether a job or its check has a log: GitHub keeps one of what ran, from its end on. */
function hasLog({ status, conclusion }: Json): boolean {
	return string(status).toUpperCase() === "COMPLETED" && string(conclusion).toUpperCase() !== "SKIPPED";
}

/** The REST API has the same words as GraphQL, in small letters. */
const ranOf = ({ status, conclusion }: Json) => stateOf(string(status).toUpperCase(), string(conclusion).toUpperCase());

/** How a run or job ended that may run again. */
const AGAIN = ["failure", "cancelled", "timed_out", "startup_failure"];

function runOf(run: Json): Run {
	const title = string(run.display_title);
	const name = string(run.name);
	const ended = run.status === "completed";
	return {
		id: string(run.id),
		name: [...new Set([name, title])].filter(Boolean).join(" · "),
		branch: string(run.head_branch),
		event: string(run.event),
		state: ranOf(run),
		at: time(run.run_started_at ?? run.created_at),
		url: link(run.html_url),
		again: ended && AGAIN.includes(string(run.conclusion)),
		stop: !ended,
	};
}

function jobOf(job: Json): Job {
	return {
		id: string(job.id),
		name: string(job.name),
		state: ranOf(job),
		url: link(job.html_url),
		log: hasLog(job),
		again: job.status === "completed" && AGAIN.includes(string(job.conclusion)),
		// GitHub stops only a whole run.
		stop: false,
	};
}

function fileOf(file: Json): File {
	const from = string(file.previous_filename);
	return {
		path: string(file.filename),
		...(from === "" ? {} : { from }),
		state: FILES[string(file.status)] ?? "modified",
		added: count(file.additions) ?? 0,
		removed: count(file.deletions) ?? 0,
		patch: string(file.patch),
	};
}

function stateOf(status: string, conclusion: string): Check["state"] {
	if (status !== "COMPLETED") return status === "WAITING" ? "waiting" : "running";
	if (conclusion === "SUCCESS") return "passed";
	if (conclusion === "ACTION_REQUIRED") return "waiting";
	// Cancelled mostly means that a newer run took its place.
	return ["NEUTRAL", "SKIPPED", "STALE", "CANCELLED"].includes(conclusion) ? "skipped" : "failed";
}

function threadOf(thread: Json): Thread {
	const line = count(thread.line) ?? count(thread.originalLine);
	const resolved = thread.isResolved === true;
	return {
		id: string(thread.id),
		path: string(thread.path),
		...(line === undefined ? {} : { line }),
		resolved,
		resolvable: (resolved ? thread.viewerCanUnresolve : thread.viewerCanResolve) === true,
		notes: nodes(thread.comments).map(noteOf),
	};
}

/** Whether a connection has more than what came of it. */
const more = (connection: Json) => (count(connection.totalCount) ?? 0) > nodes(connection).length;

function mergeOf(repository: Json, pull: Json, open: boolean): Details["merge"] {
	const why = string(pull.mergeStateStatus);
	const mine = RANKS.indexOf(string(repository.viewerPermission)) >= WRITE;
	const usual = string(repository.viewerDefaultMergeMethod).toLowerCase();
	const allowed = (Object.keys(METHODS) as MergeMethod[]).filter((method) => repository[METHODS[method]] === true);
	const methods = allowed.sort((one, other) => Number(other === usual) - Number(one === usual));
	const state = pull.mergeable === "CONFLICTING" ? "conflict" : (MERGES[why] ?? "checking");
	return { state: open ? state : "closed", why: why.toLowerCase(), methods: open && mine ? methods : [] };
}

/** Refuses a thread of another pull request: GitHub itself asks only for the thread. */
async function belongs(api: Api, { repo, number }: Pick<Ref, "repo" | "number">, thread: string): Promise<void> {
	const query = `query($thread:ID!){node(id:$thread){... on PullRequestReviewThread{
		pullRequest{number repository{nameWithOwner}}}}}`;
	const pull = below(await api.graph(query, { thread }), "node", "pullRequest");
	const its = string(below(pull, "repository").nameWithOwner).toLowerCase();
	if (pull.number !== number || its !== repo.toLowerCase()) throw new HostError(404, "no such thread");
}

export const github: Adapter = {
	find: async (api, repo, branch, heads) => {
		const { host } = api.account;
		const asked = { ...parts(repo), branch, ref: `refs/heads/${branch}` };
		const own = below(await api.graph(FIND, asked), "repository");
		if (own.nameWithOwner === undefined) throw new HostError(404, "no such repository");
		const parent = record(own.parent);
		const places = [parent, own].filter((place) => string(place.nameWithOwner) !== "");
		const requests = places
			.flatMap((place) => nodes(place.pullRequests))
			.filter((pull) => heads.has(string(below(pull, "headRepository").nameWithOwner).toLowerCase()))
			.map((pull) => summaryOf(host, pull));
		const targets = places
			.filter((place) => place.isArchived !== true)
			.map((place) => ({
				repo: string(place.nameWithOwner),
				base: string(below(place, "defaultBranchRef").name),
			}));
		return { requests, targets, pushed: string(below(own, "ref", "target").oid) || undefined };
	},

	read: async (api, ref) => {
		const answer = await api.graph(READ, { ...parts(ref.repo), number: ref.number });
		const repository = below(answer, "repository");
		const pull = below(repository, "pullRequest");
		if (pull.number === undefined) throw new HostError(404, "no such pull request");
		const summary = summaryOf(ref.host, pull);
		const open = summary.state === "open";
		const head = string(pull.headRefOid);
		const contexts = below(list(below(pull, "commits").nodes)[0], "commit", "statusCheckRollup", "contexts");
		const threads = nodes(pull.reviewThreads);
		const [comments, reviews] = [nodes(pull.comments), nodes(pull.reviews)];
		const latest = below(pull, "viewerLatestReview");
		const approved = latest.state === "APPROVED" && below(latest, "commit").oid === head;
		const { body, cut: bodyCut } = short(pull.body);
		const details: Details = {
			summary,
			head,
			body,
			bodyCut,
			merge: mergeOf(repository, pull, open),
			review: {
				state: REVIEWS[string(pull.reviewDecision)] ?? "none",
				approvers: nodes(pull.latestOpinionatedReviews)
					.filter((review) => review.state === "APPROVED")
					.map((review) => string(below(review, "author").login)),
				offered: open && pull.viewerDidAuthor !== true && !approved,
				changes: open && pull.viewerDidAuthor !== true,
			},
			checks: nodes(contexts).map((check) => checkOf(check, ref.repo)),
			threads: threads.map(threadOf),
			// A review without words of its own is only the frame around its threads.
			notes: inTime([...comments, ...reviews.filter((review) => string(review.body).trim() !== "")].map(noteOf)),
			cut:
				[contexts, record(pull.reviewThreads), record(pull.comments)].some(more) ||
				threads.some((thread) => more(record(thread.comments))),
		};
		const notes = [...comments, ...reviews, ...threads.flatMap((thread) => nodes(thread.comments))];
		const outside = notes
			.filter((note) => below(note, "author").__typename !== "Bot")
			.filter((note) => !INSIDE.includes(string(note.authorAssociation)))
			.map((note) => string(note.id));
		return { details, outsiders: async () => new Set(outside) };
	},

	act: async (api, { repo, number }, action) => {
		parts(repo);
		if (action.kind === "reply" || action.kind === "resolve") await belongs(api, { repo, number }, action.thread);
		const pull = `repos/${repo}/pulls/${number}`;
		switch (action.kind) {
			case "comment":
				await api.rest("POST", `repos/${repo}/issues/${number}/comments`, { body: action.body });
				return;
			case "reply":
				await api.graph(
					`mutation($thread:ID!,$body:String!){
						addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){comment{id}}
					}`,
					{ thread: action.thread, body: action.body },
				);
				return;
			case "resolve": {
				const change = action.resolved ? "resolveReviewThread" : "unresolveReviewThread";
				const mutation = `mutation($thread:ID!){${change}(input:{threadId:$thread}){thread{id}}}`;
				await api.graph(mutation, { thread: action.thread });
				return;
			}
			case "approve":
				await api.rest("POST", `${pull}/reviews`, { event: "APPROVE", commit_id: action.head });
				return;
			case "merge":
				await api.rest("PUT", `${pull}/merge`, { sha: action.head, merge_method: action.method });
		}
	},

	create: async (api, { source, branch, repo, base, title, body, draft }) => {
		const from = parts(source);
		const made = await api.rest("POST", `repos/${repo}/pulls`, {
			title,
			body,
			base,
			draft,
			head: `${from.owner}:${branch}`,
			// Two repositories of one owner can't be told apart by the owner.
			...(source === repo ? {} : { head_repo: from.name }),
		});
		return count(record(made).number) ?? 0;
	},

	list: async (api, repo, which) => {
		parts(repo);
		const query = `repo:${repo} is:pr ${LISTS[which]} sort:updated-desc`;
		const found = record((await api.graph(LIST, { query })).search);
		const requests = nodes(found)
			.filter((pull) => pull.number !== undefined)
			.map((pull) => summaryOf(api.account.host, pull));
		return { requests, cut: (count(found.issueCount) ?? 0) > requests.length };
	},

	files: async (api, { repo, number }) => {
		parts(repo);
		const pull = `repos/${repo}/pulls/${number}`;
		const head = async () => string(below(await api.rest("GET", pull), "head").sha);
		const before = await head();
		const rows: Json[] = [];
		let cut = false;
		for (let page = 1; page <= FILE_PAGES; page++) {
			const some = list(await api.rest("GET", `${pull}/files?per_page=100&page=${page}`));
			rows.push(...some.map(record));
			cut = some.length === 100;
			if (!cut) break;
		}
		// The list does not say which commit it is about.
		if ((await head()) !== before) throw new HostError(409, "new commits");
		return { head: before, version: "", files: within(rows.map(fileOf)), cut };
	},

	review: async (api, { repo, number }, { head, verdict, body, comments }) => {
		parts(repo);
		const review = {
			commit_id: head,
			event: { comment: "COMMENT", approve: "APPROVE", changes: "REQUEST_CHANGES" }[verdict],
			...(body.trim() === "" ? {} : { body }),
			comments: comments.map((each) => ({
				path: each.path,
				body: each.body,
				// A kept line is one of the new side, as on GitHub's own page.
				...(each.new === undefined ? { side: "LEFT", line: each.old } : { side: "RIGHT", line: each.new }),
			})),
		};
		try {
			await api.rest("POST", `repos/${repo}/pulls/${number}/reviews`, review);
		} catch (failure) {
			if (!leavesOpen(failure)) throw failure;
			const doubt = { comments: comments.length, body: body.trim() !== "", verdict: verdict !== "comment" };
			return { comments: 0, body: false, doubt, failure };
		}
		return { comments: comments.length, body: true };
	},

	runs: async (api, repo, of) => {
		const read = async () => {
			const branch =
				of.kind === "branch"
					? of.branch
					: of.kind === "default"
						? string(record(await api.rest("GET", `repos/${repo}`)).default_branch)
						: "";
			const only = branch === "" ? "" : `&branch=${encodeURIComponent(branch)}`;
			return record(await api.rest("GET", `repos/${repo}/actions/runs?per_page=30${only}`));
		};
		const [found, rank] = await Promise.all([read(), github.rank(api, repo)]);
		return { runs: list(found.workflow_runs).map(record).map(runOf), may: rank >= WRITE };
	},

	jobs: async (api, repo, run) => {
		parts(repo);
		const at = `repos/${repo}/actions/runs/${run}`;
		const [own, answer] = await Promise.all([api.rest("GET", at), api.rest("GET", `${at}/jobs?per_page=100`)]);
		const found = record(answer);
		const jobs = list(found.jobs).map(record).map(jobOf);
		return { run: runOf(record(own)), jobs, cut: (count(found.total_count) ?? 0) > jobs.length };
	},

	log: async (api, repo, job, most) => {
		parts(repo);
		return api.tail(`repos/${repo}/actions/jobs/${job}/logs`, most);
	},

	control: async (api, repo, { kind, id }) => {
		parts(repo);
		const at = `repos/${repo}/actions`;
		if (kind === "cancelJob") throw new HostError(0, "only a whole run can be stopped");
		const paths = {
			retryRun: `${at}/runs/${id}/rerun-failed-jobs`,
			cancelRun: `${at}/runs/${id}/cancel`,
			retryJob: `${at}/jobs/${id}/rerun`,
		};
		await api.rest("POST", paths[kind]);
	},

	rank: async (api, repo) => {
		const query = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){viewerPermission}}";
		const found = below(await api.graph(query, parts(repo)), "repository");
		return Math.max(0, RANKS.indexOf(string(found.viewerPermission)));
	},

	waiting: async (api) => {
		const open = "is:open is:pr archived:false sort:updated-desc";
		const asked = { mine: `${open} author:@me`, review: `${open} review-requested:@me` };
		const answer = await api.graph(WAITING, asked);
		const [mine, review] = [record(answer.mine), record(answer.review)];
		const rows = (found: Json) =>
			nodes(found)
				.filter((pull) => pull.number !== undefined)
				.map((pull) => summaryOf(api.account.host, pull));
		const cut = [mine, review].some((found) => (count(found.issueCount) ?? 0) > nodes(found).length);
		return { mine: rows(mine), review: rows(review), cut };
	},
};

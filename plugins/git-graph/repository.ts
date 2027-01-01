// One repository, read with Git: where it stands, its rows, a commit, the files and diffs of a span, a search. Nothing
// is kept between calls: each works on a snapshot of its own (`snapshot.ts`).
//
// Git opens a file on disk a moment after it looked at it. Where that could have gone through a link an agent made
// meanwhile, the answer is checked against the disk once more.
//
// Hashes and names from the page are only used once the repository knows them: a hash is looked up as a commit first,
// and a branch's name only picks one of the refs Git listed, whose hash is then used.

import { isDeepStrictEqual } from "node:util";
import {
	BRANCHES_MAX,
	type ChangedFile,
	type ChangedFiles,
	type Commit,
	FILES_MAX,
	FOUND_MAX,
	type Found,
	LABELS_MAX,
	type Label,
	PATCH_MAX,
	type Row,
	type Span,
	type State,
	WORKING,
} from "./contract.ts";
import {
	byPath,
	changedFiles,
	LOG_FORMAT,
	type LogCommit,
	logCommits,
	onDisk,
	timeOf,
	words,
} from "./git-parse.ts";
import { DIFF_FLAGS, type Git, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";
import { digest, type From, LOG_FLAGS, type Names, type Snapshot, startingAt } from "./snapshot.ts";

const KB = 1024;
const MB = 1024 * KB;

/** The most characters of a commit's message. */
const MESSAGE_MAX = 256 * KB;

/**
 * What `git status` says; it reads the files whose time changed, and unlike `git diff` leaves the index alone. It names
 * what is staged by its hash, so its words change with that too.
 */
function statusOf(git: Git) {
	const how = ["--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=dirty"];
	return git.must(["status", ...how], 8 * MB);
}

/** The most changed files whose edits are told apart. */
const EDITED_MAX = 500;

/** Where the repository stands. */
export async function stateOf({ git, names: { mark, head, branch }, filesAt }: Snapshot): Promise<State> {
	// A graph without this count is better than none: a work tree can be too large to look through in time.
	const status = await statusOf(git).catch(() => undefined);
	if (status === undefined) return { mark, head, branch, changesMark: "" };
	const { count, fresh, conflicts, touched } = onDisk(status.text);
	const paths = [...new Set([...fresh, ...conflicts, ...touched])];
	// Too many to ask: something new each time, so nothing counts as known.
	const edits =
		paths.length > EDITED_MAX ? Date.now() : (await filesAt(paths)).map(({ edit }) => edit).join("\n");
	return { mark, head, branch, changes: count, changesMark: digest(`${status.text}\0\0${edits}`) };
}

/** The branches to choose from: local ones first. */
export function branchesOf(names: Names): { branches: Label[]; cut: boolean } {
	const branches = names.refs.map(({ label }) => label).filter(({ kind }) => kind !== "tag");
	return { branches: branches.slice(0, BRANCHES_MAX), cut: branches.length > BRANCHES_MAX };
}

/** The rows from commit `skip` on, or `moved` when the names are no longer as `mark` says. */
export async function pageOf(
	{ git, names, from, empty }: Snapshot,
	ask: { readonly mark: string; readonly skip: number; readonly limit: number },
) {
	if (names.mark !== ask.mark) return { kind: "moved" as const };
	if (empty) return { kind: "rows" as const, rows: [], head: false };
	const range = [`-n${ask.limit}`, `--skip=${ask.skip}`, startingAt(from), "--"];
	const [log, head] = await Promise.all([
		// By date, but no parent before all its children, which the lines between the rows rely on.
		git.must(["log", "--date-order", ...LOG_FLAGS, LOG_FORMAT, ...range], 8 * MB),
		names.head !== "" && (from === "all" || contains(git, from, names.head)),
	]);
	const commits = logCommits(log.text);
	const more = log.cut || commits.length === ask.limit;
	return {
		kind: "rows" as const,
		rows: rowsOf(commits, names),
		...(more ? { next: ask.skip + commits.length } : {}),
		head,
	};
}

/** Whether the history `from` starts has commit `hash` in it. */
async function contains(git: Git, from: From, hash: string): Promise<boolean> {
	return (await git.must(["rev-list", "--max-count=1", hash, "--not", startingAt(from), "--"], KB)).text === "";
}

/** Whether the caller may see commit `hash`: with a limit, only what the graph shows, and what its stashes are of. */
async function mayShow({ git, names, limited }: Snapshot, hash: string): Promise<boolean> {
	if (!limited || names.stashes.some((stash) => stash.hash === hash || stash.parents.includes(hash))) return true;
	return contains(git, "all", hash);
}

/** `commits` as rows with their labels, each stash right above the commit it was made on. */
function rowsOf(commits: readonly LogCommit[], names: Names): Row[] {
	const labels = labelsOf(names);
	const stashes = Map.groupBy(names.stashes, ({ parents }) => parents[0]);
	return commits.flatMap((commit): Row[] => [
		...(stashes.get(commit.hash) ?? []).map((stash) => ({
			...stash,
			parents: [commit.hash],
			kind: "stash" as const,
			labels: [],
			more: 0,
		})),
		{ ...commit, parents: [...commit.parents], kind: "commit", ...shown(labels.get(commit.hash)) },
	]);
}

/** The first labels of a commit, and how many more it has. */
function shown(labels: readonly Label[] = []) {
	return { labels: labels.slice(0, LABELS_MAX), more: Math.max(0, labels.length - LABELS_MAX) };
}

/** The labels by commit: HEAD, the branch it is on, then the others as Git sorts them. */
function labelsOf({ refs, head, branch }: Names): Map<string, Label[]> {
	const labels = new Map<string, Label[]>();
	const add = (hash: string, label: Label) => {
		const known = labels.get(hash);
		if (known === undefined) labels.set(hash, [label]);
		else known.push(label);
	};
	if (head !== "") add(head, { kind: "head", name: "HEAD", ref: "HEAD" });
	const current = `refs/heads/${branch}`;
	for (const { target, label } of refs) if (label.ref === current) add(target, label);
	for (const { target, label } of refs) if (label.ref !== current) add(target, label);
	return labels;
}

/** Commit `hash` whole. */
export async function commitOf(snapshot: Snapshot, hash: string): Promise<Commit> {
	const format = "--format=tformat:%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%B";
	await parentsOf(snapshot, hash);
	const out = await snapshot.git.must(["log", "-n1", ...LOG_FLAGS, format, hash, "--"], MESSAGE_MAX);
	const fields = out.text.split("\0");
	if (fields.length < 9) throw refusal(messages.message("noCommit"));
	const [found, parents, author, email, at, committer, committerEmail, committedAt, message] = fields as string[];
	return {
		hash: found!,
		parents: words(parents!),
		author: author!,
		email: email!,
		at: timeOf(at!),
		committer: committer!,
		committerEmail: committerEmail!,
		committedAt: timeOf(committedAt!),
		message: message!.trimEnd(),
		cut: out.cut,
		labels: shown(labelsOf(snapshot.names).get(found!)).labels,
	};
}

/**
 * The parents of commit `hash`; refused when the repository has no such commit, or the caller may not see it. Every
 * hash from a page goes through here.
 */
async function parentsOf(snapshot: Snapshot, hash: string): Promise<string[]> {
	const out = await snapshot.git.run(["rev-list", "--parents", "--max-count=1", hash, "--"], MB);
	const found = out.code === 0 && out.text !== "";
	if (!found || !(await mayShow(snapshot, hash))) throw refusal(messages.message("noCommit"));
	return words(out.text.trim()).slice(1);
}

/** The two ends of a diff; no `to`: the files on disk. `untracked`: the commit in which a stash keeps such files. */
type Ends = { readonly from: string; readonly to: string | undefined; readonly untracked: string | undefined };

async function endsOf(snapshot: Snapshot, { from, to }: Span): Promise<Ends> {
	// The files on disk are always the newer end.
	if (from === WORKING) throw refusal(messages.message("noCommit"));
	const { names, emptyTree } = snapshot;
	const parents = to === WORKING ? undefined : await parentsOf(snapshot, to);
	const end = to === WORKING ? undefined : to;
	if (from !== undefined) {
		await parentsOf(snapshot, from);
		return { from, to: end, untracked: undefined };
	}
	if (parents === undefined) return { from: names.head || emptyTree, to: end, untracked: undefined };
	const stashed = parents.length === 3 && names.stashes.some(({ hash }) => hash === to);
	return { from: parents[0] ?? emptyTree, to: end, untracked: stashed ? parents[2] : undefined };
}

/**
 * `git diff` between `ends`, about the files `paths` alone where there are any. Git takes a path for all below it too,
 * which another side may have where this one has a file.
 */
function diff(git: Git, how: readonly string[], ends: readonly string[], paths: readonly string[], limit: number) {
	const only = paths.flatMap((path) => [
		`:(literal)${path}`,
		`:(exclude,glob)${path.replace(/[\\*?[\]]/g, "\\$&")}/**`,
	]);
	return git.must(["--no-literal-pathspecs", "diff", ...DIFF_FLAGS, ...how, ...ends, "--", ...only], limit);
}

/** The files `span` changed. */
export async function filesOf(snapshot: Snapshot, span: Span): Promise<ChangedFiles> {
	const { git, emptyTree, limited } = snapshot;
	const { from, to, untracked } = await endsOf(snapshot, span);
	const list = ["--raw", "--numstat", "-z"];
	const [changed, stashed, disk] = await Promise.all([
		diff(git, list, to === undefined ? [from] : [from, to], [], 16 * MB),
		untracked === undefined ? undefined : diff(git, list, [emptyTree, untracked], [], 16 * MB),
		to === undefined ? changesOnDisk(git, from) : undefined,
	]);
	const tracked = changedFiles(changed.text);
	const files = [
		...(disk === undefined ? tracked : disk.of(tracked)),
		...changedFiles(stashed?.text ?? ""),
	].sort(byPath);
	const shown = files.slice(0, FILES_MAX);
	return {
		files: limited && to === undefined ? await countedInside(snapshot, shown) : shown,
		cut: files.length > FILES_MAX || changed.cut || stashed?.cut === true || disk?.cut === true,
	};
}

/** `files` on disk, with lines counted only where there is still a file of the repository. */
async function countedInside({ filesAt }: Snapshot, files: readonly ChangedFile[]): Promise<ChangedFile[]> {
	const now = await filesAt(files.map(({ path }) => path));
	return files.map((file, at) => {
		if (file.status === "deleted" || now[at]!.kind === "file") return file;
		const { additions: _additions, deletions: _deletions, ...rest } = file;
		return rest;
	});
}

/**
 * The files on disk against commit `from`. `git diff` also lists a file that only has another time than the index says:
 * `of` drops those, and marks the ones in conflict, which it calls modified. It knows no untracked files: `of` adds
 * them. One that the commit has is changed, not new, though Git was told to forget it since.
 */
async function changesOnDisk(git: Git, from: string) {
	const [status, staged] = await Promise.all([
		statusOf(git),
		diff(git, ["--cached", "--name-only", "--no-renames", "-z"], [from], [], 8 * MB),
	]);
	const { fresh, conflicts, touched } = onDisk(status.text);
	const inIndex = new Set(staged.text.split("\0"));
	const untracked = new Set(fresh);
	return {
		cut: status.cut || staged.cut,
		of: (files: readonly ChangedFile[]): ChangedFile[] => {
			const inCommit = new Set(
				files.map(({ path, previous, status }) => (status === "deleted" ? path : previous)),
			);
			return [
				...files
					.filter(({ path }) => (touched.has(path) || inIndex.has(path)) && !untracked.has(path))
					.map((file): ChangedFile => (conflicts.has(file.path) ? { ...file, status: "conflict" } : file)),
				...fresh.map((path): ChangedFile => ({ path, status: inCommit.has(path) ? "modified" : "added" })),
			];
		},
	};
}

/** The diff of one file in `span`. */
export async function patchOf(snapshot: Snapshot, span: Span, path: string, previous: string | undefined) {
	const { git, emptyTree } = snapshot;
	const { from, to, untracked } = await endsOf(snapshot, span);
	// Of a file that moved below its old name, or up in its folder's place, the diff has it as new: what else is below the
	// upper name can't be left out otherwise.
	const nested = previous !== undefined && (path.startsWith(`${previous}/`) || previous.startsWith(`${path}/`));
	const paths = previous === undefined || nested ? [path] : [previous, path];
	// No name of a file. With a slash at its end it is another repository inside this one: there is nothing to show.
	const named = paths.every((each) => each.split("/").every((name) => !["", ".", ".."].includes(name)));
	if (!named) return { text: "", cut: false };
	if (to === undefined) return patchOnDisk(snapshot, from, path, paths);
	let out = await diff(git, ["--unified=3"], [from, to], paths, PATCH_MAX);
	if (out.text === "" && untracked !== undefined)
		out = await diff(git, ["--unified=3"], [emptyTree, untracked], paths, PATCH_MAX);
	return wholeLines(out);
}

async function isUntracked(git: Git, path: string): Promise<boolean> {
	const out = await git.must(["ls-files", "--others", "--exclude-standard", "-z", "--", path], 8 * MB);
	return out.text.split("\0").includes(path);
}

/** The diff between commit `from` and the file at `path` on disk; `paths`: with the one it had before. */
async function patchOnDisk(snapshot: Snapshot, from: string, path: string, paths: readonly string[]) {
	const { git, filesAt } = snapshot;
	const before = await filesAt(paths);
	const fresh = await isUntracked(git, path);
	const out = fresh
		? await diff(await snapshot.knowing(path), ["--unified=3"], [from], [path], PATCH_MAX)
		: await diff(git, ["--unified=3"], [from], paths, PATCH_MAX);
	const same = (await filesAt(paths)).every((now, at) => {
		if (now.inside && now.kind !== "symlink") return true;
		// Of a link Git reads only where it leads, and a tracked file behind one counts as deleted: fine if it was so before.
		const was = before[at]!;
		return (now.inside || !fresh) && isDeepStrictEqual([now.folder, now.kind], [was.folder, was.kind]);
	});
	if (!same) throw refusal(messages.message("fileMoved", path));
	return wholeLines(out);
}

function wholeLines({ text, cut }: { readonly text: string; readonly cut: boolean }) {
	return { text: cut ? text.slice(0, text.lastIndexOf("\n") + 1) : text, cut };
}

/** The commits `text` finds in the history of `chosen` branches (all without): by hash, name, message or author. */
export async function findIn(snapshot: Snapshot, text: string, chosen: readonly string[] | undefined) {
	const { git, names, from, empty } = snapshot;
	if (empty) return { found: [], cut: false };
	const how = [...LOG_FLAGS, LOG_FORMAT, `-n${FOUND_MAX}`, "-i", "--fixed-strings"];
	const search = (by: string) => git.must(["log", ...how, by, startingAt(from), "--"], 4 * MB);
	const wanted = text.toLowerCase();
	const named = names.refs
		.filter(({ label }) => (chosen === undefined || chosen.includes(label.ref)) && has(label.name, wanted))
		.slice(0, FOUND_MAX);
	const [hash, byMessage, byAuthor] = await Promise.all([
		hashOf(snapshot, wanted),
		search(`--grep=${text}`),
		search(`--author=${text}`),
	]);
	const exact = [...(hash === undefined ? [] : [hash]), ...named.map(({ target }) => target)];
	const known = new Map((await commitsOf(git, exact)).map((commit) => [commit.hash, commit]));
	const found: Found[] = [];
	const first = hash === undefined ? undefined : known.get(hash);
	if (first !== undefined) found.push(foundCommit(first, "hash"));
	for (const { target, label } of named) {
		const commit = known.get(target);
		if (commit !== undefined) found.push({ ...foundCommit(commit, "name"), label });
	}
	const texts = new Map<string, LogCommit>();
	if (chosen === undefined)
		for (const stash of names.stashes) if (has(stash.subject, wanted)) texts.set(stash.hash, stash);
	for (const commit of [...logCommits(byMessage.text), ...logCommits(byAuthor.text)]) texts.set(commit.hash, commit);
	const sorted = [...texts.values()].sort((a, b) => b.at - a.at);
	found.push(...sorted.map((commit) => foundCommit(commit, "text")));
	return { found: found.slice(0, FOUND_MAX), cut: found.length > FOUND_MAX };
}

/** Whether `text` has `wanted`, which is in small letters, in it. */
function has(text: string, wanted: string): boolean {
	return text.toLowerCase().includes(wanted);
}

/** The commit whose hash starts with `text`, if it is one the caller may see and no other's does. */
async function hashOf(snapshot: Snapshot, text: string): Promise<string | undefined> {
	if (!/^[0-9a-f]{4,64}$/.test(text)) return undefined;
	const out = await snapshot.git.run(["rev-parse", "--verify", "--quiet", `${text}^{commit}`], KB);
	const hash = out.text.trim();
	return out.code === 0 && (await mayShow(snapshot, hash)) ? hash : undefined;
}

/** The commits `hashes`, which come from Git itself; a tag may lead to something else, which is left out. */
async function commitsOf(git: Git, hashes: readonly string[]): Promise<LogCommit[]> {
	if (hashes.length === 0) return [];
	const flags = ["--no-walk", "--ignore-missing"];
	return logCommits((await git.must(["log", ...flags, ...LOG_FLAGS, LOG_FORMAT, ...hashes, "--"], 4 * MB)).text);
}

function foundCommit({ hash, author, at, subject }: LogCommit, by: Found["by"]): Found {
	return { hash, by, author, at, subject };
}

// One repository, read with Git: where it stands, its rows, a commit, the files and diffs of a span, a search. Nothing
// is kept between calls.
//
// Hashes and names from the page are only used once the repository knows them: a hash is looked up as a commit first,
// and a branch's name only picks one of the refs Git listed, whose hash is then used.

import { createHash } from "node:crypto";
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
	REF_FORMAT,
	type Ref,
	refsOf,
	timeOf,
	words,
} from "./git-parse.ts";
import { DIFF_FLAGS, type Git, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";

const KB = 1024;
const MB = 1024 * KB;

/** The most stashes shown, newest first. */
const STASHES_MAX = 100;

/** The most characters of a commit's message. */
const MESSAGE_MAX = 256 * KB;

/** What `git log` needs whatever the configuration says. */
const LOG_FLAGS = ["-z", "--no-show-signature", "--no-color", "--no-patch", "--no-mailmap", "--encoding=UTF-8"];

/** A repository's names at one moment. `head` is empty before the first commit, `branch` for a detached HEAD. */
type Names = {
	readonly refs: readonly Ref[];
	readonly head: string;
	readonly branch: string;
	readonly stashes: readonly LogCommit[];
	/** Changes with any of the above. */
	readonly mark: string;
};

async function namesOf(git: Git): Promise<Names> {
	const [refs, head, symbolic, stashes] = await Promise.all([
		git.must(["for-each-ref", REF_FORMAT, "refs/heads", "refs/remotes", "refs/tags"], 32 * MB),
		git.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], KB),
		git.run(["symbolic-ref", "--quiet", "HEAD"], 4 * KB),
		// It fails when there is none.
		git.run(["log", "--walk-reflogs", ...LOG_FLAGS, STASH_FORMAT, `-n${STASHES_MAX}`, "refs/stash", "--"], MB),
	]);
	const told = [refs.text, head.text, symbolic.text, stashes.text];
	return {
		refs: refsOf(refs.text),
		head: head.code === 0 ? head.text.trim() : "",
		branch: symbolic.code === 0 ? symbolic.text.replace(/\n$/, "").replace(/^refs\/heads\//, "") : "",
		stashes: stashes.code === 0 ? logCommits(stashes.text) : [],
		mark: digest(told.join("\0\0")),
	};
}

/** As `LOG_FORMAT`, with what the stash was called in place of its commit's subject. */
const STASH_FORMAT = LOG_FORMAT.replace("%s", "%gs");

function digest(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/** What `git status` says; it reads the files whose time changed, and unlike `git diff` leaves the index alone. */
function statusOf(git: Git) {
	const how = ["--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=dirty"];
	return git.mustOnFiles(["status", ...how], 8 * MB);
}

/** Where the repository stands. */
export async function stateOf(git: Git): Promise<State> {
	const [{ mark, head, branch }, changes] = await Promise.all([
		namesOf(git),
		// A graph without this count is better than none: a work tree can be too large to look through in time.
		statusOf(git).catch(() => undefined),
	]);
	const count = changes === undefined ? undefined : onDisk(changes.text).count;
	return {
		mark,
		head,
		branch,
		...(count === undefined ? {} : { changes: count }),
		changesMark: changes === undefined ? "" : digest(changes.text),
	};
}

/** The branches to choose from: local ones first. */
export async function branchesOf(git: Git): Promise<{ branches: Label[]; cut: boolean }> {
	const { refs } = await namesOf(git);
	const branches = refs.map(({ label }) => label).filter(({ kind }) => kind !== "tag");
	return { branches: branches.slice(0, BRANCHES_MAX), cut: branches.length > BRANCHES_MAX };
}

/** What `git log` starts from: `chosen` branches, or everything with a name. None: there is no commit to show. */
function startsOf({ refs, head, stashes }: Names, chosen: readonly string[] | undefined): string[] {
	if (chosen !== undefined) {
		const wanted = new Set(chosen);
		return [...new Set(refs.filter(({ label }) => wanted.has(label.ref)).map(({ target }) => target))];
	}
	const bases = stashes.flatMap(({ parents }) => parents.slice(0, 1));
	const others = [...new Set(head === "" ? bases : [head, ...bases])];
	return refs.length === 0 ? others : ["--branches", "--remotes", "--tags", ...others];
}

/** The rows from commit `skip` on, or `moved` when the names are no longer as `mark` says. */
export async function pageOf(
	git: Git,
	ask: {
		readonly branches?: readonly string[] | undefined;
		readonly mark: string;
		readonly skip: number;
		readonly limit: number;
	},
) {
	const names = await namesOf(git);
	if (names.mark !== ask.mark) return { kind: "moved" as const };
	const starts = startsOf(names, ask.branches);
	if (starts.length === 0) return { kind: "rows" as const, rows: [], head: false };
	const [log, head] = await Promise.all([
		// By date, but no parent before all its children, which the lines between the rows rely on.
		git.must(
			["log", "--date-order", ...LOG_FLAGS, LOG_FORMAT, `-n${ask.limit}`, `--skip=${ask.skip}`, ...starts, "--"],
			8 * MB,
		),
		ask.branches === undefined ? names.head !== "" : contains(git, starts, names.head),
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

/** Whether the history of `starts` has commit `hash` in it. */
async function contains(git: Git, starts: readonly string[], hash: string): Promise<boolean> {
	if (hash === "") return false;
	const missing = await git.must(["rev-list", "--max-count=1", hash, "--not", ...starts, "--"], KB);
	return missing.text === "";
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
export async function commitOf(git: Git, hash: string): Promise<Commit> {
	const format = "--format=tformat:%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%B";
	await parentsOf(git, hash);
	const [names, out] = await Promise.all([
		namesOf(git),
		git.must(["log", "-n1", ...LOG_FLAGS, format, hash, "--"], MESSAGE_MAX),
	]);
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
		labels: shown(labelsOf(names).get(found!)).labels,
	};
}

/** The parents of commit `hash`; refused when the repository has no such commit. */
async function parentsOf(git: Git, hash: string): Promise<string[]> {
	const out = await git.run(["rev-list", "--parents", "--max-count=1", hash, "--"], MB);
	if (out.code !== 0 || out.text === "") throw refusal(messages.message("noCommit"));
	return words(out.text.trim()).slice(1);
}

/** The two ends of a diff; no `to`: the files on disk. `untracked`: the commit in which a stash keeps such files. */
type Ends = { readonly from: string; readonly to: string | undefined; readonly untracked: string | undefined };

async function endsOf(git: Git, { from, to }: Span): Promise<Ends> {
	// The files on disk are always the newer end.
	if (from === WORKING) throw refusal(messages.message("noCommit"));
	const parents = to === WORKING ? undefined : await parentsOf(git, to);
	const end = to === WORKING ? undefined : to;
	if (from !== undefined) {
		await parentsOf(git, from);
		return { from, to: end, untracked: undefined };
	}
	if (parents === undefined) {
		const head = await git.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], KB);
		return { from: head.code === 0 ? head.text.trim() : await emptyTree(git), to: end, untracked: undefined };
	}
	const stashed = parents.length === 3 && (await namesOf(git)).stashes.some(({ hash }) => hash === to);
	return { from: parents[0] ?? (await emptyTree(git)), to: end, untracked: stashed ? parents[2] : undefined };
}

/** The tree without a file, in the repository's own kind of hash. */
async function emptyTree(git: Git): Promise<string> {
	return (await git.must(["hash-object", "-t", "tree", "/dev/null"], KB)).text.trim();
}

/** `git diff` between `ends`, about `paths` alone where there are any. */
function diff(git: Git, how: readonly string[], ends: readonly string[], paths: readonly string[], limit: number) {
	return git.mustOnFiles(["diff", ...DIFF_FLAGS, ...how, ...ends, "--", ...paths], limit);
}

/** The files `span` changed. */
export async function filesOf(git: Git, span: Span): Promise<ChangedFiles> {
	const { from, to, untracked } = await endsOf(git, span);
	const list = ["--raw", "--numstat", "-z"];
	const [changed, stashed, disk] = await Promise.all([
		diff(git, list, to === undefined ? [from] : [from, to], [], 16 * MB),
		untracked === undefined ? undefined : diff(git, list, [await emptyTree(git), untracked], [], 16 * MB),
		to === undefined ? changesOnDisk(git, from) : undefined,
	]);
	const tracked = changedFiles(changed.text);
	const files = [
		...(disk === undefined ? tracked : disk.of(tracked)),
		...changedFiles(stashed?.text ?? ""),
		...(disk?.fresh ?? []).map((path): ChangedFile => ({ path, status: "added" })),
	].sort(byPath);
	return {
		files: files.slice(0, FILES_MAX),
		cut: files.length > FILES_MAX || changed.cut || stashed?.cut === true || disk?.cut === true,
	};
}

/**
 * The files on disk against commit `from`. `git diff` also lists a file that only has another time than the index says:
 * `of` drops those, and marks the ones in conflict, which it calls modified.
 */
async function changesOnDisk(git: Git, from: string) {
	const [status, staged] = await Promise.all([
		statusOf(git),
		diff(git, ["--cached", "--name-only", "--no-renames", "-z"], [from], [], 8 * MB),
	]);
	const { fresh, conflicts, touched } = onDisk(status.text);
	const inIndex = new Set(staged.text.split("\0"));
	return {
		fresh,
		cut: status.cut || staged.cut,
		of: (files: readonly ChangedFile[]) =>
			files
				.filter(({ path }) => touched.has(path) || inIndex.has(path))
				.map((file): ChangedFile => (conflicts.has(file.path) ? { ...file, status: "conflict" } : file)),
	};
}

/** The diff of one file in `span`. */
export async function patchOf(git: Git, span: Span, path: string, previous: string | undefined) {
	const { from, to, untracked } = await endsOf(git, span);
	const paths = previous === undefined ? [path] : [previous, path];
	if (to === undefined && (await isUntracked(git, path))) return untrackedPatch(git, path);
	let out = await diff(git, ["--unified=3"], to === undefined ? [from] : [from, to], paths, PATCH_MAX);
	if (out.text === "" && untracked !== undefined)
		out = await diff(git, ["--unified=3"], [await emptyTree(git), untracked], paths, PATCH_MAX);
	return wholeLines(out);
}

async function isUntracked(git: Git, path: string): Promise<boolean> {
	const out = await git.must(["ls-files", "--others", "--exclude-standard", "-z", "--", path], 8 * MB);
	return out.text.split("\0").includes(path);
}

/** An untracked file as an added one. A folder is another repository inside this one: there is nothing to show. */
async function untrackedPatch(git: Git, path: string) {
	if (path.endsWith("/")) return { text: "", cut: false };
	// `./`: a file may be called `-`, which would mean the input.
	const args = ["diff", "--no-index", ...DIFF_FLAGS, "--unified=3", "--", "/dev/null", `./${path}`];
	const out = await git.runOnFiles(args, PATCH_MAX);
	// 1 says that the two differ.
	if (out.code > 1) throw refusal(messages.message("failed", out.error));
	return wholeLines(out);
}

function wholeLines({ text, cut }: { readonly text: string; readonly cut: boolean }) {
	return { text: cut ? text.slice(0, text.lastIndexOf("\n") + 1) : text, cut };
}

/** The commits `text` finds in the history of `chosen` branches (all without): by hash, name, message or author. */
export async function findIn(git: Git, text: string, chosen: readonly string[] | undefined) {
	const names = await namesOf(git);
	const starts = startsOf(names, chosen);
	if (starts.length === 0) return { found: [], cut: false };
	const search = (by: string) =>
		git.must(
			["log", ...LOG_FLAGS, LOG_FORMAT, `-n${FOUND_MAX}`, "-i", "--fixed-strings", by, ...starts, "--"],
			4 * MB,
		);
	const wanted = text.toLowerCase();
	const named = names.refs
		.filter(({ label }) => (chosen === undefined || chosen.includes(label.ref)) && has(label.name, wanted))
		.slice(0, FOUND_MAX);
	const [hash, byMessage, byAuthor] = await Promise.all([
		hashOf(git, wanted),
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

/** The commit whose hash starts with `text`, if it is one and no other's does. */
async function hashOf(git: Git, text: string): Promise<string | undefined> {
	if (!/^[0-9a-f]{4,64}$/.test(text)) return undefined;
	const out = await git.run(["rev-parse", "--verify", "--quiet", `${text}^{commit}`], KB);
	return out.code === 0 ? out.text.trim() : undefined;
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

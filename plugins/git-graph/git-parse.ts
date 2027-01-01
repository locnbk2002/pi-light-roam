// What Git printed, read. Pure text in, values out. Names and messages may hold any character, so every format uses
// NUL between its fields: the one character none of them can hold.

import { type EpochMs, epochOf } from "@earendil-works/pi-roam/v1";
import type { ChangedFile, Label } from "./contract.ts";

/** A commit as the graph lists it. */
export type LogCommit = {
	readonly hash: string;
	readonly parents: readonly string[];
	readonly at: EpochMs;
	readonly author: string;
	readonly subject: string;
};

/** The format `logCommits` reads. The two fields of any length are last, so a cut output still names its last commit. */
export const LOG_FORMAT = "--format=tformat:%H%x00%P%x00%at%x00%an%x00%s";

/** The commits `git log -z` printed with `LOG_FORMAT`; of one the output was cut in, what is there. */
export function logCommits(text: string): LogCommit[] {
	const commits: LogCommit[] = [];
	const fields = text.split("\0");
	for (let at = 0; at + 3 < fields.length; at += 5) {
		commits.push({
			hash: fields[at]!,
			parents: words(fields[at + 1]!),
			at: timeOf(fields[at + 2]!),
			author: fields[at + 3]!,
			subject: fields[at + 4] ?? "",
		});
	}
	return commits;
}

/** The latest time a page can show. */
const LATEST = 8.64e15;

/** Git's seconds as a time. A commit may claim any number: one that is no time counts as the start of time. */
export function timeOf(seconds: string): EpochMs {
	const ms = Number(seconds) * 1000;
	return epochOf(Number.isFinite(ms) && Math.abs(ms) <= LATEST ? ms : 0);
}

/** The words of `text`. */
export function words(text: string): string[] {
	return text.split(" ").filter((word) => word !== "");
}

/** A ref and the commit it leads to, through an annotated tag. */
export type Ref = { readonly target: string; readonly label: Label };

/** The format `refsOf` reads. */
export const REF_FORMAT = "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)";

const KINDS = [
	["refs/heads/", "branch"],
	["refs/remotes/", "remote"],
	["refs/tags/", "tag"],
] as const;

/** The refs `git for-each-ref` printed with `REF_FORMAT`, without the aliases a remote has for its main branch. */
export function refsOf(text: string): Ref[] {
	const refs: Ref[] = [];
	for (const line of text.split("\n")) {
		const [ref, object, peeled, symref] = line.split("\0");
		if (ref === undefined || symref === undefined) continue;
		const [prefix, kind] = KINDS.find(([prefix]) => ref.startsWith(prefix)) ?? [];
		if (kind === undefined || (kind === "remote" && symref !== "")) continue;
		refs.push({ target: peeled || object!, label: { kind, name: ref.slice(prefix!.length), ref } });
	}
	return refs;
}

/** A worktree `git worktree list` names. */
export type Worktree = { readonly path: string; readonly branch: string };

/** The usable worktrees `git worktree list --porcelain` printed, its lines ended by `end`. */
export function worktreesOf(text: string, end: "\0" | "\n"): Worktree[] {
	return text.split(end + end).flatMap((entry) => {
		const lines = entry.split(end);
		const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
		if (path === undefined || lines.some((line) => /^(?:bare|prunable)(?: |$)/.test(line))) return [];
		const branch = lines.find((line) => line.startsWith("branch refs/heads/"));
		return [{ path, branch: branch?.slice("branch refs/heads/".length) ?? "" }];
	});
}

/** What `git status` says of the files on disk: the new ones, the ones in conflict, and the ones not as in the index. */
export type OnDisk = {
	readonly count: number;
	readonly fresh: readonly string[];
	readonly conflicts: ReadonlySet<string>;
	readonly touched: ReadonlySet<string>;
};

/**
 * The files `git status --porcelain=v2 -z --no-renames` printed: a sign for the kind of entry, two letters for the index
 * and for the disk (a dot: unchanged), then modes and hashes, and the path.
 */
export function onDisk(text: string): OnDisk {
	const entries = text.split("\0");
	// After the last NUL comes nothing, or a path that was cut.
	entries.pop();
	const fresh: string[] = [];
	const conflicts = new Set<string>();
	const touched = new Set<string>();
	for (const entry of entries) {
		const kind = entry[0];
		if (kind === "?") {
			fresh.push(entry.slice(2));
			continue;
		}
		// A file in conflict has a mode and a hash for each of the three sides.
		const path = entry.split(" ").slice(kind === "u" ? 10 : 8).join(" ");
		if (kind === "u") conflicts.add(path);
		if (kind === "u" || entry[3] !== ".") touched.add(path);
	}
	return { count: entries.length, fresh, conflicts, touched };
}

const STATUSES: Readonly<Record<string, ChangedFile["status"]>> = {
	A: "added",
	M: "modified",
	D: "deleted",
	R: "renamed",
	C: "copied",
	T: "type",
	U: "conflict",
};

/** The files `git diff --raw --numstat -z` printed, in path order: first a raw record per file, then its counts. */
export function changedFiles(text: string): ChangedFile[] {
	const files = new Map<string, ChangedFile>();
	const parts = text.split("\0");
	// After the last NUL comes nothing, or a record that was cut.
	parts.pop();
	for (let at = 0; at < parts.length; ) {
		const head = parts[at++]!;
		if (head.startsWith(":")) {
			const letter = words(head).at(-1)![0]!;
			const first = parts[at++];
			const second = letter === "R" || letter === "C" ? parts[at++] : undefined;
			const path = second ?? first;
			// Missing where the output was cut. A file in conflict comes twice: it stays one.
			if (!path || files.get(path)?.status === "conflict") continue;
			const status = STATUSES[letter] ?? "modified";
			files.set(path, second === undefined ? { path, status } : { path, previous: first!, status });
			continue;
		}
		const counts = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(head);
		if (counts === null) continue;
		// A rename has its two paths after the counts.
		const path = counts[3] === "" ? parts[(at += 2) - 1] : counts[3];
		const file = path === undefined ? undefined : files.get(path);
		if (file === undefined || counts[1] === "-") continue;
		files.set(file.path, { ...file, additions: Number(counts[1]), deletions: Number(counts[2]) });
	}
	return [...files.values()].sort(byPath);
}

/** The order of files by their paths. */
export function byPath(a: ChangedFile, b: ChangedFile): number {
	return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

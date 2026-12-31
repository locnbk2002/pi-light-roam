// One state of a repository, held still for one call from the page.
//
// The repository's own configuration can change between any two commands, and with it the programs Git runs. So the
// server reads the names (branches, tags, HEAD, stashes) once, and then works in a Git folder of its own: a new, empty
// one in the machine's temporary folder with a configuration the server wrote, HEAD and the branches' commits fixed as
// they were read. Of the repository it uses only the objects, the index and the files. No command in there can see a
// filter the repository or the person configured, and none can see a branch move.

import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { LOG_FORMAT, type LogCommit, logCommits, REF_FORMAT, type Ref, refsOf } from "./git-parse.ts";
import { Git, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";
import { type Place, smallFile } from "./place.ts";

const KB = 1024;
const MB = 1024 * KB;

/** The most stashes shown, newest first. */
const STASHES_MAX = 100;

/** What `git log` needs whatever the configuration says. */
export const LOG_FLAGS = ["-z", "--no-show-signature", "--no-color", "--no-patch", "--no-mailmap", "--encoding=UTF-8"];

/** A repository's names at one moment. `head` is empty before the first commit, `branch` for a detached HEAD. */
export type Names = {
	readonly refs: readonly Ref[];
	readonly head: string;
	readonly branch: string;
	readonly stashes: readonly LogCommit[];
	/** Changes with any of the above. */
	readonly mark: string;
};

/** Which commits a walk starts from: everything with a name, or the chosen branches. */
export type From = "all" | "chosen";

/** What `git log` and `git rev-list` take for `from`. */
export const startingAt = (from: From) => `--glob=refs/${from}`;

export type Snapshot = {
	/** Git in the server's own folder. */
	readonly git: Git;
	readonly names: Names;
	/** Where the walk this call is about starts. `empty`: there is no commit to start from. */
	readonly from: From;
	readonly empty: boolean;
	/** The tree without a file, in the repository's own kind of hash. */
	readonly emptyTree: string;
	/** The caller may see only commits the graph has. */
	readonly limited: boolean;
	/** Tells the files at `paths` apart from other edits of them. */
	editsOf(paths: readonly string[]): Promise<string>;
};

/** What `work` answers about the repository at `place`, in the history of `chosen` branches (all without). */
export async function withSnapshot<T>(
	env: ExecutionEnv,
	place: Place,
	{ chosen, limited }: { readonly chosen: readonly string[] | undefined; readonly limited: boolean },
	context: Context,
	work: (snapshot: Snapshot) => Promise<T>,
): Promise<T> {
	const theirs = new Git(env, place.root, context, {
		env: {
			GIT_DIR: place.own,
			GIT_COMMON_DIR: place.shared,
			GIT_OBJECT_DIRECTORY: place.objects,
			GIT_WORK_TREE: place.root,
		},
		options: [],
	});
	const [names, options, ignored] = await Promise.all([
		namesOf(theirs),
		settingsOf(theirs),
		smallFile(env, place.exclude, context),
	]);
	const all = startsOf(names, undefined);
	const starts = chosen === undefined ? all : startsOf(names, chosen);
	const made = await env.createTempDir("pi-git-graph-", context);
	if (!made.ok) throw refusal(messages.message("failed", made.error.message));
	const folder = made.value;
	const write = async (name: string, text: string) => must(await env.writeFile(`${folder}/${name}`, text, context));
	try {
		for (const name of ["refs", "info"]) must(await env.createDir(`${folder}/${name}`, undefined, context));
		const refs = (from: From, hashes: readonly string[]) =>
			hashes.map((hash, at) => `${hash} refs/${from}/${at}\n`).join("");
		await Promise.all([
			write("config", configOf(place.format)),
			write("HEAD", `${names.head || "ref: refs/heads/none"}\n`),
			write("packed-refs", refs("all", all) + refs("chosen", starts)),
			write("info/exclude", ignored ?? ""),
		]);
		const git = new Git(env, place.root, context, {
			env: {
				GIT_DIR: folder,
				GIT_COMMON_DIR: folder,
				GIT_OBJECT_DIRECTORY: place.objects,
				GIT_WORK_TREE: place.root,
				GIT_INDEX_FILE: place.index,
				GIT_SHALLOW_FILE: place.shallow,
				GIT_CONFIG_GLOBAL: "/dev/null",
			},
			options,
		});
		return await work({
			git,
			names,
			from: chosen === undefined ? "all" : "chosen",
			empty: starts.length === 0,
			emptyTree: createHash(place.format).update("tree 0\0").digest("hex"),
			limited,
			editsOf: (paths) => editsOf(env, place.root, paths, context),
		});
	} finally {
		// Also when the page has gone meanwhile.
		await env.remove(folder, { recursive: true, force: true }, BACKGROUND_CONTEXT);
	}
}

function must<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: Error }): T {
	if (!result.ok) throw refusal(messages.message("failed", result.error.message));
	return result.value;
}

function configOf(format: string): string {
	const core = `[core]\n\trepositoryformatversion = ${format === "sha1" ? 0 : 1}\n\tbare = false\n`;
	return format === "sha1" ? core : `${core}[extensions]\n\tobjectFormat = ${format}\n`;
}

/** The settings that say how files on disk compare with committed ones, and which are ignored. None names a program. */
const SETTINGS = "autocrlf|eol|filemode|symlinks|ignorecase|precomposeunicode|trustctime|checkstat|excludesfile";

/** `SETTINGS` as options for a Git that does not read the configuration they are from. */
async function settingsOf(git: Git): Promise<string[]> {
	const [version, asked] = await Promise.all([
		git.must(["version"], KB),
		// It fails when there is none.
		git.run(["config", "--null", "--get-regexp", `^core\\.(${SETTINGS})$`], MB),
	]);
	const [, major, minor] = /(\d+)\.(\d+)/.exec(version.text) ?? [];
	// Git before 2.32 would read the person's configuration all the same.
	if (Number(major) < 2 || (Number(major) === 2 && Number(minor) < 32)) throw refusal(messages.message("gitTooOld"));
	return asked.text
		.split("\0")
		.filter((setting) => setting !== "")
		.flatMap((setting) => ["-c", setting.replace("\n", "=")]);
}

/** As `LOG_FORMAT`, with what the stash was called in place of its commit's subject. */
const STASH_FORMAT = LOG_FORMAT.replace("%s", "%gs");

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

export function digest(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/** The commits a walk starts from: `chosen` branches, or everything with a name. */
function startsOf({ refs, head, stashes }: Names, chosen: readonly string[] | undefined): string[] {
	const wanted = chosen === undefined ? undefined : new Set(chosen);
	const starts = refs.filter(({ label }) => wanted?.has(label.ref) ?? true).map(({ target }) => target);
	const bases = stashes.flatMap(({ parents }) => parents.slice(0, 1));
	if (wanted === undefined) starts.push(...(head === "" ? [] : [head]), ...bases);
	return [...new Set(starts)];
}

/** The most changed files whose edits are told apart. */
const EDITED_MAX = 500;

/** The sizes and times of the files at `paths`. Too many to ask: something new each time, so nothing counts as known. */
async function editsOf(env: ExecutionEnv, root: string, paths: readonly string[], context: Context): Promise<string> {
	if (paths.length > EDITED_MAX) return String(Date.now());
	const infos = await inTurns(paths, (path) => env.fileInfo(`${root}/${path}`, context));
	return infos.map((info) => (info.ok ? `${info.value.size} ${info.value.mtimeMs}` : "")).join("\n");
}

/** How many questions to a machine are open at once. */
const AT_ONCE = 8;

/** `work` for every item, a few at a time; its answers in the items' order. */
export async function inTurns<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
	const answers: R[] = [];
	let next = 0;
	const worker = async () => {
		for (let at = next++; at < items.length; at = next++) answers[at] = await work(items[at]!);
	};
	await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
	return answers;
}

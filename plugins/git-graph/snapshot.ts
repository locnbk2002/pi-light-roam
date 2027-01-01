// One state of a repository, held still for one call from the page.
//
// The repository's own configuration can change between any two commands, and with it the programs Git runs. So the
// server reads the names (branches, tags, HEAD, stashes) once, and then works in a Git folder of its own: a new, empty
// one with a configuration the server wrote, HEAD and the branches' commits fixed as they were read. Of the repository
// it uses only the objects, the index and the files, and has a copy of the lists that say how to read them. No command
// in there can see a filter the repository or the person configured, and none can see a branch move.

import { createHash, randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context, reportError } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { inFolders } from "@earendil-works/pi-roam/v1/server/files";
import { LOG_FORMAT, type LogCommit, logCommits, REF_FORMAT, type Ref, refsOf } from "./git-parse.ts";
import { Git, type Host, refusal, TIMEOUT } from "./git-run.ts";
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
	/** The commits a shallow clone ends at, as its file says them. */
	readonly shallow: string;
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
	/** What is on disk at `paths`, in their order. */
	filesAt(paths: readonly string[]): Promise<FileOnDisk[]>;
	/** Git that knows the file at `path`, which the repository does not, as one to be added. */
	knowing(path: string): Promise<Git>;
};

/** What is at a path on disk, a link not followed. */
export type FileOnDisk = {
	/** The folder it is in, links followed, and whether that is in the repository. */
	readonly folder: string | undefined;
	readonly inside: boolean;
	/** None where there is nothing. */
	readonly kind: FileKind | undefined;
	/** Its size and time: another edit has others. */
	readonly edit: string;
};
type FileKind = "file" | "directory" | "symlink";

/** What a question needs of a snapshot. */
export type Asked = {
	/** The branches whose history it is about; all without. */
	readonly chosen: readonly string[] | undefined;
	/** It walks the history, so the branches are written down. */
	readonly walks: boolean;
	readonly limited: boolean;
};

/** Git in the repository at `place` itself, where no file on disk may be read. */
function theirsAt(host: Host, place: Place, context: Context): Git {
	return new Git(host, place, context, {
		env: {
			GIT_DIR: place.own,
			GIT_COMMON_DIR: place.shared,
			GIT_OBJECT_DIRECTORY: place.objects,
			GIT_WORK_TREE: place.root,
		},
		options: [],
	});
}

/** What `work` answers about the repository at `place`. */
export async function withSnapshot<T>(
	host: Host,
	place: Place,
	{ chosen, walks, limited }: Asked,
	context: Context,
	work: (snapshot: Snapshot) => Promise<T>,
): Promise<T> {
	const { env } = host;
	const lists = [place.exclude, place.attributes, place.sparse];
	const [names, options, ...texts] = await Promise.all([
		namesAt(host, place, context),
		settingsOf(theirsAt(host, place, context)),
		...lists.map((path) => smallFile(env, path, context)),
	]);
	const all = startsOf(names, undefined);
	const starts = chosen === undefined ? all : startsOf(names, chosen);
	const scratch = await scratchOf(host, context);
	const name = `snapshot-${randomUUID()}`;
	const folder = `${scratch}/${name}`;
	try {
		must(await env.createDir(`${folder}/refs`, undefined, context));
		const [exclude = "", attributes = "", sparse = ""] = texts;
		const files: [string, string][] = [
			[MARKER, name],
			["config", configOf(place.format)],
			["HEAD", `${names.head || "ref: refs/heads/none"}\n`],
			["shallow", names.shallow],
			["info/exclude", exclude],
			// The drivers these name have no program here.
			["info/attributes", attributes],
			["info/sparse-checkout", sparse],
		];
		if (walks || limited) files.push(["packed-refs", refsFile("all", all) + refsFile("chosen", starts)]);
		const writing = files
			// Git takes an empty one for a history that ends nowhere.
			.filter(([name, text]) => name !== "shallow" || text !== "")
			.map(([name, text]) => env.writeFile(`${folder}/${name}`, text, context));
		// All of them end before one that failed counts: a file still being written would bring the folder back.
		const written = await Promise.allSettled([...writing, sweep(host, scratch, folder, context)]);
		for (const each of written) {
			if (each.status === "rejected") throw each.reason;
			if (each.value !== undefined) must(each.value);
		}
		const ours = {
			GIT_DIR: folder,
			GIT_COMMON_DIR: folder,
			GIT_OBJECT_DIRECTORY: place.objects,
			GIT_WORK_TREE: place.root,
			GIT_INDEX_FILE: place.index,
			GIT_CONFIG_GLOBAL: "/dev/null",
		};
		const git = new Git(host, place, context, { env: ours, options });
		return await work({
			git,
			names,
			from: chosen === undefined ? "all" : "chosen",
			empty: starts.length === 0,
			emptyTree: createHash(place.format).update("tree 0\0").digest("hex"),
			limited,
			filesAt: (paths) => filesAt(env, place.root, paths, context),
			knowing: async (path) => {
				const objects = `${folder}/objects`;
				must(await env.createDir(objects, undefined, context));
				const own = { ...ours, GIT_INDEX_FILE: `${folder}/index` };
				// It writes an empty object for the file: not into the repository. A sparse checkout takes no file from
				// outside its folders.
				const adding = new Git(host, place, context, {
					env: { ...own, GIT_OBJECT_DIRECTORY: objects },
					options: [...options, "-c", "core.sparseCheckout=false"],
				});
				await adding.must(["add", "--intent-to-add", "--", path], KB);
				// Git reads attributes that a sparse checkout leaves off the disk from the index.
				const above = path.split("/").map((_name, at, names) => [...names.slice(0, at), ".gitattributes"].join("/"));
				const known = await git.must(["ls-files", "--stage", "-z", "--", ...above], MB);
				const entries = known.text.split("\0").flatMap((entry) => {
					const [, mode, hash, name] = /^(\d+) (\w+) 0\t([^]*)$/.exec(entry) ?? [];
					return name === undefined ? [] : ["--cacheinfo", `${mode},${hash},${name}`];
				});
				if (entries.length > 0) await adding.must(["update-index", "--add", ...entries], KB);
				return new Git(host, place, context, { env: own, options });
			},
		});
	} finally {
		await removed(host, folder);
	}
}

/**
 * Makes the folder `$1` for this account alone. Not through a link: what is in there is removed one day. The programs
 * have whole paths, so that none is looked for.
 */
const MAKE = `umask 077
/bin/mkdir -p "$1" && [ ! -L "$1" ] && [ -d "$1" ] && [ -O "$1" ] && /bin/chmod 700 "$1"`;

/** The folder for the server's own Git folders, which no other account can look into. */
async function scratchOf({ env, cache }: Host, context: Context): Promise<string> {
	const scratch = `${cache}/pi-git-graph`;
	const how = { cwd: "/", inheritEnv: false, timeout: TIMEOUT };
	const made = await env.exec(["/bin/sh", "-c", MAKE, "sh", scratch], how, context);
	context.abortSignal?.throwIfAborted();
	if (!made.ok || made.value.exitCode !== 0) throw refusal(messages.message("noScratch", scratch));
	return scratch;
}

/** Removes `folder`, also when the page has gone meanwhile. What stays is tried again at a later question. */
async function removed({ env }: Host, folder: string): Promise<void> {
	const gone = await env.remove(folder, { recursive: true, force: true }, BACKGROUND_CONTEXT);
	if (!gone.ok) reportError(`git-graph: the folder ${folder} was not removed`, gone.error, BACKGROUND_CONTEXT);
}

/** The file in each of the server's own folders that has the folder's name in it. */
const MARKER = "pi-git-graph";

/** What the server's own folders are called. */
const OURS = /^snapshot-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** How much older than a new folder one is that no question still uses, in milliseconds. */
const ABANDONED_MS = 10 * 60 * 1000;

/**
 * Removes the folders of a server that ended before it could, and nothing else that is in `scratch`. `folder` is new: it
 * tells the machine's own time.
 */
async function sweep(host: Host, scratch: string, folder: string, context: Context): Promise<undefined> {
	const { env } = host;
	const [now, all] = await Promise.all([env.fileInfo(folder, context), env.listDir(scratch, context)]);
	if (!now.ok || !all.ok) return;
	for (const { name, path, kind, mtimeMs } of all.value) {
		if (kind !== "directory" || !OURS.test(name) || now.value.mtimeMs - mtimeMs <= ABANDONED_MS) continue;
		if ((await smallFile(env, `${path}/${MARKER}`, context, { noFollow: true })) === name)
			await removed(host, path);
	}
}

/** `hashes` as the file Git keeps branches in, below `refs/<from>`. */
function refsFile(from: From, hashes: readonly string[]): string {
	return hashes.map((hash, at) => `${hash} refs/${from}/${at}\n`).join("");
}

function must<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: Error }): T {
	if (!result.ok) throw refusal(messages.message("failed", result.error.message));
	return result.value;
}

function configOf(format: string): string {
	const core = `[core]\n\trepositoryformatversion = ${format === "sha1" ? 0 : 1}\n\tbare = false\n`;
	return format === "sha1" ? core : `${core}[extensions]\n\tobjectFormat = ${format}\n`;
}

/**
 * The settings that say how files on disk compare with committed ones, which are ignored and which are left out of a
 * sparse checkout. None names a program.
 */
const SETTINGS = [
	"^core\\.(autocrlf|eol|filemode|symlinks|ignorecase|precomposeunicode|trustctime|checkstat)$",
	"^core\\.(excludesfile|attributesfile|sparsecheckout|sparsecheckoutcone)$",
	"^index\\.sparse$",
].join("|");

/** `SETTINGS` as options for a Git that does not read the configuration they are from. */
async function settingsOf(git: Git): Promise<string[]> {
	const [version, asked] = await Promise.all([
		git.must(["version"], KB),
		// It fails when there is none.
		git.run(["config", "--null", "--get-regexp", SETTINGS], MB),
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

/** The names of the repository at `place` now. */
export async function namesAt(host: Host, place: Place, context: Context): Promise<Names> {
	const git = theirsAt(host, place, context);
	const [refs, head, symbolic, stashes, shallow] = await Promise.all([
		git.must(["for-each-ref", REF_FORMAT, "refs/heads", "refs/remotes", "refs/tags"], 32 * MB),
		git.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], KB),
		git.run(["symbolic-ref", "--quiet", "HEAD"], 4 * KB),
		// It fails when there is none.
		git.run(["log", "--walk-reflogs", ...LOG_FLAGS, STASH_FORMAT, `-n${STASHES_MAX}`, "refs/stash", "--"], MB),
		smallFile(host.env, place.shallow, context),
	]);
	if (shallow === undefined) throw refusal(messages.message("failed", "its list of shallow commits is too long"));
	const told = [refs.text, head.text, symbolic.text, stashes.text, shallow];
	return {
		refs: refsOf(refs.text),
		head: head.code === 0 ? head.text.trim() : "",
		branch: symbolic.code === 0 ? symbolic.text.replace(/\n$/, "").replace(/^refs\/heads\//, "") : "",
		stashes: stashes.code === 0 ? logCommits(stashes.text) : [],
		shallow,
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

/** What is on disk at `paths` of the repository in `root`. */
async function filesAt(
	env: ExecutionEnv,
	root: string,
	paths: readonly string[],
	context: Context,
): Promise<FileOnDisk[]> {
	// Another repository inside this one has a slash at its end, which would follow a link.
	const full = paths.map((path) => `${root}/${path.replace(/\/$/, "")}`);
	const infos = await inTurns(full, (path) => env.fileInfo(path, context));
	// Asked after the files: a folder that was a link by then still is one.
	const parents = full.map((path) => path.slice(0, path.lastIndexOf("/")));
	const folders = [...new Set(parents)];
	const real = await inTurns(folders, (folder) => env.canonicalPath(folder, context));
	const known = new Map(folders.map((folder, at) => [folder, real[at]!.ok ? real[at].value : undefined]));
	return infos.map((info, at) => {
		const folder = known.get(parents[at]!);
		const inside = folder !== undefined && inFolders([root], folder);
		if (!info.ok || !inside) return { folder, inside, kind: undefined, edit: "" };
		return { folder, inside, kind: info.value.kind, edit: `${info.value.size} ${info.value.mtimeMs}` };
	});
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

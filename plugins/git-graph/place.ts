// Where a repository keeps what the graph reads, and whether all of that is inside some folders.
//
// Git finds this once; every later command is told these paths instead of looking for the repository again.

import type { Context, FolderPath } from "@earendil-works/pi-roam/v1";
import { type ExecutionEnv, placedFolder } from "@earendil-works/pi-roam/v1/server";
import { firstLine, Git, type Host, type Programs, programsFor, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";

/** A repository's paths, links in them followed. */
export type Place = {
	/** The work tree. */
	readonly root: FolderPath;
	readonly programs: Programs;
	/** What is this work tree's own, such as its HEAD. */
	readonly own: string;
	/** What all its work trees share, such as the branches: equal for two work trees of one repository. */
	readonly shared: string;
	readonly objects: string;
	readonly index: string;
	/** Small files that say how its files and history are to be read. */
	readonly shallow: string;
	readonly exclude: string;
	readonly attributes: string;
	readonly sparse: string;
	/** Its kind of hash. */
	readonly format: string;
};

/** The repository that holds `folder`; none outside any. */
export async function placeOf(host: Host, folder: FolderPath, context: Context): Promise<Place | undefined> {
	const { env } = host;
	const programs = await programsFor(host, folder, context);
	const names = ["objects", "index", "shallow", "info/exclude", "info/attributes", "info/sparse-checkout"];
	const paths = names.flatMap((name) => ["--git-path", name]);
	const asked = ["--show-toplevel", "--absolute-git-dir", "--path-format=absolute", "--git-common-dir", ...paths];
	const git = new Git(host, { root: folder, programs }, context);
	const out = await git.run(["rev-parse", ...asked, "--show-object-format"], 64 * 1024);
	if (out.code !== 0) {
		// A bare repository has no work tree: a session does not work in one.
		if (/not a git repository|must be run in a work tree/.test(out.error)) return undefined;
		throw refusal(messages.message("failed", firstLine(out.error)));
	}
	const lines = out.text.replace(/\r?\n$/, "").split(/\r?\n/);
	// Git before 2.31 repeats the option it does not know.
	if (lines.includes("--path-format=absolute")) throw refusal(messages.message("gitTooOld"));
	if (lines.length !== 10) throw refusal(messages.message("oddPath"));
	const [top, own, shared, objects, index, shallow, exclude, attributes, sparse, format] = lines as [
		string,
		...string[],
	];
	const root = await placedFolder(env, top, context);
	const real = await Promise.all([own!, shared!, objects!].map((path) => env.canonicalPath(path, context)));
	const [realOwn, realShared, realObjects] = real.map((path) => (path.ok ? path.value : undefined));
	if (!root.ok || realOwn === undefined || realShared === undefined || realObjects === undefined) return undefined;
	return {
		root: root.value,
		programs,
		own: realOwn,
		shared: realShared,
		objects: realObjects,
		index: index!,
		shallow: shallow!,
		exclude: exclude!,
		attributes: attributes!,
		sparse: sparse!,
		format: format!,
	};
}

/** What Git reads in a repository's own and shared folder, a folder with all in it. */
const READ = ["HEAD", "index", "shallow", "packed-refs", "refs", "reftable", "info", "logs/HEAD", "logs/refs"];

/** The most files and folders of a repository looked at for links. One with more is not shown with Read alone. */
const LOOKED_MAX = 50_000;

/**
 * Whether the repository at `place` lies `inside` the caller's folders with all its history: also what it borrows from
 * other repositories, and they from others, and wherever a link in all of that leads. What can't be read counts as
 * outside. Not looked at: the single files in the 256 folders of loose objects, for their number.
 */
export async function isInside(
	env: ExecutionEnv,
	{ root, own, shared, objects }: Place,
	inside: (path: string) => boolean,
	context: Context,
): Promise<boolean> {
	if (![root, own, shared].every(inside)) return false;
	const stores = new Set([objects]);
	const left = [...new Set([own, shared])].flatMap((folder) => READ.map((name) => `${folder}/${name}`));
	// The other half of a split index has a name of its own.
	for (const entry of (await entriesOf(env, own, LOOKED_MAX, context)) ?? [])
		if (entry.name.startsWith("sharedindex.")) left.push(entry.path);
	const seen = new Set<string>();
	const looks = async (path: string, store: boolean): Promise<boolean> => {
		const real = await env.canonicalPath(path, context);
		// What is not there is not read. A borrowed store that is not there can't be told from one out of reach.
		if (!real.ok) return !store && real.error.code === "not_found";
		if (!inside(real.value)) return false;
		if (seen.has(real.value)) return true;
		seen.add(real.value);
		const entries = await entriesOf(env, real.value, LOOKED_MAX - seen.size, context);
		if (entries === undefined) return false;
		for (const entry of entries) {
			if (entry.kind === "symlink") left.push(entry.path);
			else if (entry.kind === "file") seen.add(entry.path);
			else if (!store || !/^[0-9a-f]{2}$/.test(entry.name)) left.push(entry.path);
		}
		if (!store) return true;
		const alternates = await smallFile(env, `${real.value}/info/alternates`, context);
		if (alternates === undefined) return false;
		for (const line of alternates.split("\n")) {
			if (line === "" || line.startsWith("#")) continue;
			// Git takes a quoted path apart; one that needs quotes is not worth doing the same.
			if (line.startsWith('"')) return false;
			stores.add(/^(?:[\\/]|[A-Za-z]:)/.test(line) ? line : `${real.value}/${line}`);
		}
		return true;
	};
	// Both grow while they are gone through.
	for (const store of stores) if (!(await looks(store, true))) return false;
	for (const path of left) if (!(await looks(path, false))) return false;
	return true;
}

/** One entry of a folder; `symlink` is a `kind`. */
type Entry = { readonly name: string; readonly path: string; readonly kind: string };

/** What is in folder `path`, links not followed; nothing in a file, `undefined` when it can't be read or has too much. */
async function entriesOf(
	env: ExecutionEnv,
	path: string,
	max: number,
	context: Context,
): Promise<readonly Entry[] | undefined> {
	const opened = await env.openDirReader(path, context);
	if (!opened.ok) return opened.error.code === "not_directory" ? [] : undefined;
	try {
		const entries: Entry[] = [];
		for (;;) {
			const page = await opened.value.next(1000, context);
			if (!page.ok) return undefined;
			entries.push(...page.value.entries);
			if (entries.length > max) return undefined;
			if (page.value.done) return entries;
		}
	} finally {
		await opened.value.close(context);
	}
}

/** The most bytes read of a small file. */
const SMALL_MAX = 1024 * 1024;

/**
 * The text of a file; empty when it is not there, `undefined` when it is no file, too large or not to be read. With
 * `noFollow` a link is no file.
 */
export async function smallFile(
	env: ExecutionEnv,
	path: string,
	context: Context,
	options?: { readonly noFollow: boolean },
): Promise<string | undefined> {
	const opened = await env.openBinaryReader(path, options, context);
	if (!opened.ok) return opened.error.code === "not_found" ? "" : undefined;
	try {
		const bytes = await opened.value.read(0, SMALL_MAX + 1, context);
		return bytes.ok && bytes.value.length <= SMALL_MAX ? new TextDecoder().decode(bytes.value) : undefined;
	} finally {
		await opened.value.close(context);
	}
}

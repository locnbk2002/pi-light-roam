// Where a repository keeps what the graph reads, and whether all of that is inside some folders.
//
// Git finds this once; every later command is told these paths instead of looking for the repository again, so what was
// checked is what is read.

import type { Context, FolderPath } from "@earendil-works/pi-roam/v1";
import { type ExecutionEnv, placedFolder } from "@earendil-works/pi-roam/v1/server";
import { firstLine, Git, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";

/** A repository's paths, links in them followed. */
export type Place = {
	/** The work tree. */
	readonly root: FolderPath;
	/** What is this work tree's own, such as its HEAD. */
	readonly own: string;
	/** What all its work trees share, such as the branches: equal for two work trees of one repository. */
	readonly shared: string;
	readonly objects: string;
	readonly index: string;
	readonly shallow: string;
	readonly exclude: string;
	/** Its kind of hash. */
	readonly format: string;
};

/** The repository that holds `folder`; none outside any. */
export async function placeOf(env: ExecutionEnv, folder: FolderPath, context: Context): Promise<Place | undefined> {
	const paths = ["objects", "index", "shallow", "info/exclude"].flatMap((name) => ["--git-path", name]);
	const asked = ["--show-toplevel", "--absolute-git-dir", "--path-format=absolute", "--git-common-dir", ...paths];
	const out = await new Git(env, folder, context).run(["rev-parse", ...asked, "--show-object-format"], 64 * 1024);
	if (out.code !== 0) {
		// A bare repository has no work tree: a session does not work in one.
		if (/not a git repository|must be run in a work tree/.test(out.error)) return undefined;
		throw refusal(messages.message("failed", firstLine(out.error)));
	}
	const lines = out.text.replace(/\r?\n$/, "").split(/\r?\n/);
	// Git before 2.31 repeats the option it does not know.
	if (lines.includes("--path-format=absolute")) throw refusal(messages.message("gitTooOld"));
	if (lines.length !== 8) throw refusal(messages.message("oddPath"));
	const [top, own, shared, objects, index, shallow, exclude, format] = lines as [string, ...string[]];
	const root = await placedFolder(env, top, context);
	const real = await Promise.all([own!, shared!, objects!].map((path) => env.canonicalPath(path, context)));
	const [realOwn, realShared, realObjects] = real.map((path) => (path.ok ? path.value : undefined));
	if (!root.ok || realOwn === undefined || realShared === undefined || realObjects === undefined) return undefined;
	return {
		root: root.value,
		own: realOwn,
		shared: realShared,
		objects: realObjects,
		index: index!,
		shallow: shallow!,
		exclude: exclude!,
		format: format!,
	};
}

/** The most places one repository may borrow objects from. */
const BORROWED_MAX = 50;

/**
 * Whether the repository at `place` lies `inside` the caller's folders with all its history: also what it borrows from
 * other repositories, and they from others. What can't be read counts as outside.
 */
export async function isInside(
	env: ExecutionEnv,
	{ root, own, shared, objects }: Place,
	inside: (path: string) => boolean,
	context: Context,
): Promise<boolean> {
	if (![root, own, shared].every(inside)) return false;
	const seen = new Set<string>();
	const left = [objects];
	for (const path of left) {
		const real = await env.canonicalPath(path, context);
		if (!real.ok || !inside(real.value) || seen.size > BORROWED_MAX) return false;
		if (seen.has(real.value)) continue;
		seen.add(real.value);
		const alternates = await smallFile(env, `${real.value}/info/alternates`, context);
		if (alternates === undefined) return false;
		for (const line of alternates.split("\n")) {
			if (line === "" || line.startsWith("#")) continue;
			// Git takes a quoted path apart; one that needs quotes is not worth doing the same.
			if (line.startsWith('"')) return false;
			left.push(/^(?:[\\/]|[A-Za-z]:)/.test(line) ? line : `${real.value}/${line}`);
		}
	}
	return true;
}

/** The most bytes read of a small file. */
const SMALL_MAX = 1024 * 1024;

/** The text of a file; empty when it is not there, `undefined` when it is no file, too large or not to be read. */
export async function smallFile(env: ExecutionEnv, path: string, context: Context): Promise<string | undefined> {
	const opened = await env.openBinaryReader(path, undefined, context);
	if (!opened.ok) return opened.error.code === "not_found" ? "" : undefined;
	try {
		const bytes = await opened.value.read(0, SMALL_MAX + 1, context);
		return bytes.ok && bytes.value.length <= SMALL_MAX ? new TextDecoder().decode(bytes.value) : undefined;
	} finally {
		await opened.value.close(context);
	}
}

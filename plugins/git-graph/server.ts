// The graph on the server: who may look, and at which repository.
//
// A person present in the session may ask. Each call checks anew what they reach on the machine there (`placeReachNow`,
// the rule of Pi Roam's own Files and Changes). With Use they may look at any repository on it. With Read alone they see
// the session's files, so the repository has to be inside the session's folders: its root, and also every place its
// history is kept in, because the graph shows all of it; and they see only the commits the graph has. A page's choice of
// a folder is never trusted: Git is asked again which repository is there, for Read alone also after the answer was
// made, so one that took the other's place meanwhile is not shown.

import { isDeepStrictEqual } from "node:util";
import {
	type AdmitSelf,
	allow,
	appendedPath,
	BACKGROUND_CONTEXT,
	type Caller,
	type Context,
	type Ctx,
	defineFacet,
	deny,
	type FolderPath,
	forbidden,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	callerOfPrincipal,
	type ExecutionEnv,
	givesTo,
	placedFolder,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import {
	foldersNow,
	inFolders,
	outsideFolders,
	PlaceFoldersOf,
	type PlaceReach,
	placeReachNow,
	reachablePath,
} from "@earendil-works/pi-roam/v1/server/files";
import { GitGraph, REPOSITORIES_MAX, type Repository } from "./contract.ts";
import { type Worktree, worktreesOf } from "./git-parse.ts";
import { Git, type Host, hostOf, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";
import { isInside, type Place, placeOf } from "./place.ts";
import { branchesOf, commitOf, filesOf, findIn, pageOf, patchOf, stateOf } from "./repository.ts";
import { inTurns, namesAt, type Snapshot, withSnapshot } from "./snapshot.ts";

export default defineFacet((host) => {
	host.serve(
		GitGraph,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const machineOf = (machine: MachineId, ctx: Ctx) =>
				machineFor({ things, keep: keep.value, session, caller }, machine, ctx);
			/** What `work` answers about the repository a page names, once the caller may look at it. */
			const look = async <T>(
				{ machine, root }: RepositoryAt,
				ctx: Ctx,
				work: (on: Machine, place: Place) => Promise<T>,
			): Promise<T> => {
				const on = await machineOf(machine, ctx);
				const folder = await on.folder(root, ctx);
				const found = await on.repository(folder, ctx);
				if (found === undefined) throw refusal(messages.message("noRepository", root));
				if (!found.open) throw outsideFolders(root);
				const answer = await work(on, found.place);
				if (on.limited && !isDeepStrictEqual(await on.repository(folder, ctx), found)) throw outsideFolders(root);
				return answer;
			};
			/** As `look`, with a snapshot of the repository; `walks`: `work` walks its history. */
			const read = <T>(at: RepositoryAt, ctx: Ctx, walks: boolean, work: (snapshot: Snapshot) => Promise<T>) =>
				look(at, ctx, ({ host, limited }, place) =>
					withSnapshot(host, place, { chosen: at.branches, walks, limited }, ctx, work),
				);
			return {
				repositories: async ({ at }, ctx) => {
					const on = await machineOf(at.machine, ctx);
					return repositoriesIn(on, await on.folder(at.folder, ctx), ctx);
				},
				status: (at, ctx) => read(at, ctx, false, stateOf),
				branches: (at, ctx) => look(at, ctx, async ({ host }, place) => branchesOf(await namesAt(host, place, ctx))),
				log: (at, ctx) => read(at, ctx, true, (snapshot) => pageOf(snapshot, at)),
				commit: (at, ctx) => read(at, ctx, false, (snapshot) => commitOf(snapshot, at.hash)),
				files: (at, ctx) => read(at, ctx, false, (snapshot) => filesOf(snapshot, at.span)),
				patch: (at, ctx) => read(at, ctx, false, (snapshot) => patchOf(snapshot, at.span, at.path, at.previous)),
				find: (at, ctx) => read(at, ctx, true, (snapshot) => findIn(snapshot, at.text, at.branches)),
			};
		},
		{ admit },
	);
});

const PRESENT = allow({});
const NOT_PRESENT = deny("git-graph: not present in this session", messages.message("notPresent"));

/** Lets in a person present in the session. The graph is a view for people: agents run Git themselves. */
function admit({ session }: { readonly session: SessionId }, principal: PiRoamPrincipal, self: AdmitSelf) {
	const here = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([here], ([given]) =>
		principal.kind === "person" && Object.hasOwn(given, session) ? PRESENT : NOT_PRESENT,
	);
}

/** A repository as found on a machine; `open`: the caller may look at it. */
type OnDisk = { readonly place: Place; readonly open: boolean };

/** A machine as one caller reaches it now. */
type Machine = {
	readonly host: Host;
	/** The caller sees only what lies in the session's folders, and there only commits the graph has. */
	readonly limited: boolean;
	/** Folder `path` as the machine spells it; refused when the caller does not reach it, or it is not there. */
	folder(path: string, ctx: Ctx): Promise<FolderPath>;
	/** The repository that holds `folder`; none outside any. */
	repository(folder: FolderPath, ctx: Context): Promise<OnDisk | undefined>;
};

/** The repository a page asks about, and the branches it shows. */
type RepositoryAt = {
	readonly machine: MachineId;
	readonly root: FolderPath;
	readonly branches?: readonly string[];
};

type Asking = {
	readonly things: Reference<typeof Things>;
	readonly keep: MachineKeep;
	readonly session: SessionId;
	readonly caller: Caller;
};

/** Machine `machine` for the caller; refused before it is reached when they have no right to its files here. */
async function machineFor(asking: Asking, machine: MachineId, ctx: Ctx): Promise<Machine> {
	const { things, keep, session, caller } = asking;
	const reach = await placeReachNow(things, { workspace: session, machine }, caller, ctx);
	if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
	const host = await reachMachine(things, keep, session, machine, ctx).catch((_error: unknown) => {
		ctx.abortSignal?.throwIfAborted();
		return undefined;
	});
	if (host === undefined) throw refusal(messages.message("unreachable"));
	const { env } = host;
	const git = await hostOf(env, reach.kind === "read" ? reach.folders : await foldersOf(session, machine, ctx), ctx);
	return {
		host: git,
		limited: reach.kind !== "use",
		folder: async (path, ctx) => {
			const reached = reach.kind === "read" ? await reachablePath(host, reach, session, path, ctx) : path;
			const placed = await placedFolder(env, reached, ctx);
			if (!placed.ok) throw refusal(messages.message("noFolder", path));
			return placed.value;
		},
		repository: (folder, ctx) => repositoryAt(git, reach, folder, ctx),
	};
}

/** The folders the session's agents work in on `machine` now. */
async function foldersOf(session: SessionId, machine: MachineId, ctx: Ctx): Promise<readonly string[]> {
	const place = await ctx.get(PlaceFoldersOf, { workspace: session, machine });
	try {
		return await foldersNow(place, ctx);
	} finally {
		place.release();
	}
}

/** The repository that holds `folder`, and whether `reach` reaches all of it. */
async function repositoryAt(
	host: Host,
	reach: PlaceReach,
	folder: FolderPath,
	ctx: Context,
): Promise<OnDisk | undefined> {
	const place = await placeOf(host, folder, ctx);
	if (place === undefined) return undefined;
	if (reach.kind !== "read") return { place, open: reach.kind === "use" };
	return { place, open: await isInside(host.env, place, (path) => inFolders(reach.folders, path), ctx) };
}

/** The most entries of the session's folder that are looked at, and the most folders among them that are looked into. */
const ENTRIES_MAX = 10_000;
const FOLDERS_MAX = 1000;

/** How long repositories are looked for, in milliseconds. What was found by then is the answer. */
const SEARCH_MS = 10_000;

/** The repositories the caller may look at: the one holding `folder`, those right below it, and their worktrees. */
async function repositoriesIn(on: Machine, folder: FolderPath, asking: Ctx) {
	// When the time is over, this ends whatever still runs.
	const { context: ctx, cancel } = withCancel(asking);
	const timer = setTimeout(() => cancel(new Error("git-graph: enough time")), SEARCH_MS);
	try {
		const own = await on.repository(folder, ctx).catch((error: unknown) => {
			if (!ctx.abortSignal?.aborted) throw error;
			return undefined;
		});
		const { repositories, cut } = await repositoriesFrom(on, own, folder, ctx);
		asking.abortSignal?.throwIfAborted();
		// The folder's own repository is there, and the caller may not look: say so, not that there is none.
		if (repositories.length === 0 && own !== undefined) throw outsideFolders(own.place.root);
		return { repositories, cut: cut || ctx.abortSignal?.aborted === true };
	} finally {
		clearTimeout(timer);
	}
}

/** As `repositoriesIn`, with what is found until `ctx` ends. */
async function repositoriesFrom(on: Machine, own: OnDisk | undefined, folder: FolderPath, ctx: Context) {
	const { env } = on.host;
	// One broken repository does not hide the others.
	const look = async (path: string) => {
		const placed = await placedFolder(env, path, ctx);
		return placed.ok ? on.repository(placed.value, ctx).catch(() => undefined) : undefined;
	};
	const found = new Map<FolderPath, Repository>();
	/** One place of each repository, by what its work trees share. */
	const places = new Map<string, Place>();
	const add = (each: OnDisk | undefined, kind: Repository["kind"], branch: string) => {
		if (!each?.open || found.has(each.place.root)) return;
		const { root, shared } = each.place;
		found.set(root, { root, kind, branch });
		if (!places.has(shared)) places.set(shared, each.place);
	};
	add(own, "here", "");
	const below = await foldersWithGit(env, folder, ctx);
	for (const each of await inTurns(below.folders, look)) add(each, "below", "");
	const trees = await inTurns([...places.values()], (place) => worktreesAt(on.host, place, ctx).catch(() => []));
	const others: Worktree[] = [];
	for (const tree of trees.flat()) {
		const known = found.get(tree.path as FolderPath);
		if (known === undefined) others.push(tree);
		else found.set(known.root, { ...known, branch: tree.branch });
	}
	const room = Math.max(0, REPOSITORIES_MAX - found.size);
	const looked = await inTurns(others.slice(0, room), async ({ path, branch }) => ({ each: await look(path), branch }));
	for (const { each, branch } of looked) add(each, "worktree", branch);
	return {
		repositories: [...found.values()].slice(0, REPOSITORIES_MAX),
		cut: below.cut || others.length > room || found.size > REPOSITORIES_MAX,
	};
}

/** The worktrees of the repository at `place`, wherever they are. */
async function worktreesAt(host: Host, place: Place, ctx: Context): Promise<Worktree[]> {
	const git = new Git(host, place, ctx);
	const args = ["worktree", "list", "--porcelain"];
	const out = await git.run([...args, "-z"], 1024 * 1024);
	// Git before 2.36 has no `-z` here.
	return out.code === 0 ? worktreesOf(out.text, "\0") : worktreesOf((await git.run(args, 1024 * 1024)).text, "\n");
}

/** The first folders right below `folder` with a `.git` of their own, by name. A link to a folder is not followed. */
async function foldersWithGit(env: ExecutionEnv, folder: FolderPath, ctx: Context) {
	const opened = await env.openDirReader(folder, ctx);
	if (!opened.ok) return { folders: [], cut: false };
	const names: string[] = [];
	let looked = 0;
	let cut = false;
	try {
		for (;;) {
			const page = await opened.value.next(500, ctx);
			if (!page.ok) break;
			looked += page.value.entries.length;
			for (const { kind, name } of page.value.entries) if (kind === "directory" && name !== ".git") names.push(name);
			if (page.value.done) break;
			cut = looked >= ENTRIES_MAX;
			if (cut) break;
		}
	} finally {
		await opened.value.close(BACKGROUND_CONTEXT);
	}
	const paths = names
		.sort()
		.slice(0, FOLDERS_MAX)
		.map((name) => appendedPath(folder, name))
		.filter((path) => path !== undefined);
	const git = await inTurns(paths, (path) => env.fileInfo(appendedPath(path, ".git")!, ctx));
	const folders = paths.filter((_path, at) => git[at]?.ok);
	cut ||= names.length > FOLDERS_MAX || folders.length > REPOSITORIES_MAX;
	return { folders: folders.slice(0, REPOSITORIES_MAX), cut };
}

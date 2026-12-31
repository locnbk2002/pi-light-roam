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
	inFolders,
	outsideFolders,
	type PlaceReach,
	placeReachNow,
	reachablePath,
} from "@earendil-works/pi-roam/v1/server/files";
import { GitGraph, REPOSITORIES_MAX, type Repository } from "./contract.ts";
import { type Worktree, worktreesOf } from "./git-parse.ts";
import { Git, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";
import { isInside, type Place, placeOf } from "./place.ts";
import { branchesOf, commitOf, filesOf, findIn, pageOf, patchOf, stateOf } from "./repository.ts";
import { inTurns, type Snapshot, withSnapshot } from "./snapshot.ts";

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
				{ machine, root, branches }: { machine: MachineId; root: FolderPath; branches?: readonly string[] },
				ctx: Ctx,
				work: (snapshot: Snapshot) => T | Promise<T>,
			): Promise<T> => {
				const on = await machineOf(machine, ctx);
				const folder = await on.folder(root, ctx);
				const found = await on.repository(folder, ctx);
				if (found === undefined) throw refusal(messages.message("noRepository", root));
				if (!found.open) throw outsideFolders(root);
				const how = { chosen: branches, limited: on.limited };
				const answer = await withSnapshot(on.env, found.place, how, ctx, async (snapshot) => work(snapshot));
				if (on.limited && !isDeepStrictEqual(await on.repository(folder, ctx), found)) throw outsideFolders(root);
				return answer;
			};
			return {
				repositories: async ({ at }, ctx) => {
					const on = await machineOf(at.machine, ctx);
					return repositoriesIn(on, await on.folder(at.folder, ctx), ctx);
				},
				status: (at, ctx) => look(at, ctx, stateOf),
				branches: (at, ctx) => look(at, ctx, branchesOf),
				log: (at, ctx) => look(at, ctx, (snapshot) => pageOf(snapshot, at)),
				commit: (at, ctx) => look(at, ctx, (snapshot) => commitOf(snapshot, at.hash)),
				files: (at, ctx) => look(at, ctx, (snapshot) => filesOf(snapshot, at.span)),
				patch: (at, ctx) => look(at, ctx, (snapshot) => patchOf(snapshot, at.span, at.path, at.previous)),
				find: (at, ctx) => look(at, ctx, (snapshot) => findIn(snapshot, at.text, at.branches)),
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
	readonly env: ExecutionEnv;
	/** The caller sees only what lies in the session's folders, and there only commits the graph has. */
	readonly limited: boolean;
	/** Folder `path` as the machine spells it; refused when the caller does not reach it, or it is not there. */
	folder(path: string, ctx: Ctx): Promise<FolderPath>;
	/** The repository that holds `folder`; none outside any. */
	repository(folder: FolderPath, ctx: Ctx): Promise<OnDisk | undefined>;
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
	return {
		env,
		limited: reach.kind !== "use",
		folder: async (path, ctx) => {
			const reached = reach.kind === "read" ? await reachablePath(host, reach, session, path, ctx) : path;
			const placed = await placedFolder(env, reached, ctx);
			if (!placed.ok) throw refusal(messages.message("noFolder", path));
			return placed.value;
		},
		repository: (folder, ctx) => repositoryAt(env, reach, folder, ctx),
	};
}

/** The repository that holds `folder`, and whether `reach` reaches all of it. */
async function repositoryAt(
	env: ExecutionEnv,
	reach: PlaceReach,
	folder: FolderPath,
	ctx: Context,
): Promise<OnDisk | undefined> {
	const place = await placeOf(env, folder, ctx);
	if (place === undefined) return undefined;
	if (reach.kind !== "read") return { place, open: reach.kind === "use" };
	return { place, open: await isInside(env, place, (path) => inFolders(reach.folders, path), ctx) };
}

/** The most folders right below the session's that are looked into. */
const FOLDERS_MAX = 1000;

/** How long repositories are looked for, in milliseconds. What was found by then is the answer. */
const SEARCH_MS = 10_000;

/** The repositories the caller may look at: the one holding `folder`, those right below it, and their worktrees. */
async function repositoriesIn(on: Machine, folder: FolderPath, ctx: Ctx) {
	const until = performance.now() + SEARCH_MS;
	let cut = false;
	/** `work` unless the time is over. */
	const inTime = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
		if (performance.now() < until) return work();
		cut = true;
		return undefined;
	};
	const look = (path: string) =>
		inTime(async () => {
			const placed = await placedFolder(on.env, path, ctx);
			// One broken repository does not hide the others.
			return placed.ok ? on.repository(placed.value, ctx).catch(() => undefined) : undefined;
		});
	const found = new Map<FolderPath, Repository>();
	/** One place of each repository, by what its work trees share. */
	const places = new Map<string, Place>();
	const add = (each: OnDisk | undefined, kind: Repository["kind"], branch: string) => {
		if (!each?.open || found.has(each.place.root)) return;
		const { root, shared } = each.place;
		found.set(root, { root, kind, branch });
		if (!places.has(shared)) places.set(shared, each.place);
	};
	const own = await on.repository(folder, ctx);
	add(own, "here", "");
	const below = await foldersWithGit(on.env, folder, inTime, ctx);
	cut ||= below.cut;
	for (const each of await inTurns(below.folders, look)) add(each, "below", "");
	ctx.abortSignal?.throwIfAborted();
	// The folder's own repository is there, and the caller may not look: say so, not that there is none.
	if (found.size === 0 && own !== undefined) throw outsideFolders(own.place.root);
	const trees = await inTurns([...places.values()], (place) =>
		inTime(() => worktreesAt(on.env, place, ctx).catch(() => [])),
	);
	const others: Worktree[] = [];
	for (const tree of trees.flatMap((each) => each ?? [])) {
		const known = found.get(tree.path as FolderPath);
		if (known === undefined) others.push(tree);
		else found.set(known.root, { ...known, branch: tree.branch });
	}
	const room = Math.max(0, REPOSITORIES_MAX - found.size);
	const looked = await inTurns(others.slice(0, room), async ({ path, branch }) => ({ each: await look(path), branch }));
	for (const { each, branch } of looked) add(each, "worktree", branch);
	ctx.abortSignal?.throwIfAborted();
	return {
		repositories: [...found.values()].slice(0, REPOSITORIES_MAX),
		cut: cut || others.length > room || found.size > REPOSITORIES_MAX,
	};
}

/** The worktrees of the repository at `place`, wherever they are. */
async function worktreesAt(env: ExecutionEnv, { root }: Place, ctx: Ctx): Promise<Worktree[]> {
	const git = new Git(env, root, ctx);
	const args = ["worktree", "list", "--porcelain"];
	const out = await git.run([...args, "-z"], 1024 * 1024);
	// Git before 2.36 has no `-z` here.
	return out.code === 0 ? worktreesOf(out.text, "\0") : worktreesOf((await git.run(args, 1024 * 1024)).text, "\n");
}

/** The first folders right below `folder` with a `.git` of their own, by name. A link to a folder is not followed. */
async function foldersWithGit(
	env: ExecutionEnv,
	folder: FolderPath,
	inTime: <T>(work: () => Promise<T>) => Promise<T | undefined>,
	ctx: Context,
) {
	const opened = await env.openDirReader(folder, ctx);
	if (!opened.ok) return { folders: [], cut: false };
	const names: string[] = [];
	let cut = false;
	try {
		for (;;) {
			const page = await opened.value.next(500, ctx);
			if (!page.ok) break;
			for (const { kind, name } of page.value.entries) if (kind === "directory" && name !== ".git") names.push(name);
			cut = names.length > FOLDERS_MAX;
			if (page.value.done || cut) break;
		}
	} finally {
		await opened.value.close(ctx);
	}
	const paths = names
		.sort()
		.slice(0, FOLDERS_MAX)
		.map((name) => appendedPath(folder, name))
		.filter((path) => path !== undefined);
	const git = await inTurns(paths, (path) => inTime(() => env.fileInfo(appendedPath(path, ".git")!, ctx)));
	const folders = paths.filter((_path, at) => git[at]?.ok);
	return { folders: folders.slice(0, REPOSITORIES_MAX), cut: cut || folders.length > REPOSITORIES_MAX };
}

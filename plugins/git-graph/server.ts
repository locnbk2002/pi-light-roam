// The graph on the server: who may look, and at which repository.
//
// A person present in the session may ask. Each call checks anew what they reach on the machine there (`placeReachNow`,
// the rule of Pi Roam's own Files and Changes). With Use they may look at any repository on it. With Read alone they see
// the session's files, so the repository has to be inside the session's folders: its root, and also where Git keeps its
// history, because the graph shows all of it. A page's choice of a folder is never trusted: Git is asked again which
// repository is there.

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
import { worktreesOf } from "./git-parse.ts";
import { firstLine, Git, refusal } from "./git-run.ts";
import { messages } from "./messages.ts";
import { branchesOf, commitOf, filesOf, findIn, pageOf, patchOf, stateOf } from "./repository.ts";

export default defineFacet((host) => {
	host.serve(
		GitGraph,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const machineOf = (machine: MachineId, ctx: Ctx) =>
				machineFor({ things, keep: keep.value, session, caller }, machine, ctx);
			/** Git in the repository a page names, once the caller may look at it. */
			const open = async ({ machine, root }: { machine: MachineId; root: FolderPath }, ctx: Ctx) => {
				const on = await machineOf(machine, ctx);
				const found = await on.repository(await on.folder(root, ctx), ctx);
				if (found === undefined) throw refusal(messages.message("noRepository", root));
				if (!found.open) throw outsideFolders(root);
				return new Git(on.env, found.root, ctx);
			};
			return {
				repositories: async ({ at }, ctx) => {
					const on = await machineOf(at.machine, ctx);
					return repositoriesIn(on, await on.folder(at.folder, ctx), ctx);
				},
				status: async (at, ctx) => stateOf(await open(at, ctx)),
				branches: async (at, ctx) => branchesOf(await open(at, ctx)),
				log: async (at, ctx) => pageOf(await open(at, ctx), at),
				commit: async (at, ctx) => commitOf(await open(at, ctx), at.hash),
				files: async (at, ctx) => filesOf(await open(at, ctx), at.span),
				patch: async (at, ctx) => patchOf(await open(at, ctx), at.span, at.path, at.previous),
				find: async (at, ctx) => findIn(await open(at, ctx), at.text, at.branches),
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
type OnDisk = { readonly root: FolderPath; readonly open: boolean };

/** A machine as one caller reaches it now. */
type Machine = {
	readonly env: ExecutionEnv;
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
	const git = new Git(env, folder, ctx);
	const top = await git.run(["rev-parse", "--show-toplevel"], 64 * 1024);
	if (top.code !== 0) {
		// A bare repository has no work tree: a session does not work in one.
		if (/not a git repository|must be run in a work tree/.test(top.error)) return undefined;
		throw refusal(messages.message("failed", firstLine(top.error)));
	}
	const root = await placedFolder(env, withoutEnd(top.text), ctx);
	if (!root.ok) return undefined;
	if (reach.kind !== "read") return { root: root.value, open: reach.kind === "use" };
	if (!inFolders(reach.folders, root.value)) return { root: root.value, open: false };
	// A `.git` file can lead to any repository on the machine.
	const history = await git.must(["rev-parse", "--path-format=absolute", "--git-common-dir"], 64 * 1024);
	const real = await env.canonicalPath(withoutEnd(history.text), ctx);
	return { root: root.value, open: real.ok && inFolders(reach.folders, real.value) };
}

/** A path Git printed, without the line's end. */
function withoutEnd(text: string): string {
	return text.replace(/\r?\n$/, "");
}

/** The most folders right below the session's that are looked into. */
const FOLDERS_MAX = 1000;

/** How many of them at once. */
const AT_ONCE = 8;

/** The repositories the caller may look at: the one holding `folder`, those right below it, and their worktrees. */
async function repositoriesIn(on: Machine, folder: FolderPath, ctx: Ctx) {
	const own = await on.repository(folder, ctx);
	const below = await foldersWithGit(on.env, folder, ctx);
	const found = new Map<FolderPath, Repository>();
	const add = (root: FolderPath, kind: Repository["kind"], branch: string) => {
		if (!found.has(root)) found.set(root, { root, kind, branch });
	};
	const looked = await inTurns(below.folders, async (path) => {
		// One broken repository does not hide the others.
		const placed = await placedFolder(on.env, path, ctx);
		return placed.ok ? on.repository(placed.value, ctx).catch(() => undefined) : undefined;
	});
	const open = [...(own?.open ? [{ ...own, kind: "here" as const }] : [])];
	const repositories = [
		...open,
		...looked.flatMap((each) => (each?.open && each.root !== own?.root ? [{ ...each, kind: "below" as const }] : [])),
	];
	ctx.abortSignal?.throwIfAborted();
	// The folder's own repository is there, and the caller may not look: say so, not that there is none.
	if (repositories.length === 0 && own !== undefined) throw outsideFolders(own.root);
	const trees = await inTurns(repositories, ({ root }) => worktreesAt(on, root, ctx));
	for (const [at, { root, kind }] of repositories.entries())
		add(root, kind, trees[at]!.find((tree) => tree.root === root)?.branch ?? "");
	for (const { root, branch } of trees.flat()) add(root, "worktree", branch);
	return {
		repositories: [...found.values()].slice(0, REPOSITORIES_MAX),
		cut: below.cut || found.size > REPOSITORIES_MAX,
	};
}

/** The worktrees of the repository at `root` that the caller may look at. */
async function worktreesAt(on: Machine, root: FolderPath, ctx: Ctx) {
	const git = new Git(on.env, root, ctx);
	const args = ["worktree", "list", "--porcelain"];
	const out = await git.run([...args, "-z"], 1024 * 1024);
	// Git before 2.36 has no `-z` here.
	const listed =
		out.code === 0 ? worktreesOf(out.text, "\0") : worktreesOf((await git.run(args, 1024 * 1024)).text, "\n");
	const trees = await inTurns(listed.slice(0, REPOSITORIES_MAX), async ({ path, branch }) => {
		const placed = await placedFolder(on.env, path, ctx);
		if (!placed.ok) return [];
		if (placed.value === root) return [{ root, branch }];
		const tree = await on.repository(placed.value, ctx).catch(() => undefined);
		return tree?.open ? [{ root: tree.root, branch }] : [];
	});
	return trees.flat();
}

/** The folders right below `folder` with a `.git` of their own, by name. A link to a folder is not followed. */
async function foldersWithGit(env: ExecutionEnv, folder: FolderPath, ctx: Context) {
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
	const git = await inTurns(paths, async (path) => (await env.fileInfo(appendedPath(path, ".git")!, ctx)).ok);
	return { folders: paths.filter((_path, at) => git[at]), cut };
}

/** `work` for every item, a few at a time; its answers in the items' order. */
async function inTurns<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
	const answers: R[] = [];
	let next = 0;
	const worker = async () => {
		for (let at = next++; at < items.length; at = next++) answers[at] = await work(items[at]!);
	};
	await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
	return answers;
}

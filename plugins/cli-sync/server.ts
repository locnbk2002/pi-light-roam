// The server's side: it follows the CLI's sessions folder, gives each CLI session a Roam session and wakes that
// session's worker, which does the syncing (`worker.ts`); and it answers a worker which file is its session's.
import { type FSWatcher, watch } from "node:fs";
import { access, lstat, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import {
	allow,
	awaitWithContext,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	type Host,
	NAME_MAX,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	SelectionList,
	type SessionId,
	sessionOf,
	type TypedPath,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	callerKey,
	Gives,
	makeWorkspace,
	OneThing,
	People,
	RolePersons,
	ServerRuntime,
	serveSelections,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults, SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type CliSession, firstPrompt, idInName, readSession, sessionFile, sessionName } from "./cli-file.ts";
import { CliLink, CliPairs } from "./contract.ts";
import { hasTurn } from "./merge.ts";
import { cliSyncPlugin } from "./plugin.ts";
import { type Pair, PairStore, servePairStore } from "./store.ts";

/** A CLI session without a Roam session gets one if it was used in this time. An older one does once it is used. */
const RECENT_MS = 7 * 24 * 60 * 60_000;

/** How often the folder is looked through besides: a change the system didn't tell, a turn given up. */
const SCAN_MS = 30_000;

/** How often while the folder cannot be followed, as before the first session of a CLI just installed. */
const UNFOLLOWED_MS = 3000;

/** How long after a change the folder is looked through: a turn's lines come together. */
const SETTLE_MS = 400;

/** How many sessions sync at a time: each has a process of its own. */
const AT_ONCE = 2;

/** How long a file that couldn't be brought in step is left alone. */
const AGAIN_MS = 60_000;

const Projects = cliSyncPlugin.selection("projects", { kinds: [Project], depth: "everything", sort: [] });

type ServerCtx = Ctx<PiRoamPrincipal>;

export default defineFacet((host, facet) => {
	servePairStore(host);
	serveSelections(host, [Projects]);

	facet.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(PairStore, {})).removed({ session }, ctx);
	});

	host.serve(
		CliPairs,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				pair: ({ at }, ctx) =>
					runtime.value.host.root(async (root) => {
						const { home } = runtime.value;
						const owner = await (await root.get(People, {})).owner({}, root);
						const store = await root.get(PairStore, {});
						const there = await store.bySession({ session }, root);
						const pair = there ?? (at === undefined ? null : await newPair(session, at, owner.person, home, root));
						if (pair === null || pair.gone) return null;
						return {
							file: pair.file,
							cli: pair.cli,
							folder: at?.folder ?? home,
							// A session begun in the CLI had its file before it had a pair.
						written: pair.size > 0 || pair.cli !== session ? ("yes" as const) : ("no" as const),
							owner: { person: owner.person, name: owner.name },
							agentDir: agentDir(home),
						};
					}, ctx),
				made: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(PairStore, {});
						const pair = await store.bySession({ session }, root);
						// No session file is one byte long, so this is never taken for in step.
						if (pair?.size === 0) await store.synced({ session, size: 1, name: pair.name }, root);
						return null;
					}, ctx),
				done: ({ size, name, by }, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(PairStore, {});
						const pair = await store.bySession({ session }, root);
						if (pair === null) return null;
						const here = await root.get(Workspace, { workspace: session });
						const now = here.info.value.name;
						const last = pair.name.slice(0, NAME_MAX);
						// The side whose name changed names the other; when both did, the CLI's stands.
						if (name !== undefined && name !== pair.name) {
							const cut = name.slice(0, NAME_MAX);
							// An earlier name of Roam's own: Roam was named again before it was in the file.
							if (by === "roam" && now !== cut) return { kind: "name" as const, name: now };
							if (now !== cut) await withTicks(here, "rename")!.setName({ name: cut }, root);
							await store.synced({ session, size, name }, root);
							return null;
						}
						// Recorded once the file has it: a write that failed is made again at the next sync.
						if (now !== last) return { kind: "name" as const, name: now };
						await store.synced({ session, size, name: pair.name }, root);
						return null;
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("cli-sync: a session's worker only"),
				),
		},
	);

	contribute(host, cliSyncPlugin.id("scanner"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const { host: server, home } = runtime.value;
			const scanner = new Scanner(server, home);
			let wake = Promise.withResolvers<void>();
			let watcher: FSWatcher | undefined;
			const lost = () => {
				watcher = undefined;
			};
			try {
				for (;;) {
					// The folder comes with the CLI's first session; a watcher that failed is made anew.
					watcher ??= follow(sessionsDir(home), () => wake.resolve(), lost);
					await scanner.scan(ctx);
					const timer = setTimeout(() => wake.resolve(), watcher === undefined ? UNFOLLOWED_MS : SCAN_MS);
					await awaitWithContext(wake.promise, ctx).finally(() => clearTimeout(timer));
					await awaitWithContext(new Promise((done) => setTimeout(done, SETTLE_MS)), ctx);
					wake = Promise.withResolvers();
				}
			} catch (error) {
				if (ctx.abortSignal?.aborted !== true) throw error;
			} finally {
				watcher?.close();
			}
		});
	});
});

/** Whether the plugin goes (an apply, the server's end): a call read anew each time, as it changes under an await. */
const stopped = (ctx: ServerCtx) => ctx.abortSignal?.aborted === true;

const agentDir = (home: string) => join(home, ".pi", "agent");
const sessionsDir = (home: string) => join(agentDir(home), "sessions");

/** Follows a folder with everything below it; `undefined` when it isn't there. */
function follow(folder: string, changed: () => void, failed: () => void): FSWatcher | undefined {
	try {
		const watcher = watch(folder, { recursive: true, persistent: false }, changed);
		watcher.on("error", () => {
			watcher.close();
			failed();
		});
		return watcher;
	} catch {
		return undefined;
	}
}

/** Gives a Roam session a CLI file to be; `null` when it works elsewhere or isn't the owner's to read. */
async function newPair(
	session: SessionId,
	at: { readonly machine: string; readonly folder: string },
	owner: PersonId,
	home: string,
	ctx: ServerCtx,
): Promise<Pair | null> {
	const device: string = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	if (at.machine !== device) return null;
	const gives = await ctx.get(Gives, { workspace: session, callerKey: callerKey({ kind: "person", person: owner, name: "" }) });
	if (gives.answers.value[session] === undefined) return null;
	const file = sessionFile(sessionsDir(home), {
		cwd: at.folder,
		timestamp: new Date().toISOString(),
		id: session,
	});
	// No name yet: the first sync writes the session's into the file.
	return (await ctx.get(PairStore, {})).add({ cli: session, session, file, size: 0, name: "", gone: false }, ctx);
}

type Found = { readonly file: string; readonly size: number; readonly changedAt: number };

/** Looks through the CLI's sessions and syncs those that changed. */
class Scanner {
	readonly #host: Host<PiRoamPrincipal>;
	readonly #home: string;
	/** Files looked at and left, by the size they had, with the time to look again (a turn under way, a failure). */
	readonly #left = new Map<string, { readonly size: number; readonly until: number }>();

	/** Sessions not to be placed (again) while this runs, so it isn't looked up at every scan. */
	readonly #placed = new Set<SessionId>();
	/** Projects are made one after the other: two sessions of a new folder share one. */
	#grouping: Promise<unknown> = Promise.resolve();
	/** When the names were compared last: a rename in Roam changes no file. */
	#namedAt = 0;

	constructor(host: Host<PiRoamPrincipal>, home: string) {
		this.#host = host;
		this.#home = home;
	}

	async scan(ctx: ServerCtx): Promise<void> {
		const files = await this.#files();
		const names = Date.now() - this.#namedAt >= SCAN_MS;
		if (names) this.#namedAt = Date.now();
		let at = 0;
		const one = async () => {
			while (at < files.length && !stopped(ctx)) {
				const found = files[at++]!;
				const { file, size } = found;
				const left = this.#left.get(file);
				if (left?.size === size && Date.now() < left.until) continue;
				try {
					const until = await this.#host.root((root) => this.#sync(found, names, root), ctx);
					if (until === undefined) this.#left.delete(file);
					else this.#left.set(file, { size, until });
				} catch (error) {
					if (stopped(ctx)) return;
					this.#left.set(file, { size, until: Date.now() + 5 * AGAIN_MS });
					reportError(`cli-sync: ${file} could not be synced`, error, ctx);
				}
			}
		};
		await Promise.all(Array.from({ length: AT_ONCE }, one));
	}

	/** Every session file, the one used last first. */
	async #files(): Promise<Found[]> {
		const root = sessionsDir(this.#home);
		const folders = await readdir(root, { withFileTypes: true }).catch(() => []);
		const found: Found[] = [];
		for (const folder of folders) {
			if (!folder.isDirectory() || !folder.name.startsWith("--")) continue;
			for (const name of await readdir(join(root, folder.name)).catch(() => [])) {
				const file = join(root, folder.name, name);
				if (idInName(file) === undefined) continue;
				// A link is no file here: what it leads to may lie anywhere.
				const stats = await lstat(file).catch(() => undefined);
				if (stats?.isFile()) found.push({ file, size: stats.size, changedAt: stats.mtimeMs });
			}
		}
		return found.sort((a, b) => b.changedAt - a.changedAt);
	}

	/** Syncs one file; answers until when to leave it alone at this size, `undefined`: it is in step. */
	async #sync({ file, size, changedAt }: Found, names: boolean, ctx: ServerCtx): Promise<number | undefined> {
		const store = await ctx.get(PairStore, {});
		let pair = await store.byCli({ cli: idInName(file)! }, ctx);
		if (pair === null) {
			if (Date.now() - changedAt > RECENT_MS) return Number.POSITIVE_INFINITY;
			const session = await readSession(file);
			// A copy under another name: its session has a file already.
			if (session === undefined || session.header.id !== idInName(file)) return Number.POSITIVE_INFINITY;
			if (!(await wanted(session))) return Number.POSITIVE_INFINITY;
			pair = await this.#make(session, file, store, ctx);
		}
		if (pair.gone || pair.file !== file) return Number.POSITIVE_INFINITY;
		if (pair.cli !== pair.session && !this.#placed.has(pair.session)) {
			this.#placed.add(pair.session);
			try {
				await this.#place(pair, store, ctx);
			} catch (error) {
				if (stopped(ctx)) throw error;
				// It syncs where it is; the next start tries to place it again.
				reportError(`cli-sync: ${file} could not be put into its folder's project`, error, ctx);
			}
		}
		if (pair.size === size && !(names && (await renamed(pair, ctx)))) return undefined;
		const [archived] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [pair.session] }, ctx);
		// Restored, it syncs: looked at again now and then.
		if (archived?.archived !== false) return Date.now() + AGAIN_MS;
		const link = await ctx.get(CliLink, { session: pair.session });
		const { kind } = await link.sync({}, ctx);
		// A turn under way changes the file when it goes on; one given up doesn't, so it is asked about again.
		return kind === "synced" ? undefined : Date.now() + AGAIN_MS;
	}

	/** Makes the Roam session of a CLI session, in the project of its folder. */
	async #make(
		session: CliSession,
		file: string,
		store: Reference<typeof PairStore>,
		ctx: ServerCtx,
	): Promise<Pair> {
		const things = await ctx.get(Things, {});
		const owner = await (await ctx.get(People, {})).owner({}, ctx);
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as string as MachineId;
		const { id: cli, cwd } = session.header;
		const name = sessionName(session).name ?? promptName(firstPrompt(session) ?? "");
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: (await this.#group(cwd, store, ctx)) ?? (await things.pi({}, ctx)),
				name: name.slice(0, NAME_MAX),
				// Private, whatever the project's sessions are: it holds what was said in a terminal of the owner's, who can
				// share it like any session.
				input: { shared: false, location: { kind: "folder", location: { machine, folder: cwd as TypedPath } } },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		const pair = await store.add({ cli, session: sessionOf(made.workspace), file, size: 0, name, gone: false }, ctx);
		await store.placed({ session: pair.session }, ctx);
		return pair;
	}

	/**
	 * Puts a session that an earlier version left in Pi itself into the project made for its folder, once: at the first
	 * start of this version, or never. Not into a person's project: whoever has or gets access there, by a role, an
	 * elevation or an invite, could read what was said before.
	 */
	async #place({ cli, session, file }: Pair, store: Reference<typeof PairStore>, ctx: ServerCtx): Promise<void> {
		if (await store.isPlaced({ session }, ctx)) return;
		const things = await ctx.get(Things, {});
		const [archived] = await things.archivedOf({ workspaces: [session] }, ctx);
		const pi = await things.pi({}, ctx);
		// An archived one stays where it was archived.
		if (archived?.archived === false && (await ctx.get(Workspace, { workspace: session })).info.value.parent === pi) {
			const read = await readSession(file);
			// Another session's file at this one's path says nothing about its folder.
			if (read?.header.id !== cli) return;
			const to = await this.#group(read.header.cwd, store, ctx);
			if (to !== undefined && (await isUnshared(to, pi, store, ctx))) {
				const top = await ctx.get(Workspace, { workspace: pi });
				await withTicks(top, "move")!.moveWorkspace({ workspace: session, to }, ctx);
			}
		}
		await store.placed({ session }, ctx);
	}

	/** The project for the sessions of CLI folder `folder`, made if there is none; `undefined`: they stay in Pi itself. */
	#group(folder: string, store: Reference<typeof PairStore>, ctx: ServerCtx): Promise<WorkspaceId | undefined> {
		const run = async () => {
			const things = await ctx.get(Things, {});
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as string as MachineId;
			const own = await projectOf(folder, machine, store, ctx);
			if (own !== undefined) return own;
			for (const project of await store.groupsOf({ folder }, ctx)) {
				const [found] = await things.archivedOf({ workspaces: [project] }, ctx);
				if (found?.archived === false) return project;
			}
			const there = await access(folder).then(
				() => true,
				() => false,
			);
			if (!there || (await isTemporary(folder, this.#home))) return undefined;
			const { person } = await (await ctx.get(People, {})).owner({}, ctx);
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{
					workspace: await things.pi({}, ctx),
					name: (basename(folder) || folder).slice(0, NAME_MAX),
					// Private, as its sessions are.
					input: { folder: folder as TypedPath, machine, private: true },
					by: { kind: "person", person },
				},
				ctx,
			);
			await store.grouped({ folder, project: workspace }, ctx);
			return workspace;
		};
		const next = this.#grouping.then(run, run);
		this.#grouping = next.catch(() => undefined);
		return next;
	}
}

/** Whether `project` is one the plugin made, still right below Pi itself, and no one but the machine's owner has a role in it. */
async function isUnshared(
	project: WorkspaceId,
	pi: WorkspaceId,
	store: Reference<typeof PairStore>,
	ctx: ServerCtx,
): Promise<boolean> {
	if (!(await store.isGroup({ project }, ctx))) return false;
	if ((await ctx.get(Workspace, { workspace: project })).info.value.parent !== pi) return false;
	const { person: owner } = await (await ctx.get(People, {})).owner({}, ctx);
	const { persons } = await ctx.get(RolePersons, { workspace: project });
	return persons.value.every((person) => person === owner);
}

/** Whether a folder is one of the system's for temporary files, which a script's sessions run in: no project of its own. */
async function isTemporary(folder: string, home: string): Promise<boolean> {
	const real = (path: string) => realpath(path).catch(() => path);
	const [at, own, ...temporary] = await Promise.all([folder, home, tmpdir(), "/tmp"].map(real));
	const below = (parent: string) => `${at}${sep}`.startsWith(parent + sep);
	return !below(own!) && temporary.some(below);
}

/** Whether the session's name in Roam isn't the one both sides had last. */
async function renamed(pair: Pair, ctx: ServerCtx): Promise<boolean> {
	const here = await ctx.get(Workspace, { workspace: pair.session });
	return here.info.value.name !== pair.name.slice(0, NAME_MAX);
}

/** A name from a first prompt: its first line, cut at a word. */
export function promptName(prompt: string): string {
	const lines = prompt.split("\n").map((each) => each.trim());
	const line = lines.find((each) => each !== "") ?? "CLI session";
	if (line.length <= 60) return line;
	const space = line.lastIndexOf(" ", 60);
	return `${line.slice(0, space > 20 ? space : 60)}…`;
}

/** Whether a CLI session gets a Roam session: a person's, with an answer, in a folder that is still there. */
async function wanted(session: CliSession): Promise<boolean> {
	const prompt = firstPrompt(session);
	if (prompt === undefined || !hasTurn(session)) return false;
	// A subagent's: its task comes as a file its parent session wrote beside its own.
	if (/^<file name="[^"]*\/artifacts\//.test(prompt)) return false;
	return access(session.header.cwd).then(
		() => true,
		() => false,
	);
}

/**
 * The project a person made whose sessions start in `folder`, else the nearest one above it; `undefined`: none. One the
 * plugin made holds its own folder's sessions alone, or the home folder's would take all.
 */
async function projectOf(
	folder: string,
	machine: MachineId,
	store: Reference<typeof PairStore>,
	ctx: ServerCtx,
): Promise<WorkspaceId | undefined> {
	const projects = await ctx.get(SelectionList, {
		screen: cliSyncPlugin.id("projects"),
		selection: Projects.name,
		workspace: PI_WORKSPACE,
	});
	// A list has rows only while it is followed.
	const followed = await projects.list.watch(ctx);
	followed.start(async () => {});
	try {
		while (projects.list.value.moreAfter) await projects.more(ctx);
		let best: { readonly project: WorkspaceId; readonly length: number } | undefined;
		for (const { row } of projects.list.value.rows) {
			const project = row as WorkspaceId;
			const { location } = await nearestDefaults(project, ctx);
			if (location?.kind !== "folder" || location.location.machine !== machine) continue;
			const start: string = location.location.folder;
			if (folder !== start && !folder.startsWith(start.endsWith(sep) ? start : start + sep)) continue;
			if (await store.isGroup({ project }, ctx)) continue;
			if (best === undefined || start.length > best.length) best = { project, length: start.length };
		}
		return best?.project;
	} finally {
		await followed.stop();
	}
}

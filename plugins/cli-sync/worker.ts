// A session's side of the sync, on its worker: the one place that commits CLI turns into the conversation and writes
// Roam's turns into the CLI file, one sync at a time. What crossed is committed with the entries themselves, and a Roam
// entry's id in the file is made from its own, so a crash between the two sides leaves nothing twice.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
	allow,
	awaitWithContext,
	type Context,
	constant,
	contribute,
	defineFacet,
	deny,
	type Reference,
	ResetEntry,
	reportError,
	type Static,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, type InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	defineDoc,
	type EntryId,
	type EntryRecord,
	InboxDoc,
	LiveDoc,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	appendEntries,
	type CliSession,
	createSession,
	isInside,
	nameEntry,
	parseSession,
	readSession,
	sessionName,
} from "./cli-file.ts";
import { CliLink, CliPairs, type Paired, type SyncResult } from "./contract.ts";
import { type CliModel, Importer, linker, type LinkState, openCalls, planExport, planImport, roamEntryOf } from "./merge.ts";
import { cliSyncPlugin } from "./plugin.ts";

type Paired = Static<typeof Paired>;
type SyncResult = Static<typeof SyncResult>;

/** What crossed, per conversation. A fork starts without: it is another line, and only the main one syncs. */
const LinkDoc = defineDoc<LinkState>({
	kind: cliSyncPlugin.id("link-state"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ ids: {}, from: 0 as EntryId, move: "" }),
	checkpointWhen: () => true,
});

/** A CLI turn whose file hasn't grown for this long was given up (a closed terminal), and is taken as it is. */
export const ABANDONED_MS = 15 * 60_000;

/** How long after a commit the worker syncs: a run's last commits come together. */
const SETTLE_MS = 300;

/** How long after a sync that failed the worker tries again. */
const AGAIN_MS = 60_000;

const PAGE = 100;

/** The file or the conversation changed while it was read: the sync starts over. */
const MOVED = Symbol("moved");

export default defineFacet((host) => {
	/** Every sync of this worker, one after the other. */
	let turn: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
		const next = turn.then(run, run);
		turn = next.catch(() => undefined);
		return next;
	};

	host.serve(
		CliLink,
		({ session }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const runtime = self.registry(WorkerRuntime);
			return {
				sync: async (_args, ctx) => {
					await until(harness, (value) => value !== undefined, ctx);
					await until(settings, (value) => value !== undefined, ctx);
					const main = await mainOf(harness.value, settings.value, ctx);
					if (main === undefined) return OFF;
					return runtime.value.host.root(
						async (root) => {
							const pairs = await root.get(CliPairs, {});
							return inTurn(() => sync(harness.value!, session, main, pairs, root));
						},
						ctx,
					);
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "server" ? allow({}) : deny("cli-sync: the server only")) },
	);

	// Roam's own turns: after each commit that added an entry, and once when the session opens.
	contribute(host, cliSyncPlugin.id("follower"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const runtime = self.registry(WorkerRuntime);
		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);
		self.onLive(async (ctx) => {
			const { host: worker, session } = runtime.value;
			const pairs = worker.hold(CliPairs, {}, ctx);
			let wake = Promise.withResolvers<void>();
			let again: ReturnType<typeof setTimeout> | undefined;
			let observation: { detach(): void } | undefined;
			const attach = () => {
				observation?.detach();
				observation = harness.value?.durable.observeCommits({
					advance: ({ changes }) => {
						// A subagent's entries are none of the main conversation's.
						const main = settings.value?.known === true ? conversationId(settings.value.main) : undefined;
						const mine = changes.some(
							(change) =>
								(change.type === "submission" || change.type === "entry") &&
								(main === undefined || change.value.conversationId === main),
						);
						if (mine) wake.resolve();
					},
					end: () => {},
				});
				wake.resolve();
			};
			const opened = await harness.watch(ctx);
			opened.start(async () => attach());
			attach();
			try {
				for (;;) {
					// Ends the loop by throwing once the plugin goes.
					await awaitWithContext(wake.promise, ctx);
					busy.set(1);
					await awaitWithContext(new Promise((done) => setTimeout(done, SETTLE_MS)), ctx);
					wake = Promise.withResolvers();
					try {
						await until(settings, (value) => value !== undefined, ctx);
						const main = await mainOf(harness.value, settings.value, ctx);
						if (main !== undefined) await inTurn(() => sync(harness.value!, session, main, pairs, ctx));
					} catch (error) {
						if (ctx.abortSignal?.aborted === true) continue;
					reportError("cli-sync: a sync failed", error, ctx);
					// Nothing else may change that would bring it up again (a full disk).
					clearTimeout(again);
					again = setTimeout(() => wake.resolve(), AGAIN_MS);
					} finally {
						busy.set(0);
					}
				}
			} catch (error) {
				if (ctx.abortSignal?.aborted !== true) throw error;
			} finally {
				clearTimeout(again);
				observation?.detach();
				await opened.stop();
				pairs.release();
			}
		});
	});
});

const OFF: SyncResult = { kind: "off", size: 0 };

/** The session's main conversation; `undefined` once its work ended. */
async function mainOf(
	open: OpenHarness | undefined,
	settings: SessionSettings | null | undefined,
	ctx: Context,
): Promise<Conversation | undefined> {
	if (open === undefined || open.closing || settings?.known !== true || settings.ended) return undefined;
	return open.durable.conversation(conversationId(settings.main), ctx);
}

/** Brings the file and the conversation in step, as far as both are at rest. */
async function sync(
	open: OpenHarness,
	session: string,
	main: Conversation,
	pairs: Pick<Reference<typeof CliPairs>, "pair" | "made" | "done">,
	ctx: Context,
): Promise<SyncResult> {
	const at = await open.location(conversationKey(main.id), ctx);
	const pair = await pairs.pair(at === undefined ? {} : { at }, ctx);
	if (pair === null) return OFF;
	let seen = pair.written === "yes";
	// The CLI writes whenever it likes, also during a write of this plugin's. So each write is followed by another round,
	// and only a file read in one go that leaves nothing to do on either side counts as in step, at the size it was read.
	for (;;) {
		if (!(await isInside(join(pair.agentDir, "sessions"), pair.file))) return OFF;
		const file = await readSession(pair.file);
		// Deleted in the CLI: it isn't written again. The session in Roam stays.
		if (file === undefined && seen) return OFF;
		// Another session's file under this one's name.
		if (file !== undefined && file.header.id !== pair.cli) return OFF;
		seen ||= file !== undefined;
		const taken = file === undefined ? "none" : await take(session, main, pair, file, ctx);
		if (taken === MOVED) continue;
		if (taken === "busy" || taken === "held") return { kind: taken, size: file!.size };
		const given = await give(session, main, pair, file, ctx);
		if (given === "made") {
			// Told at once: gone from here on, the file was deleted by the user.
			seen = true;
			await pairs.made({}, ctx);
			continue;
		}
		if (given === MOVED) continue;
		if (given === "busy") return { kind: given, size: file?.size ?? 0 };
		// A session nobody wrote in yet has no file, as in the CLI.
		if (file === undefined) return OFF;
		const { name, shown, by } = sessionName(file);
		if (name !== undefined && name !== shown) {
			await appendEntries(pair.file, file, [nameEntry(file, name, name, "cli")]);
			continue;
		}
		const rename = await pairs.done({ size: file.size, by, ...(name === undefined ? {} : { name }) }, ctx);
		if (rename === null) return { kind: "synced", size: file.size };
		await appendEntries(pair.file, file, [nameEntry(file, rename.name, name, "roam")]);
	}
}

/** The conversation's entries from its link's start on, oldest first, with what it was read at. */
async function lineOf(main: Conversation, ctx: Context) {
	const { state, last, working } = await main.commit(
		async (tx) => ({
			state: structuredClone(await plainDoc(tx.doc(LinkDoc, main.id))),
			last: await tx.latestEntryId(main.id),
			working: (await tx.doc(LiveDoc, main.id)).run !== undefined || (await tx.doc(InboxDoc, main.id)).items.length > 0,
		}),
		ctx,
	);
	const line: EntryRecord[] = [];
	let min = state.from;
	while (last !== undefined && min <= last) {
		const query = { minEntryId: min, maxEntryId: last, order: "ascending" } as const;
		const { items } = await main.entries(query, PAGE, undefined, ctx);
		if (items.length === 0) break;
		line.push(...items);
		min = (items.at(-1)!.id + 1) as EntryId;
	}
	return { state, last, working, line };
}

const plainDoc = async (doc: Promise<LinkState>): Promise<LinkState> => JSON.parse(JSON.stringify(await doc)) as LinkState;

/** Takes the finished turns of a branch of the CLI's into the conversation, in one commit; `same`: it has them all. */
async function take(
	session: string,
	main: Conversation,
	pair: Paired,
	file: CliSession,
	ctx: Context,
): Promise<"busy" | "held" | "same" | typeof MOVED> {
	const { state, last, working, line } = await lineOf(main, ctx);
	const stats = await stat(pair.file).catch(() => undefined);
	if (stats === undefined) return MOVED;
	const { mtimeMs } = stats;
	const plan = planImport(file, session, state, line, Date.now() - mtimeMs > ABANDONED_MS);
	if (plan.entries.length > 0 || plan.rewound) {
		if (working) return "busy";
		// Cast: the server answers its owner's person id.
		const author = { kind: "person", ...pair.owner } as InputAuthor;
		const committed = await main.commit(async (tx) => {
			const link = await tx.doc(LinkDoc, main.id);
			const live = await tx.doc(LiveDoc, main.id);
			const inbox = await tx.doc(InboxDoc, main.id);
			if ((await tx.latestEntryId(main.id)) !== last) return MOVED;
			if (live.run !== undefined || inbox.items.length > 0) return "busy";
			if (plan.rewound) {
				// The CLI went back to an earlier turn: its branch goes on in a fresh context, below what was said.
				const reset = await tx.appendEntry(ResetEntry, main.id, { head: "self" });
				link.from = (reset.id + 1) as EntryId;
			}
			if (plan.move !== undefined) link.move = plan.move;
			const relink = linker(file, session, link);
			const known = (id: string) => roamEntryOf(link, session, id);
			const calls = plan.rewound ? new Set<string>() : openCalls(line);
			const importer = new Importer(author, plan.path, known, calls, plan.rewound ? [] : line);
			for (const entry of plan.entries) {
				relink(entry.id, (await tx.appendEntry(main.id, importer.draft(entry))).id);
			}
			return "taken";
		}, ctx);
		// There can be another branch to take, before Roam's line is written.
		return committed === "taken" ? MOVED : committed;
	}
	return plan.held ? "held" : "same";
}

/** Writes Roam's turns into the CLI file, or into one it makes (`made`); `same`: it has them all, `MOVED`: read it again. */
async function give(
	session: string,
	main: Conversation,
	pair: Paired,
	file: CliSession | undefined,
	ctx: Context,
): Promise<"busy" | "same" | "made" | typeof MOVED> {
	const { state, working, line } = await lineOf(main, ctx);
	if (working) return "busy";
	const header = file?.header ?? { id: pair.cli, cwd: pair.folder, timestamp: new Date().toISOString() };
	const from = file ?? { header, entries: [], byId: new Map(), size: 0, whole: true };
	const model = await defaultModel(pair.agentDir);
	const added = planExport(from, session, state, line, model);
	if (added.length === 0) return "same";
	// The next plan must find nothing to add, or each sync would write another branch.
	const text = [{ type: "session", version: 3, ...header }, ...from.entries, ...added]
		.map((entry) => JSON.stringify(entry))
		.join("\n");
	if (planExport(parseSession(text)!, session, state, line, model).length > 0) {
		throw new Error(`the turns for ${pair.file} don't line up: nothing written`);
	}
	if (file === undefined) {
		await createSession(pair.file, header, added);
		return "made";
	}
	await appendEntries(pair.file, file, added);
	return MOVED;
}

/** The model the CLI starts with; `undefined` when its settings name none. */
async function defaultModel(agentDir: string): Promise<CliModel | undefined> {
	try {
		const settings = JSON.parse(await readFile(join(agentDir, "settings.json"), "utf8")) as Record<string, unknown>;
		const { defaultProvider: provider, defaultModel: modelId } = settings;
		return typeof provider === "string" && typeof modelId === "string" ? { provider, modelId } : undefined;
	} catch {
		return undefined;
	}
}

// A real Pi Roam server in a home folder of its own, with this plugin and a scripted model, and a stand-in for the CLI
// that writes and reads session files with the CLI's own code.
import { mkdirSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { UNUSED_BUILT_INS } from "../../../scripts/test/unused-built-ins.ts";
import { PairStore } from "../store.ts";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

export type World = Awaited<ReturnType<typeof world>>;

/**
 * Starts a server whose sessions run on a model that answers with `script`, one after the other. It has the built-in
 * plugins that matter here, or `all` of them.
 */
export async function world(script: readonly string[], all = false) {
	const leaveOut = all ? [] : UNUSED_BUILT_INS;
	const t: TestServer = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER], leaveOut }, context);
	const owner: PagePerson = await machineOwner(t, context);
	const asServer = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => t.host.root(run, context);
	const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
		(await t.client(owner, context)).root(run, context);
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	await asOwner(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: pi, kind: SessionDefaultsKind.name, from: "" });
		const { rows } = await until(list.list, ({ rows }) => rows.length > 0, within("the defaults", ctx));
		const defaults = await ctx.get(SessionDefaultsKind.contract, {
			workspace: pi,
			thing: idOf(SessionDefaultsKind, rows[0]!)!,
		});
		await withTicks(defaults, "edit")!.setFields({ model }, ctx);
	});
	const { home } = t;
	const work = join(home, "work");
	await mkdir(work, { recursive: true });
	const sessions = join(home, ".pi", "agent", "sessions");
	await mkdir(sessions, { recursive: true });

	/** Session `session`'s main conversation, held by the owner while `run` runs. */
	const conversation = <T>(
		session: SessionId,
		run: (feed: Awaited<ReturnType<typeof open>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	) => asOwner(async (ctx) => run(await open(session, ctx), ctx));
	const open = async (session: SessionId, ctx: Ctx<PiRoamPrincipal>) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, within("the agent thing", ctx));
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		return ctx.get(AgentConversation, { session, conversation: main });
	};

	return {
		t,
		owner,
		home,
		work,
		model,
		pi,
		asServer,
		asOwner,
		close: () => t.close(context),
		/** The Roam session of CLI session `cli`, once it is there. */
		sessionOfCli: (cli: string) =>
			eventually(`a session for ${cli}`, () =>
				asServer(async (ctx) => (await (await ctx.get(PairStore, {})).byCli({ cli }, ctx))?.session),
			),
		pairOf: (session: SessionId) =>
			asServer(async (ctx) => (await ctx.get(PairStore, {})).bySession({ session }, ctx)),
		nameOf: (session: SessionId) =>
			asServer(async (ctx) => (await ctx.get(Workspace, { workspace: session })).info.value.name),
		/** What was said in a session, as `role: text`. */
		said: (session: SessionId) =>
			conversation(session, async (feed, ctx) => {
				const read = withTicks(feed, "read")!;
				const said: string[] = [];
				let minEntry = 1 as EntryRecord["id"];
				for (;;) {
					const page = await read.entries({ limit: 100, order: "ascending", minEntry }, ctx);
					const items = page.items as EntryRecord[];
					said.push(...items.flatMap(spoken));
					if (items.length < 100) break;
					minEntry = (items.at(-1)!.id + 1) as EntryRecord["id"];
				}
				return said;
			}),
		/** Sends a prompt and waits for the answer. */
		ask: (session: SessionId, text: string) =>
			conversation(session, async (feed, ctx) => {
				const send = withTicks(feed, "send")!;
				const read = withTicks(feed, "read")!;
				const answers = (view: ConversationView | null) =>
					view?.entries.filter(({ kind }) => kind === "pi.assistant").length ?? 0;
				await until(read.view, (view) => view !== null, within("the view", ctx));
				const before = answers(read.view.value as ConversationView | null);
				await send.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
				await until(
					read.view,
					(view) => answers(view as ConversationView | null) > before,
					within("the answer", ctx),
				);
			}),
		/** The CLI in the work folder, or one `below` it: a new session, or the one in `file`. */
		cli: (file?: string, below = "") => {
			const cwd = join(work, below);
			mkdirSync(cwd, { recursive: true });
			return new Cli(cwd, sessions, file);
		},
		/** Every session file there is. */
		files: async () => {
			const found: string[] = [];
			for (const folder of await readdir(sessions).catch(() => [])) {
				for (const name of await readdir(join(sessions, folder))) found.push(join(sessions, folder, name));
			}
			return found;
		},
	};
}

function spoken(entry: EntryRecord): string[] {
	const message = entry.model?.[0];
	if (message === undefined || message.role === "system") return [];
	const parts = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
	const said = entry.kind === INPUT_ENTRY ? parts.slice(1) : parts;
	const text = said.map((part) => (part.type === "text" ? part.text : `[${part.type}]`)).join(" ");
	return [`${message.role}: ${text}`];
}

const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** The CLI as far as its session goes: it holds the session in memory from the moment it is opened, as the CLI does. */
export class Cli {
	readonly manager: SessionManager;

	constructor(cwd: string, sessions: string, file?: string) {
		const folder = join(sessions, `--${cwd.replace(/^\//, "").replaceAll("/", "-")}--`);
		this.manager = file === undefined ? SessionManager.create(cwd, folder) : SessionManager.open(file, folder);
		if (file === undefined) this.manager.appendModelChange("claude-bridge", "claude-opus-5-6");
	}

	get id(): string {
		return this.manager.getSessionId();
	}

	get file(): string {
		return this.manager.getSessionFile()!;
	}

	user(text: string): string {
		return this.manager.appendMessage({ role: "user", content: text, timestamp: Date.now() });
	}

	answer(text: string): string {
		return this.#assistant([{ type: "text", text }], "stop");
	}

	call(id: string, name = "bash"): string {
		return this.#assistant([{ type: "toolCall", id, name, arguments: { command: "ls" } }], "toolUse");
	}

	result(id: string, text: string, name = "bash"): string {
		return this.manager.appendMessage({
			role: "toolResult",
			toolCallId: id,
			toolName: name,
			content: [{ type: "text", text }],
			isError: false,
			timestamp: Date.now(),
		});
	}

	#assistant(content: object[], stopReason: "stop" | "toolUse"): string {
		return this.manager.appendMessage({
			role: "assistant",
			content: content as never,
			api: "claude-bridge" as never,
			provider: "claude-bridge",
			model: "claude-opus-5-6",
			usage: USAGE,
			stopReason,
			timestamp: Date.now(),
		});
	}

	/** What the CLI's model would read now, as `role: text`. */
	reads(): string[] {
		return this.manager.buildSessionContext().messages.map((message) => {
			if (message.role === "compactionSummary") return `summary: ${message.summary}`;
			const content = "content" in message ? message.content : "";
			const parts = typeof content === "string" ? [{ type: "text", text: content }] : content;
			return `${message.role}: ${parts.map((part) => ("text" in part ? part.text : `[${part.type}]`)).join(" ")}`;
		});
	}
}

/** Waits until `read` answers something, at most 40 seconds. */
export async function eventually<T>(what: string, read: () => Promise<T | undefined | null | false>): Promise<T> {
	const end = Date.now() + 40_000;
	for (;;) {
		const value = await read();
		if (value !== undefined && value !== null && value !== false) return value;
		if (Date.now() > end) throw new Error(`waited too long for ${what}`);
		await new Promise((done) => setTimeout(done, 100));
	}
}

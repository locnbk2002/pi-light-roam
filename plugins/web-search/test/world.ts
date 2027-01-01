// A real Pi Roam server with real session workers, the web search and a kit beside it, on throwaway folders. A session
// that is not on the stand-in for OpenAI gets a scripted model of its own.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { UNUSED_BUILT_INS } from "../../../scripts/test/unused-built-ins.ts";
import { ModelListKind } from "../../models/contract.ts";
import { OpenaiKind } from "./openai/contract.ts";

const folderOf = (path: string) => fileURLToPath(new URL(path, import.meta.url)).replace(/\/$/, "");
/** The folders of the plugins. Pi Roam builds none from a repository whose node_modules hold the running Pi Roam. */
const WEB_SEARCH = folderOf("../");
const MODELS = folderOf("../../models/");
const OPENAI = folderOf("./openai");
const WRAPPER = folderOf("./wrapper");
/** A stand-in for the kit's gate; see gate/worker.ts. */
export const GATE = folderOf("./gate");

export const TOOL = "locbt__web_search__search";

/** One tool result as the agent got it. */
export type Result = { readonly tool: string; readonly isError: boolean; readonly text: string };

/** A call of the `codemode` tool with this script. */
export const script = (code: string) => callAnswer("codemode", { code });
export const searchCode = (args: object) => `return await tools.${TOOL}(${JSON.stringify(args)})`;
export const searches = (args: object) => script(searchCode(args));

/** What a script returned, as its agent got it. */
export function scriptValue({ text }: Result): unknown {
	const found = /\nOutput:\n([\s\S]*?)(?:\s*<harness>\n[\s\S]*)?$/.exec(text);
	assert.ok(found, text);
	return JSON.parse(found[1]!);
}

type Named = { readonly provider: string; readonly model: string };

export class World {
	server!: TestServer;
	owner!: PagePerson;
	/** The project the sessions are in. */
	project!: WorkspaceId;
	/** The project's folder, where the agents work. */
	folder!: string;
	readonly #folders: string[] = [];
	readonly #home = process.env.HOME;

	/**
	 * `kit`: the folder of the kit beside it, if any; `models`: whether the model lists are installed; `wrapper`: the
	 * folder name another plugin that wraps the search is installed under, which decides whether it comes before the kit.
	 */
	static async start({
		kit,
		models = true,
		wrapper,
	}: {
		readonly kit?: string;
		readonly models?: boolean;
		readonly wrapper?: string;
	} = {}): Promise<World> {
		const world = new World();
		try {
			world.folder = await world.newFolder("work");
			process.env.HOME = await world.newFolder("home");
			// Where a person installs them, so that they can be switched off. They are there before the start: installed after
			// it, every plugin would be built twice.
			const dataDir = await world.newFolder("data");
			const installed = join(dataDir, "plugins");
			await mkdir(installed);
			if (kit !== undefined) await symlink(kit, join(installed, "kit"));
			if (wrapper !== undefined) await symlink(WRAPPER, join(installed, wrapper));
			// Without its tests: Pi Roam takes no plugin that has another one, such as a stand-in, inside its folder.
			const search = join(await world.newFolder("installed"), "web-search");
			await cp(WEB_SEARCH, search, {
				recursive: true,
				filter: (path) => !path.startsWith(join(WEB_SEARCH, "test")),
			});
			await symlink(search, join(installed, "web-search"));
			world.server = await testServer(
				// Each session has a process of its own. The finished ones end soon, or a file with many needs gigabytes.
				{
					idleMs: 2_000,
					dataDir,
					plugins: [OPENAI, ...(models ? [MODELS] : []), TEST_MODEL_PROVIDER],
					// The real kit is tried beside all of Pi Roam's own plugins, as it is used.
					leaveOut: kit === undefined || kit === GATE ? UNUSED_BUILT_INS : [],
				},
				context,
			);
			world.owner = await machineOwner(world.server, context);
			world.project = await world.newProject("Work");
			await world.asOwner(async (ctx) => {
				const { problems } = await ctx.get(ControlPlugins, {});
				assert.deepEqual((await until(problems, (now) => now !== null, ctx)).rows, []);
			});
			return world;
		} catch (error) {
			await world.close();
			throw error;
		}
	}

	/** A folder removed with this world. */
	async newFolder(name: string): Promise<string> {
		const folder = await realpath(await mkdtemp(join(tmpdir(), `web-search-${name}-`)));
		this.#folders.push(folder);
		return folder;
	}

	get by() {
		return { kind: "person", person: this.owner.person } as const;
	}

	/** Runs `fn` as trusted server code. */
	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context);
	}

	/** Runs `fn` as the machine's owner. */
	async asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return (await this.server.client(this.owner, context)).root(fn, context);
	}

	/** Switches a plugin on or off, as the Plugins page does. */
	async turn(plugin: string, on: boolean): Promise<void> {
		await this.asOwner(async (ctx) => (await ctx.get(ControlPlugins, {})).switch!({ plugins: [plugin], on }, ctx));
	}

	newProject(name: string): Promise<WorkspaceId> {
		return this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = { folder: ids.folder(this.folder) };
			const made = { workspace: await things.pi({}, ctx), name, input, by: this.by };
			return (await makeWorkspace(things, Project, made, ctx)).workspace;
		});
	}

	/** A provider of the stand-in at `address`, in the project; its id. */
	openai(
		address: string,
		name: string,
		more: { readonly other?: boolean; readonly configured?: boolean; readonly expired?: boolean } = {},
	): Promise<string> {
		const made = { workspace: this.project, name, input: { address, ...more }, by: this.by };
		return this.asServer(async (ctx) => (await makeThing(await ctx.get(Things, {}), OpenaiKind, made, ctx)).thing);
	}

	/** A model list at `workspace`. */
	async modelList(workspace: WorkspaceId, input: { models: Named[]; roles: Record<string, Named> }): Promise<void> {
		const made = { workspace, name: "Models", input, by: this.by };
		await this.asServer(async (ctx) => makeThing(await ctx.get(Things, {}), ModelListKind, made, ctx));
	}

	/** A model that answers with `answers` in turn, the last one repeating. */
	async model(answers: readonly string[]) {
		const provider = await testModelProvider(
			this.server,
			{ workspace: this.project, by: this.owner, script: [...answers], name: `Script ${uuidv7()}` },
			context,
		);
		return { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	}

	/** A new session on a model of its own that answers with `answers`. */
	async session(answers: readonly string[]): Promise<SessionId> {
		return this.sessionOn(await this.model(answers));
	}

	/** A new session on `model`. */
	sessionOn(model: ModelChoice): Promise<SessionId> {
		return this.asServer(async (ctx) => {
			const made = { workspace: this.project, name: "Session", input: { model }, by: this.by };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
		});
	}

	/** Sends the session's agent a message. */
	async send(session: SessionId): Promise<void> {
		await this.asOwner(async (ctx) => {
			const send = withTicks(await this.main(session, ctx), "send")!;
			await send.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});
	}

	/** Runs `answers` in a new session until the agent says "Done.": every tool result it got, in order. */
	async run(answers: readonly string[]): Promise<readonly Result[]> {
		const session = await this.session([...answers, "Done."]);
		await this.send(session);
		return this.finished(session);
	}

	/** Every tool result the session's agent got so far, in order; `subagent`: of that one. */
	results(session: SessionId, subagent?: ConversationKey): Promise<readonly Result[]> {
		return this.asOwner(async (ctx) => {
			const agent =
				subagent === undefined
					? await this.main(session, ctx)
					: await ctx.get(AgentConversation, { session, conversation: subagent });
			const read = withTicks(agent, "read")!;
			return resultsOf(await until(read.view, (now) => now !== null, ctx));
		});
	}

	/** Every tool result the session's agent ever got, in order: `results` has only those among its newest entries. */
	history(session: SessionId): Promise<readonly Result[]> {
		return this.asOwner(async (ctx) => {
			const read = withTicks(await this.main(session, ctx), "read")!;
			const entries: EntryRecord[] = [];
			for (let minEntry = 1 as EntryRecord["id"]; ; minEntry = (entries.at(-1)!.id + 1) as EntryRecord["id"]) {
				const page = (await read.entries({ limit: 100, order: "ascending", minEntry }, ctx)).items as EntryRecord[];
				entries.push(...page);
				if (page.length < 100) return resultsOf({ entries });
			}
		});
	}

	/** Waits until the session's agent said "Done.": every tool result it got, in order. */
	finished(session: SessionId): Promise<readonly Result[]> {
		return this.asOwner(async (ctx) => {
			const read = withTicks(await this.main(session, ctx), "read")!;
			const bound = withAbortSignal(AbortSignal.timeout(60_000), ctx);
			return resultsOf(
				await until(read.view, (now) => entriesOf(now).some((entry) => said(entry) === "Done."), bound),
			);
		});
	}

	/** A person's Stop. */
	async stop(session: SessionId): Promise<void> {
		await this.asOwner(async (ctx) => withTicks(await this.main(session, ctx), "stop")!.abort(ctx));
	}

	/** Moves the session's main conversation to `model`. */
	async setModel(session: SessionId, model: ModelChoice): Promise<void> {
		await this.asOwner(async (ctx) => {
			const agent = await this.#agent(session, ctx);
			const conversation = (await until(agent.main!, (key) => key !== null, ctx))!;
			await agent.setModel!({ conversation, model }, ctx);
		});
	}

	/** The session's agents, as a thing. */
	async #agent(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
		return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	}

	/** The session's main conversation. */
	async main(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const agent = await this.#agent(session, ctx);
		const main = (await until(agent.main!, (key) => key !== null, ctx))!;
		return ctx.get(AgentConversation, { session, conversation: main });
	}

	async close(): Promise<void> {
		try {
			await this.server?.close(context);
		} finally {
			process.env.HOME = this.#home;
			await Promise.all(this.#folders.map((folder) => rm(folder, { recursive: true, force: true })));
		}
	}
}

/** Waits until `check` holds, for what nothing announces. */
export async function eventually(what: string, check: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;
	while (!(await check())) {
		if (Date.now() > end) throw new Error(`never happened: ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

// The view's entries are typed by many plugins; the tests read only these two kinds.
type Block = { readonly type: string; readonly text?: string };
type Message = {
	readonly role: string;
	readonly content: string | readonly Block[];
	readonly toolName?: string;
	readonly isError?: boolean;
};
type Entry = { readonly kind: string; readonly model?: readonly Message[] };

const entriesOf = (view: unknown): readonly Entry[] => (view as { entries?: readonly Entry[] } | null)?.entries ?? [];

const textOf = (content: Message["content"]): string =>
	typeof content === "string" ? content : content.map((block) => block.text ?? "").join("");

function said(entry: Entry): string | undefined {
	const message = entry.model?.[0];
	return message?.role === "assistant" ? textOf(message.content) : undefined;
}

function resultsOf(view: unknown): readonly Result[] {
	return entriesOf(view).flatMap((entry) => {
		const message = entry.model?.[0];
		if (entry.kind !== "pi.tool-result" || message === undefined) return [];
		return [{ tool: message.toolName ?? "", isError: message.isError === true, text: textOf(message.content) }];
	});
}

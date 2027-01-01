// A real Pi Roam server with real session workers on throwaway folders, its providers from `models.json` served by the
// stand-in. No sign-in, and no network but the stand-in.
import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withAbortSignal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import type { ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionSpend, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner as machineOwner, type PagePerson, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { UNUSED_BUILT_INS } from "../../../scripts/test/unused-built-ins.ts";
import { ModelListKind, type ModelListValue } from "../../models/contract.ts";
import { ProviderKind } from "./provider-kind/contract.ts";
import { type StandIn, standIn } from "./stand-in.ts";

/** This plugin's own folder. */
export const JUDGE = fileURLToPath(new URL("../", import.meta.url));

/** The plugin with the model lists. */
export const MODELS = fileURLToPath(new URL("../../models/", import.meta.url));

/** Copied before use: Pi Roam takes no plugin from inside another one. */
const PROVIDER = fileURLToPath(new URL("./provider-kind/", import.meta.url));

/** The pi-light kit's checkout, when there is one beside this repository or in `PI_LIGHT_KIT`. */
export const KIT = process.env.PI_LIGHT_KIT ?? fileURLToPath(new URL("../../../../pi-light-kit", import.meta.url));
export const hasKit = await stat(join(KIT, "plugin.json")).then(() => true, () => false);

/** Models of the agents' provider: the main agent's and the subagents'. */
export const MAIN = "main-test";
export const CHILD = "child-test";
/** One with no level between low and max. */
export const STEEP = "steep-test";
const STEEP_LEVELS = { minimal: null, low: "low", medium: null, high: null, max: "max" };

export type WorldOptions = {
	/** The plugins under test; a function puts them into the empty folder it gets. */
	readonly plugins?: readonly string[] | ((folder: string) => Promise<readonly string[]>);
	/** The models of the judges' provider; none: there is no such provider. */
	readonly judges?: readonly string[];
	/** Whether all of Pi Roam's own plugins are there, not only those that matter here. */
	readonly allBuiltIns?: boolean;
	/** A plugin that can be switched off, as an owner's own one can; those under test can not. */
	readonly switchable?: string;
	/** Further providers from `models.json`, with their models. */
	readonly providers?: Readonly<Record<string, readonly string[]>>;
};

export class World {
	models!: StandIn;
	server!: TestServer;
	owner!: PagePerson;
	/** The project the sessions are in. */
	project!: WorkspaceId;
	#dataDir!: string;
	#folders: string[] = [];
	#home = process.env.HOME;

	static async start({ plugins = [JUDGE], judges = ["claude-haiku-5-5"], providers = {}, switchable, allBuiltIns = false }: WorldOptions = {}): Promise<World> {
		const world = new World();
		try {
			world.models = await standIn();
			world.#dataDir = await world.newFolder("data");
			process.env.HOME = await world.newFolder("home");
			const named = { agents: [MAIN, CHILD], ...providers };
			await world.write("models.json", {
				providers: Object.fromEntries(Object.entries(named).map(([name, models]) => [name, world.#provider(models)])),
			});
			const folder = await world.newFolder("plugins");
			const provider = join(folder, "provider-kind");
			await copyPlugin(PROVIDER, provider);
			const ours = typeof plugins === "function" ? await plugins(folder) : plugins;
			const leaveOut = allBuiltIns ? [] : UNUSED_BUILT_INS;
			world.server = await testServer({ plugins: [...ours, provider], leaveOut, dataDir: world.#dataDir, idleMs: 60_000 }, context);
			if (switchable !== undefined) {
				await symlink(switchable, join(world.server.userRoot, basename(switchable)));
				await world.server.apply(context);
			}
			world.owner = await machineOwner(world.server, context);
			const work = ids.folder(await world.newFolder("work"));
			world.project = await world.asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				const made = { workspace: await things.pi({}, ctx), name: "Work", input: { folder: work }, by: world.by };
				return (await makeWorkspace(things, Project, made, ctx)).workspace;
			});
			if (judges.length > 0) await world.account("Judges", judges);
			return world;
		} catch (error) {
			await world.close();
			throw error;
		}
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

	/** Switches the judge on or off, as the owner does in Settings. */
	switchJudge(on: boolean): Promise<unknown> {
		return this.asOwner(async (ctx) =>
			(await ctx.get(ControlPlugins, {})).switch!({ plugins: ["locbt.effort-judge"], on }, ctx),
		);
	}

	/** Stops Pi Roam and starts it again on the same data: the sessions' work goes on where it can. */
	async restart(): Promise<void> {
		this.server = await this.server.restart(context);
	}

	/** Stops what the session's agent does, as a person's Stop. */
	stop(session: SessionId): Promise<unknown> {
		return this.asServer(async (ctx) => (await ctx.get(SessionControl, { session })).stop({}, ctx));
	}

	/** What the session spent in dollars, once that is more than nothing. Only the judges' models cost something. */
	spent(session: SessionId): Promise<number> {
		return this.asOwner(async (ctx) => {
			const { spend } = await ctx.get(SessionSpend, { session });
			assert.ok(spend);
			const total = () => (spend.value?.conversations ?? []).reduce((sum, { costs }) => sum + costs.total, 0);
			await until(spend, () => total() > 0, withAbortSignal(AbortSignal.timeout(15_000), ctx));
			return total();
		});
	}

	/** Gives the project an account called `name` with a plain sign-in and these models of the judges'. */
	account(name: string, models: readonly string[]): Promise<ProviderId> {
		const input = { address: this.models.url, models: [...models] };
		return this.asServer(async (ctx) => {
			const made = { workspace: this.project, name, input, by: this.by };
			return (await makeThing(await ctx.get(Things, {}), ProviderKind, made, ctx)).thing as string as ProviderId;
		});
	}

	/** Adds an account that is slow to say what it offers, and waits until the session's list of models is incomplete for it. */
	async slowAccount(session: SessionId): Promise<void> {
		await this.account("Slow", ["late"]);
		await this.asServer(async (ctx) => {
			const models = await ctx.get(SessionModels, { workspace: session as string as WorkspaceId, agents: "own" });
			await until(models.complete, (complete) => !complete, withAbortSignal(AbortSignal.timeout(5000), ctx));
		});
	}

	/** Writes a file of the Pi's own config folder, which it follows. */
	write(file: string, value: object): Promise<void> {
		return writeFile(join(this.#dataDir, file), JSON.stringify(value), { mode: 0o600 });
	}

	/** Makes a model list in the project. */
	list(input: ModelListValue): Promise<unknown> {
		return this.asServer(async (ctx) =>
			makeThing(await ctx.get(Things, {}), ModelListKind, { workspace: this.project, name: "Models", input, by: this.by }, ctx),
		);
	}

	/** A folder removed with this world. */
	async newFolder(name: string): Promise<string> {
		const folder = await realpath(await mkdtemp(join(tmpdir(), `effort-judge-${name}-`)));
		this.#folders.push(folder);
		return folder;
	}

	#provider(models: readonly string[]) {
		const served = models.map((id) => ({ id, reasoning: true, thinkingLevelMap: id === STEEP ? STEEP_LEVELS : { xhigh: "xhigh" } }));
		return { baseUrl: this.models.url, api: "openai-completions", apiKey: "none", models: served };
	}

	/** The choice of model `model` of the provider kept from `models.json` as `name`. */
	choice(model: string, thinking: ThinkingLevel = "medium", name = "agents"): Promise<ModelChoice> {
		return this.asServer(async (ctx) => {
			const pi = await (await ctx.get(Things, {})).pi({}, ctx);
			const list = await ctx.get(ThingsList, { workspace: pi, kind: ids.kind("pi.providers.compatible"), from: "" });
			const { rows } = await until(list.list, ({ rows }) => rows.some((row) => row.name === name), ctx);
			const provider = rows.find((row) => row.name === name)!.thing as string as ProviderId;
			return { provider, model: ids.model(model), thinking };
		});
	}

	/** A new session on the main agent's model. */
	async session(thinking: ThinkingLevel = "medium"): Promise<SessionId> {
		const model = await this.choice(MAIN, thinking);
		return this.asServer(async (ctx) => {
			const made = { workspace: this.project, name: "Session", input: { model }, by: this.by };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
		});
	}

	/** Lets the session's agent run `code`; what its model reads afterwards. */
	async run(session: SessionId, code: string): Promise<string> {
		const mark = uuidv7();
		this.models.script(mark, code);
		await this.asServer(async (ctx) =>
			(await ctx.get(SessionControl, { session })).send(
				{ text: `Go on: ${mark}`, author: { kind: "plugin", plugin: "acme.test" as never, name: "Test" }, requestId: uuidv7(), whenBusy: "followUp" },
				ctx,
			),
		);
		const { text } = await this.models.seen(MAIN, (sent) => /Script (?:completed|failed)|<harness>/.test(sent.text.split(`Go on: ${mark}`)[1] ?? ""));
		return text.split(`Go on: ${mark}`)[1]!;
	}

	/** Starts subagent `name` with `args` in the session; what the main agent read, and the subagent's first request. */
	async spawn(session: SessionId, name: string, args: object) {
		const task = `Work as ${name}.`;
		const read = await this.run(session, spawnCode({ name, task, ...args }));
		return { read, first: await this.models.seen(CHILD, ({ text }) => text.includes(`Work as ${name}.`)) };
	}

	/** Starts subagent `name` on a model of the judges' accounts; what the main agent read. */
	async spawnOn(session: SessionId, name: string, model: { provider: string; model: string; thinking: ThinkingLevel }) {
		return { read: await this.run(session, spawnCode({ name, task: `Work as ${name}.`, model })) };
	}

	async close(): Promise<void> {
		try {
			await this.server?.close(context);
			await this.models?.stop();
		} finally {
			if (this.#home !== undefined) process.env.HOME = this.#home;
			await Promise.all(this.#folders.map((folder) => rm(folder, { recursive: true, force: true })));
		}
	}
}

export const spawnCode = (args: object) => `return await tools.pi__subagents__tools__spawn(${JSON.stringify(args)});`;

/** Top folders of a checkout that are no part of an installed kit. */
const LEFT_OUT = new Set(["node_modules", ".git", "plans", ".logs"]);

/** Copies a plugin to `to`, whose last part names it for Pi Roam and decides the order of its hooks. */
export const copyPlugin = (from: string, to: string): Promise<void> =>
	cp(from, to, { recursive: true, filter: (path) => !LEFT_OUT.has(relative(from, path).split("/")[0]!) });

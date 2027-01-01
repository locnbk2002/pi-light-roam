// The model list as agents get it: a real server and real session workers with the plugin beside Pi Roam's built-in
// ones that matter here, two providers from `models.json` served by a local stand-in, and Pi's list from `pi.json`. No
// sign-in, and no network but the stand-in.
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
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
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	Place,
	TEST_PLACES,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { UNUSED_BUILT_INS } from "../../../scripts/test/unused-built-ins.ts";
import { MAX_ROLES, type ModelEntry, type ModelListId, ModelListKind, type ModelListValue } from "../contract.ts";
import { type StandIn, standIn } from "./stand-in.ts";

// The plugin's own folder: Pi Roam builds no plugin from a repository whose node_modules hold the running Pi Roam.
const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

const CLAUDE: ModelEntry = { provider: "studio", model: "claude-test", thinking: "high" };
const GPT: ModelEntry = { provider: "workshop", model: "gpt-test", thinking: "low" };

let models: StandIn;
let server: TestServer;
let owner: PagePerson;
/** Writes a file of the Pi's own config folder, which it follows. */
let write: (file: string, value: object) => Promise<void>;
/** A person's place below Pi. */
let home: WorkspaceId;

beforeEach(async () => {
	models = await standIn();
	const dataDir = await mkdtemp(join(tmpdir(), "model-list-"));
	write = (file, value) =>
		writeFile(join(dataDir, file), JSON.stringify(value), { mode: 0o600 });
	await write("models.json", {
		providers: { studio: provider("claude-test", "claude-other"), workshop: provider("gpt-test") },
	});
	await write("pi.json", {
		kinds: { [ModelListKind.name]: { value: { models: [CLAUDE, GPT], roles: { counsel: GPT } } } },
	});
	server = await testServer({ plugins: [PLUGIN, TEST_PLACES], leaveOut: UNUSED_BUILT_INS, dataDir }, context);
	owner = await machineOwner(server, context);
	home = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		return (await makeWorkspace(things, Place, { workspace: pi, name: "Home", input: {}, by }, ctx)).workspace;
	});
});
afterEach(async () => {
	try {
		await server?.close(context);
	} finally {
		await models?.stop();
	}
});

/** A provider of the stand-in, as `models.json` takes it. */
function provider(...names: string[]) {
	const served = names.map((id) => ({ id, reasoning: true }));
	return { baseUrl: models.url, api: "openai-completions", apiKey: "none", models: served };
}

/** Runs `fn` as trusted server code. */
function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return server.host.root(fn, context);
}

/** The choice of model `model` of the provider kept from `models.json` as `name`. */
function choice(name: string, model: string): Promise<ModelChoice> {
	return asServer(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const list = await ctx.get(ThingsList, { workspace: pi, kind: ids.kind("pi.providers.compatible"), from: "" });
		const { rows } = await until(list.list, ({ rows }) => rows.some((row) => row.name === name), ctx);
		const provider = rows.find((row) => row.name === name)!.thing as string as ProviderId;
		return { provider, model: ids.model(model), thinking: "medium" };
	});
}

/** Makes a session in Home on `model`. */
function startSession(model: ModelChoice): Promise<SessionId> {
	return asServer(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const made = { workspace: home, name: "Work", input: { model }, by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
	});
}

/** Sends the session's agent a message and takes the request it makes. */
async function ask(session: SessionId) {
	await asServer(async (ctx) =>
		(await ctx.get(SessionControl, { session })).send(
			{
				text: "Go on.",
				author: { kind: "plugin", plugin: "acme.test" as never, name: "Test" },
				requestId: uuidv7(),
				whenBusy: "followUp",
			},
			ctx,
		),
	);
	return models.next();
}

/** Makes a model list in Home; its id. */
function makeList(input: ModelListValue) {
	return asServer(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		return (
			await makeThing(await ctx.get(Things, {}), ModelListKind, { workspace: home, name: "Mine", input, by }, ctx)
		).thing;
	});
}

/** Holds the list `list` in Home as server code and changes its models. */
function setModels(list: ModelListId, from: ModelEntry[], to: ModelEntry[]) {
	return asServer(async (ctx) =>
		(await ctx.get(ModelListKind.contract, { workspace: home, thing: list })).setModels!({ from, to }, ctx),
	);
}

/** Moves the session's main conversation to `model`. */
function switchModel(session: SessionId, model: ModelChoice) {
	return asServer(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, ctx);
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
		const conversation = (await until(agent.main!, (main) => main !== null, ctx))!;
		await agent.setModel!({ conversation, model }, ctx);
	});
}

/** The model a line of the text names, by how the line starts. */
const modelIn = (list: string | undefined, line: string) =>
	new RegExp(`- ${line}: \\{.*?"model":"([^"]+)"`).exec(list ?? "")?.[1];

it("gives Pi's list from pi.json, the same text until the session's model changes, then its reviewer", async () => {
	const claude = await choice("studio", "claude-test");
	const gpt = await choice("workshop", "gpt-test");
	const session = await startSession(claude);
	const { list } = await ask(session);
	assert.ok(list !== undefined);
	assert.ok(list.includes(`- Preferred: ${JSON.stringify({ ...claude, thinking: "high" })}\n`), list);
	assert.ok(list.includes(`- Reviewer of your work: ${JSON.stringify({ ...gpt, thinking: "low" })} `), list);
	assert.equal((await ask(session)).list, list);

	await switchModel(session, gpt);
	const switched = await ask(session);
	assert.equal(switched.model, "gpt-test");
	assert.equal(modelIn(switched.list, "Preferred"), "claude-test");
	assert.equal(modelIn(switched.list, "Reviewer of your work"), "claude-test");
	assert.match(switched.list!, /- Role `counsel`: .*no independent review/);
});

it("follows the nearest list and its changes, and makes nothing up when that one is empty", async () => {
	const mine = await makeList({ models: [{ provider: "gone", model: "gone-1" }, GPT], roles: {} });
	const session = await startSession(await choice("studio", "claude-test"));
	const { list } = await ask(session);
	assert.equal(modelIn(list, "Preferred"), "gpt-test");
	assert.doesNotMatch(list!, /gone|claude-test/);

	const other = { ...CLAUDE, model: "claude-other" };
	await setModels(mine, [{ provider: "gone", model: "gone-1" }, GPT], [other]);
	const changed = (await ask(session)).list;
	assert.equal(modelIn(changed, "Preferred"), "claude-other");
	assert.match(changed!, /Reviewer of your work: none known to be/);

	await setModels(mine, [other], []);
	const { list: none } = await ask(session);
	assert.match(none!, /^No model list is set/);
	assert.doesNotMatch(none!, /claude-|gpt-/);
});

it("takes changed models from the file, and leaves out more roles than a list takes", async () => {
	await asServer(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const things = await ctx.get(ThingsList, { workspace: pi, kind: ModelListKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, ctx);
		const list = await ctx.get(ModelListKind.contract, { workspace: pi, thing: idOf(ModelListKind, rows[0]!)! });
		await until(list.roles!, (roles) => Object.keys(roles).length === 1, ctx);
		const roles = Object.fromEntries(Array.from({ length: MAX_ROLES + 1 }, (_, at) => [`role-${at}`, CLAUDE]));
		await write("pi.json", { kinds: { [ModelListKind.name]: { value: { models: [GPT], roles } } } });
		await until(list.models!, (models) => models.length === 1, ctx);
		assert.deepEqual(list.roles!.value, { counsel: GPT });
	});
});

it("drops a provider's models from the text once it is gone", async () => {
	const session = await startSession(await choice("studio", "claude-test"));
	assert.equal(modelIn((await ask(session)).list, "Fallback 1"), "gpt-test");
	await write("models.json", { providers: { studio: provider("claude-test") } });
	await asServer(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const kept = await ctx.get(ThingsList, { workspace: pi, kind: ids.kind("pi.providers.compatible"), from: "" });
		await until(kept.list, ({ rows }) => rows.every((row) => row.name !== "workshop"), ctx);
	});
	const { list } = await ask(session);
	assert.doesNotMatch(list!, /gpt-test/);
	assert.equal(modelIn(list, "Preferred"), "claude-test");
});

it("starts a subagent with the reviewer's value as it is, and leaves the text out of a subagent's prompt", async () => {
	const session = await startSession(await choice("studio", "claude-test"));
	const { list } = await ask(session);
	const model = /- Reviewer of your work: (\{.*?\}) /.exec(list!)![1];
	models.answer("claude-test", {
		script: `return await tools.pi__subagents__tools__spawn({ name: "review", task: "Review it.", model: ${model}, tools: ["read"] });`,
	});
	await ask(session);
	const requests = [await models.next(), await models.next()];
	const subagent = requests.find((request) => request.model === "gpt-test");
	assert.ok(subagent, JSON.stringify(requests));
	assert.equal(subagent.list, undefined);
});

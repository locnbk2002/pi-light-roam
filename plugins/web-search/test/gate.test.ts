// When the web search is there: only beside a gate that checks and locks it. No other plugin stands in for that gate, and
// for an agent without it nothing is sent.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type Extension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { isLocked } from "../gate.ts";
import { NAMESPACE } from "../plugin.ts";
import { webSearchExtension } from "../tool.ts";
import { type StandIn, standIn } from "./stand-in.ts";
import { eventually, GATE, script, scriptValue, searches, TOOL, World } from "./world.ts";

/** The search a kit up to 0.15.0 has itself. */
const OWN = "locbt__kit__web_search";
/** How often an agent looks at its tools while the kit is updated. */
const STEPS = 30;

let openai: StandIn;
before(async () => {
	openai = await standIn();
});
after(() => openai?.stop());

const lock = { kind: "tool" as const, tool: TOOL, wrap: <T>(tool: T) => tool };
const gate = {
	name: "locbt.kit.gate",
	hooks: [hook(ToolTask, { beforeTool: async () => undefined })],
	wraps: [lock],
} as unknown as Extension;

test("only the kit's gate counts, and only one that checks and locks this tool", () => {
	const helper = { name: "acme.helper", hooks: gate.hooks, wraps: gate.wraps } as Extension;
	assert.equal(isLocked([helper, gate]), true);
	assert.equal(isLocked([]), false);
	assert.equal(isLocked([helper]), false);
	for (const other of [
		{ ...gate, hooks: [] },
		{ ...gate, wraps: [] },
		{ ...gate, wraps: [{ ...lock, tool: "bash" }] },
		{ name: gate.name },
	] as unknown as Extension[])
		assert.equal(isLocked([other]), false);
});

test("without the question the gate let through nothing is sent and no model is looked for", async () => {
	const access = { offer: () => assert.fail("asked for models"), reach: () => assert.fail("asked for a model") };
	const [tool] = webSearchExtension({ name: "test", access }).tools!;
	const execute = tool!.execute as unknown as (...all: unknown[]) => Promise<unknown>;
	for (const api of [{}, { locbtCheckedQuestion: () => undefined }, { locbtCheckedQuestion: () => "another" }]) {
		const result = JSON.stringify(await execute({ question: "q" }, api, BACKGROUND_CONTEXT));
		assert.match(result, /did not let exactly this question through, so nothing was sent.*"isError":true/);
	}
});

/** Lists the search tools a session is offered. */
const LIST = script("return ALL_TOOLS.map(({ name }) => name).filter((name) => /^locbt.*search$/.test(name))");

/** Whether code mode names this plugin's namespace, also without a tool. */
const LISTED = script(
	`return (await api(${JSON.stringify(NAMESPACE)})).includes("no namespace or tool named") === false`,
);

/** The names of the search tools a new session is offered, and whether this plugin's answers there. */
async function look(world: World) {
	const [names, listed, found] = await world.run([LIST, LISTED, searches({ question: "What is new?" })]);
	return { names: scriptValue(names!), listed: scriptValue(listed!), found: !found!.isError };
}

test("the tool comes and goes with the gate and with its own switch", async () => {
	const world = await World.start({ kit: GATE });
	try {
		await world.modelList(world.project, { models: [{ provider: "OpenAI", model: "gpt-two" }], roles: {} });
		await world.openai(openai.address, "OpenAI");
		const there = { names: [TOOL], listed: true, found: true };
		const gone = { names: [], listed: false, found: false };
		assert.deepEqual(await look(world), there);
		for (const plugin of ["locbt.kit", "locbt.web-search"]) {
			await world.turn(plugin, false);
			assert.deepEqual(await look(world), gone, plugin);
			await world.turn(plugin, true);
			assert.deepEqual(await look(world), there, plugin);
		}
		assert.deepEqual(world.server.errors, []);
	} finally {
		await world.close();
	}
	assert.equal(openai.searches.length, 3);
});

test("without a kit there is no such tool, and nothing is wrong", async () => {
	const earlier = openai.searches.length;
	const world = await World.start();
	try {
		await world.openai(openai.address, "OpenAI");
		assert.deepEqual(await look(world), { names: [], listed: false, found: false });
		assert.deepEqual(world.server.errors, []);
	} finally {
		await world.close();
	}
	assert.equal(openai.searches.length, earlier);
});

/** A copy of the stand-in for the kit that starts as an older one; `set` changes whether it has a search of its own. */
async function kitToUpdate() {
	const folder = await mkdtemp(join(tmpdir(), "web-search-kit-"));
	const kit = join(folder, "kit");
	await cp(GATE, kit, { recursive: true });
	const version = join(kit, "own-search.ts");
	const without = await readFile(version, "utf8");
	const withOwn = without.replace("false", "true");
	assert.notEqual(withOwn, without);
	const set = (own: boolean) => writeFile(version, own ? withOwn : without);
	await set(true);
	return { kit, set, remove: () => rm(folder, { recursive: true, force: true }) };
}

test("an agent at work has exactly one search before, during and after an update of the kit, and when it is taken back", async () => {
	const { kit, set, remove } = await kitToUpdate();
	const world = await World.start({ kit });
	try {
		for (const [own, from, to] of [
			[false, OWN, TOOL],
			[true, TOOL, OWN],
		] as const) {
			const session = await world.session([...Array<string>(STEPS).fill(LIST), "Done."]);
			await world.send(session);
			await eventually("the agent is at work", async () => (await world.results(session)).length > 2);
			// Read now: a conversation opened later shows only its newest entries.
			const before = (await world.results(session)).map((result) => scriptValue(result));
			await set(own);
			await world.server.apply(BACKGROUND_CONTEXT);
			const seen = (await world.finished(session)).map((result) => scriptValue(result) as string[]);
			for (const [step, names] of seen.entries()) assert.equal(names.length, 1, `step ${step}: ${names}`);
			assert.deepEqual(before, before.map(() => [from]));
			assert.deepEqual(seen.at(-1), [to]);
		}
		assert.deepEqual(world.server.errors, []);
	} finally {
		await world.close();
		await remove();
	}
});

test("a subagent at work with the old kit's search has none after the update, goes on, and searches once it is given the new one", async () => {
	const { kit, set, remove } = await kitToUpdate();
	const world = await World.start({ kit });
	try {
		const [old, now] = ["locbt__kit", NAMESPACE].map((namespace) => ["read", namespace]);
		const model = await world.model([...Array<string>(STEPS).fill(LIST), "Done.", LIST, "Done."]);
		const spawn = { name: "finds", task: "Go.", model, tools: old };
		const session = await world.session([
			script(
				`await tools.pi__subagents__tools__spawn(${JSON.stringify(spawn)}); return await tools.pi__subagents__tools__list({})`,
			),
			"Started.",
			// Its first report.
			script(
				`await tools.pi__subagents__tools__update(${JSON.stringify({ name: "finds", tools: now })}); return await tools.pi__subagents__tools__send({ to: "finds", message: "Go." })`,
			),
			"Waiting.",
			"Done.",
		]);
		await world.send(session);
		await eventually("the subagent started", async () => (await world.results(session)).length > 0);
		const { agents } = scriptValue((await world.results(session))[0]!) as {
			agents: readonly { conversation: ConversationKey }[];
		};
		const subagent = agents[0]!.conversation;
		const looks = async () => (await world.results(session, subagent)).map((result) => String(scriptValue(result)));
		await eventually("it is at work", async () => (await looks()).length > 2);
		assert.equal((await looks())[0], OWN);
		await set(false);
		await world.server.apply(BACKGROUND_CONTEXT);
		await world.finished(session);
		// The last looks are those after the update, and the one after it was given the new search.
		assert.deepEqual((await looks()).slice(-3), ["", "", TOOL]);
		assert.deepEqual(world.server.errors, []);
	} finally {
		await world.close();
		await remove();
	}
});

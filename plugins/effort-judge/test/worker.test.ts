// The judge in sessions of a real Pi Roam server: which level a subagent's first request really asks for, and what the
// agent and the person read about it.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { CHILD, copyPlugin, JUDGE, MAIN, MODELS, spawnCode, STEEP, World, type WorldOptions } from "./world.ts";

const HOLD = fileURLToPath(new URL("./hold-start/", import.meta.url));

let world: World;
const start = async (options?: WorldOptions) => {
	world = await World.start(options);
	return world.session();
};
afterEach(() => world?.close());

const STARTED = /interrupted by a restart, but its subagent was started and is there\. Do not start it again/;
const NOT_STARTED = /was not started, because a restart interrupted the call\. Make the call again/;
const started = () => world.models.agents.filter(({ model }) => model === CHILD);
const said = (read: string) => /Thinking levels of the subagents started: ([^\n]*)/.exec(read)?.[1];

it("sets the level the small model chose, and says so", async () => {
	const session = await start();
	world.models.judge(() => '{"level":"high"}');
	const task = "solutionSpace: open cause\nFind out why it fails. Work as one.";
	const { read, first } = await world.spawn(session, "one", { task, model: await world.choice(CHILD) });
	assert.equal(first.level, "high");
	assert.equal(said(read), "one: high, chosen by claude-haiku-5-5.");
	const [sent, ...more] = world.models.judged;
	assert.equal(more.length, 0);
	assert.match(sent!.text, /<task>\nopen cause\n<\/task>$/);
	assert.equal(sent!.level, undefined);
	assert.match(first.text, /Find out why it fails/);
});

it("judges a subagent without a model of its own too, on the agent's model", async () => {
	const session = await start();
	await world.run(session, spawnCode({ name: "one", task: "Work as one." }));
	const first = await world.models.seen(MAIN, ({ text }) => text.includes("Work as one.") && !text.includes("Go on: "));
	assert.equal(first.level, "low");
});

it("leaves a fork without a model of its own as it is", async () => {
	const session = await start();
	const read = await world.run(session, spawnCode({ name: "one", task: "Work as one.", context: "fork" }));
	assert.equal(said(read), undefined);
	assert.equal(world.models.judged.length, 0);
});

it("keeps a level a person set in the model list, also a medium, and judges an automatic one", async () => {
	const session = await start({ plugins: [JUDGE, MODELS] });
	const { provider, model } = await world.choice(CHILD);
	await world.list({ models: [{ provider, model, thinking: "medium" }], roles: {} });
	const set = await world.spawn(session, "one", { model: { provider, model, thinking: "high" } });
	assert.equal(set.first.level, "medium");
	assert.equal(said(set.read), "one: medium, set in the model list.");
	assert.equal(world.models.judged.length, 0);
});

it("judges a model whose level is automatic in the list", async () => {
	const session = await start({ plugins: [JUDGE, MODELS] });
	const { provider, model } = await world.choice(CHILD);
	await world.list({ models: [{ provider, model }], roles: { counsel: { provider, model, thinking: "medium" } } });
	const asked = { model: { provider, model, thinking: "medium" } };
	const judged = await world.spawn(session, "one", { ...asked, task: "role: debugger\nWork as one." });
	assert.equal(judged.first.level, "low");
	const role = await world.spawn(session, "two", { ...asked, task: "role: counsel\nWork as two." });
	assert.equal(role.first.level, "medium");
	assert.equal(said(role.read), "two: medium, set in the model list.");
	// It may be for `counsel`, so the level a person set for that stays.
	const unnamed = await world.spawn(session, "three", asked);
	assert.equal(unnamed.first.level, "medium");
	assert.equal(
		said(unnamed.read),
		"three: medium, kept because the model list sets it for counsel and the call names no role.",
	);
	assert.equal(world.models.judged.length, 1);
});

it("uses a level asked for in the call where the list sets none", async () => {
	const session = await start({ plugins: [JUDGE, MODELS] });
	const { provider, model } = await world.choice(CHILD);
	await world.list({ models: [{ provider, model, thinking: "medium" }], roles: { tester: { provider, model } } });
	const asked = { model: { provider, model, thinking: "low" } };
	const set = await world.spawn(session, "one", { ...asked, task: "requestedLevel: xhigh\nWork as one." });
	assert.equal(set.first.level, "medium");
	assert.equal(said(set.read), "one: medium, set in the model list.");
	const open = await world.spawn(session, "two", { ...asked, task: "role: tester\nrequestedLevel: max\nWork as two." });
	assert.equal(open.first.level, "xhigh");
	assert.equal(said(open.read), "two: xhigh, asked for in the call.");
	assert.equal(world.models.judged.length, 0);
});

it("says the level the model really runs at", async () => {
	const session = await start({ plugins: [JUDGE, MODELS] });
	const { provider, model } = await world.choice(CHILD);
	await world.list({ models: [{ provider, model, thinking: "max" }], roles: {} });
	const { read, first } = await world.spawn(session, "one", { model: { provider, model, thinking: "low" } });
	assert.equal(first.level, "xhigh");
	assert.equal(said(read), "one: xhigh (the model has no max), set in the model list.");
});

it("skips an entry that names one of two accounts of the same name, as Settings does", async () => {
	const session = await start({ plugins: [JUDGE, MODELS] });
	const provider = await world.account("Shared", ["judge-test"]);
	await world.account("Shared", ["judge-test"]);
	await world.list({ models: [{ provider: "Shared", model: "judge-test", thinking: "high" }], roles: {} });
	const { read } = await world.spawnOn(session, "one", { provider, model: "judge-test", thinking: "medium" });
	assert.equal(said(read), "one: low, chosen by claude-haiku-5-5.");
});

it("asks another account for the small model when the agent's own can't be used", async () => {
	const session = await start({ providers: { agents: [MAIN, CHILD, "claude-haiku-5-5"] } });
	const { read, first } = await world.spawn(session, "one", { model: await world.choice(CHILD) });
	assert.equal(first.level, "low");
	assert.equal(said(read), "one: low, chosen by claude-haiku-5-5.");
});

it("starts the subagent, once, when Pi Roam restarts while the judge is asked", async () => {
	const session = await start();
	const asked = Promise.withResolvers<void>();
	world.models.judge(() => {
		asked.resolve();
		return "never";
	});
	const running = world.run(session, spawnCode({ name: "one", task: "Work as one.", model: await world.choice(CHILD) }));
	await asked.promise;
	world.models.judge(() => '{"level":"high"}');
	await world.restart();
	assert.equal(said(await running), "one: high, chosen by claude-haiku-5-5.");
	assert.equal((await world.models.seen(CHILD)).level, "high");
	assert.equal(started().length, 1);
});

// One whose level stays, and one whose level changes, which makes a new call.
for (const thinking of ["high", "medium"] as const) {
	for (const hold of ["hold", "hold made"]) {
		it(`says that nothing started when a restart cuts off a start at ${thinking} at "${hold}"`, async () => {
			const plugins = async (folder: string) => {
				await copyPlugin(HOLD, join(folder, "a-hold"));
				await copyPlugin(JUDGE, join(folder, "z-judge"));
				return [join(folder, "a-hold"), join(folder, "z-judge")];
			};
			const session = await start({ plugins });
			world.models.judge(() => '{"level":"high"}');
			const model = await world.choice(CHILD, thinking);
			const file = join(await world.newFolder("held"), "held");
			const running = world.run(session, spawnCode({ name: "one", task: `Work as one.\n${hold}: ${file}`, model }));
			while (!existsSync(file)) await sleep(20);
			await world.restart();
			assert.match(await running, NOT_STARTED);
			const names = "return 'there: ' + (await tools.pi__subagents__tools__list({ archived: true })).agents.length;";
			assert.match(await world.run(session, names), /there: 0/);
			assert.equal(started().length, 0);
			// Making the call again is right: the name is free.
			assert.equal((await world.spawn(session, "one", { model })).first.level, "high");
			assert.equal(started().length, 1);
		});
	}
}

it("never leads to max when an account does not say in time what it offers", async () => {
	const session = await start({ providers: { agents: [MAIN, CHILD, STEEP] } });
	const model = await world.choice(STEEP, "low");
	// A run waits for the accounts there are, so the slow one comes when this one is under way.
	const file = join(await world.newFolder("slow"), "go");
	const wait = `touch ${file}.ready; until [ -e ${file} ]; do sleep 0.05; done`;
	const code = `await tools.bash({ command: "${wait}" }); ${spawnCode({ name: "one", task: "Work as one.", model })}`;
	const running = world.run(session, code);
	while (!existsSync(`${file}.ready`)) await sleep(20);
	await world.slowAccount(session);
	await writeFile(file, "");
	assert.equal((await world.models.seen(STEEP)).level, "low");
	assert.match(said(await running)!, /^one: low \(the model has no medium\), because Pi Roam did not say in time/);
});

it("starts no second subagent when a restart cuts off one that has begun, and says so", async () => {
	const session = await start();
	const answered = Promise.withResolvers<void>();
	world.models.hold(CHILD, answered.promise);
	const code = spawnCode({ name: "one", task: "Work as one.", model: await world.choice(CHILD), once: true });
	const running = world.run(session, code);
	await world.models.seen(CHILD);
	await world.restart();
	assert.match(await running, STARTED);
	answered.resolve();
	assert.equal(world.models.judged.length, 1);
	assert.match(await world.run(session, 'return await tools.pi__subagents__tools__answer({ name: "one" });'), /"state":/);
});

it("counts what the judge cost, also when the start is stopped before it is done", async () => {
	const session = await start();
	const never = Promise.withResolvers<void>();
	world.models.hold(CHILD, never.promise);
	const code = spawnCode({ name: "one", task: "Work as one.", model: await world.choice(CHILD), once: true });
	void world.run(session, code).catch(() => {});
	await world.models.seen(CHILD);
	await world.stop(session);
	never.resolve();
	assert.equal((await world.spent(session)).toFixed(6), "0.000110");
});

it("starts the subagent at medium when the judge never answers", async () => {
	const session = await start();
	world.models.judge(() => "never");
	const begun = performance.now();
	const { read, first } = await world.spawn(session, "one", { model: await world.choice(CHILD, "high") });
	assert.equal(first.level, "medium");
	assert.equal(said(read), "one: medium, because claude-haiku-5-5 did not answer in time.");
	assert.ok(performance.now() - begun < 15_000);
	for (let tries = 0; world.models.open() > 0 && tries < 100; tries += 1) await sleep(20);
	assert.equal(world.models.open(), 0, "the request was given up");
});

it("starts the subagent at medium when the answer is unreadable", async () => {
	const session = await start();
	world.models.judge(() => "I would say high.");
	const { read, first } = await world.spawn(session, "one", { model: await world.choice(CHILD, "high") });
	assert.equal(first.level, "medium");
	assert.equal(said(read), "one: medium, because claude-haiku-5-5 gave no readable answer.");
});

it("asks the second small model when the first is at its limit", async () => {
	const session = await start({ judges: ["claude-haiku-5-5", "gpt-5.6-luna"] });
	world.models.judge(({ model }) => (model === "claude-haiku-5-5" ? 429 : '{"level":"high"}'));
	const { read, first } = await world.spawn(session, "one", { model: await world.choice(CHILD) });
	assert.equal(first.level, "high");
	assert.equal(said(read), "one: high, chosen by gpt-5.6-luna.");
	assert.deepEqual(world.models.judged.map(({ model }) => model), ["claude-haiku-5-5", "gpt-5.6-luna"]);
});

it("starts the subagent at medium when no model can judge", async () => {
	const session = await start({ judges: [] });
	const { read, first } = await world.spawn(session, "one", { model: await world.choice(CHILD, "high") });
	assert.equal(first.level, "medium");
	assert.match(said(read)!, /^one: medium, because no model that can judge is on offer/);
});

it("says when the only small model is of a provider it cannot use", async () => {
	const session = await start({ judges: [], providers: { own: ["claude-haiku-5-5"] } });
	const { read, first } = await world.spawn(session, "one", { model: await world.choice(CHILD) });
	assert.equal(first.level, "medium");
	assert.match(said(read)!, /claude-haiku-5-5 belongs to a provider with settings of its own/);
});

it("takes the judge a person chose for the role", async () => {
	const session = await start({ plugins: [JUDGE, MODELS], judges: ["claude-haiku-5-5", "judge-test"] });
	await world.list({ models: [], roles: { "effort-judge": { provider: "Judges", model: "judge-test" } } });
	const { read } = await world.spawn(session, "one", { model: await world.choice(CHILD) });
	assert.equal(said(read), "one: low, chosen by judge-test.");
});

it("judges several subagents at once, each by its own task", async () => {
	const session = await start();
	const levels = { one: "low", two: "medium", three: "high", four: "xhigh" };
	let waiting = 0;
	const all = Promise.withResolvers<void>();
	world.models.judge(async ({ text }) => {
		waiting += 1;
		if (waiting === 4) all.resolve();
		// Answered only when all four are asked: they do not wait for each other.
		await all.promise;
		return JSON.stringify({ level: levels[/Work as (\w+)/.exec(text)![1] as keyof typeof levels] });
	});
	const model = await world.choice(CHILD);
	const args = Object.keys(levels).map((name) => ({ name, task: `Work as ${name}.`, model }));
	const read = await world.run(
		session,
		`return await Promise.all(${JSON.stringify(args)}.map((each) => tools.pi__subagents__tools__spawn(each)));`,
	);
	for (const [name, level] of Object.entries(levels)) {
		assert.equal((await world.models.seen(CHILD, ({ text }) => text.includes(`Work as ${name}.`))).level, level, name);
		assert.match(said(read)!, new RegExp(`${name}: ${level}, chosen by`));
	}
});

it("gives the script what the subagent answers", async () => {
	const session = await start();
	const read = await world.run(session, spawnCode({ name: "one", task: "Work as one.", model: await world.choice(CHILD), once: true }));
	assert.match(read, /\{"text":"ok"\}/);
	assert.match(said(read)!, /^one: low, /);
});

it("passes on why a subagent could not start", async () => {
	const session = await start();
	const model = await world.choice(CHILD);
	await world.spawn(session, "one", { model });
	const read = await world.run(session, spawnCode({ name: "one", task: "Again.", model }));
	assert.match(read, /Script failed/);
	assert.match(read, /one exists already/);
});

it("can be switched off and on: subagents start in both states", async () => {
	const session = await start({ plugins: [], switchable: JUDGE });
	const model = await world.choice(CHILD, "high");
	assert.equal((await world.spawn(session, "one", { model })).first.level, "low");
	await world.switchJudge(false);
	const off = await world.spawn(await world.session(), "two", { model });
	assert.equal(off.first.level, "high");
	assert.equal(said(off.read), undefined);
	await world.switchJudge(true);
	assert.equal((await world.spawn(await world.session(), "three", { model })).first.level, "low");
});

it("tells only agents that can start subagents about itself", async () => {
	const session = await start();
	const { first } = await world.spawn(session, "one", { model: await world.choice(CHILD) });
	assert.ok(!first.text.includes("<effort-judge>"));
	assert.ok((await world.models.seen(MAIN)).text.includes("<effort-judge>"));
});

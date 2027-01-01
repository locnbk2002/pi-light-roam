// The titles in sessions of a real Pi Roam server: what a session is called after its messages, and what the small model
// is sent.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { type SessionId, sessionOf, until, uuidv7, withAbortSignal, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";
import { MAIN, MODELS, World, type WorldOptions } from "../../effort-judge/test/world.ts";

const TITLES = fileURLToPath(new URL("../", import.meta.url));

let world: World;
const start = async (options: WorldOptions = {}) => {
	world = await World.start({ plugins: [TITLES], ...options });
	world.models.judge(() => '{"title":"Fix the login","changed":true}');
};
afterEach(() => world?.close());

/** A new session; without `name` it gets one from its first message, as one begun on the start page. */
async function session(name?: string): Promise<SessionId> {
	const input = { model: await world.choice(MAIN), nameFromFirstMessage: name === undefined };
	return world.asServer(async (ctx) => {
		const made = { workspace: world.project, name: name ?? "New", input, by: world.by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
	});
}

/** Sends `text` as the owner, and waits until the agent was asked. */
async function say(id: SessionId, text: string): Promise<void> {
	const author = { kind: "person", person: world.owner.person, name: "Owner" } as const;
	await world.asServer(async (ctx) =>
		(await ctx.get(SessionControl, { session: id })).send({ text, author, requestId: uuidv7(), whenBusy: "followUp" }, ctx),
	);
	await world.models.seen(MAIN, (sent) => sent.text.includes(text));
}

const named = (id: SessionId, name: string) =>
	world.asServer(async (ctx) => {
		const { info } = await ctx.get(Workspace, { workspace: id });
		await until(info, (now) => now.name === name, withAbortSignal(AbortSignal.timeout(20_000), ctx)).catch(() => {
			assert.equal(info.value.name, name);
		});
	});

const rename = (id: SessionId, name: string) =>
	world.asServer(async (ctx) => withTicks(await ctx.get(Workspace, { workspace: id }), "rename")!.setName({ name }, ctx));

/** Waits until the small model was asked `count` times. */
async function asked(count: number): Promise<void> {
	for (let left = 200; world.models.judged.length < count && left > 0; left -= 1) await sleep(50);
	assert.equal(world.models.judged.length, count);
}

it("names a session from its first message, and again at the third when the topic changed", async () => {
	await start();
	const id = await session();
	await say(id, "Please have a look at the login, it fails");
	await named(id, "Fix the login");
	assert.match(world.models.judged[0]!.text, /<message>\nPlease have a look at the login, it fails\n<\/message>$/);
	assert.equal(world.models.judged[0]!.level, undefined);
	assert.ok((await world.spent(id)) > 0);

	world.models.judge(() => '{"title":"Write the invoice page","changed":true}');
	await say(id, "Thanks, second one");
	await say(id, "Now write the invoice page");
	await named(id, "Write the invoice page");
	assert.equal(world.models.judged.length, 2);
	assert.match(world.models.judged[1]!.text, /Current title: Fix the login\n[^]*- Thanks, second one\n- Now write the invoice page/);
});

it("keeps the title when the topic is the same", async () => {
	await start();
	const id = await session();
	await say(id, "The login fails");
	await named(id, "Fix the login");
	world.models.judge(() => '{"title":"Something else","changed":false}');
	await say(id, "second one");
	await say(id, "third one");
	await asked(2);
	await sleep(500);
	await named(id, "Fix the login");
});

it("leaves a name that someone chose, and sends nothing of that session", async () => {
	await start();
	const id = await session("My own name");
	await say(id, "The login fails");
	// Longer than Pi Roam's own naming is waited for.
	await sleep(6500);
	await named(id, "My own name");
	assert.equal(world.models.judged.length, 0);
});

it("leaves a name that someone chose after the title, or while the small model was asked", async () => {
	await start();
	const id = await session();
	await say(id, "The login fails");
	await named(id, "Fix the login");
	await rename(id, "My own name");
	await say(id, "second one");
	await say(id, "third one");
	await sleep(6500);
	assert.equal(world.models.judged.length, 1);
	await named(id, "My own name");

	const other = await session();
	const renamed = Promise.withResolvers<void>();
	world.models.judge(async () => {
		await renamed.promise;
		return '{"title":"Too late"}';
	});
	await say(other, "The logout fails");
	await asked(2);
	await rename(other, "Mine");
	renamed.resolve();
	await sleep(1000);
	await named(other, "Mine");
});

it("goes on after a restart where it was", async () => {
	await start();
	const id = await session();
	await say(id, "The login fails");
	await named(id, "Fix the login");
	await world.spent(id);
	await world.restart();
	world.models.judge(() => '{"title":"Write the invoice page","changed":true}');
	await say(id, "second one");
	await say(id, "third one");
	await named(id, "Write the invoice page");
	assert.equal(world.models.judged.length, 2);
});

it("keeps Pi Roam's name when the model fails, and tries again at the third message", async () => {
	await start();
	world.models.judge(() => 429);
	const id = await session();
	await say(id, "The login fails");
	await asked(1);
	await named(id, "The login fails");
	world.models.judge(() => '{"title":"Fix the login"}');
	await say(id, "second one");
	await say(id, "third one");
	await named(id, "Fix the login");
	assert.match(world.models.judged[1]!.text, /<message>\nThe login fails\n<\/message>$/);
});

it("asks the model that a person chose for titles", async () => {
	await start({ plugins: [TITLES, MODELS], judges: ["claude-haiku-5-5", "judge-test"] });
	await world.list({ models: [], roles: { "session-title": { provider: "Judges", model: "judge-test" } } });
	const id = await session();
	await say(id, "The login fails");
	await named(id, "Fix the login");
	assert.deepEqual(world.models.judged.map(({ model }) => model), ["judge-test"]);
});

it("looks at the title sooner after a compaction, and reads its summary", async () => {
	await start();
	const id = await session();
	await say(id, "The login fails");
	await named(id, "Fix the login");
	await say(id, "second one");
	await say(id, "third one");
	await asked(2);
	// More than Pi Roam keeps word for word.
	await say(id, `fourth one ${"word ".repeat(20_000)}`);
	await world.asOwner(async (ctx) => {
		const conversation = conversationKey(ROOT_CONVERSATION_ID);
		const agent = await ctx.get(AgentConversation, { session: id, conversation });
		await withTicks(agent, "configure")!.compact({ instructions: "keep it short" }, ctx);
	});
	await world.models.seen(MAIN, ({ text }) => text.includes("keep it short"));
	await sleep(1000);
	world.models.judge(() => '{"title":"Write the invoice page","changed":true}');
	await say(id, "fifth one");
	await named(id, "Write the invoice page");
	assert.equal(world.models.judged.length, 3);
	assert.match(world.models.judged[2]!.text, /Summary of the session so far:\n[^]*ok/);
});

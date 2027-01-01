// The judge beside the gate of the pi-light kit, in sessions of a real Pi Roam server: what the gate checked, and what a
// person or the owner's automatic yes allowed, is exactly what runs. Pi Roam puts the hooks in the order of the plugins'
// folder names, or of their switching on, so everything holds in both orders.
import assert from "node:assert/strict";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Request, RequestInbox, type SessionId, until, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { CHILD, copyPlugin, hasKit, JUDGE, KIT, spawnCode, World } from "./world.ts";

const HOOK = fileURLToPath(new URL("./level-hook/", import.meta.url));
const skip = !hasKit && "no checkout of pi-light-kit (PI_LIGHT_KIT)";

let world: World;
afterEach(() => world?.close());

/** A world with `plugin` in a folder called `name`, beside the kit unless `kit` is none. */
async function start(
	plugin: string,
	name: string,
	kit: "none" | "as it is" | "asks" = "as it is",
	allBuiltIns = false,
): Promise<World> {
	world = await World.start({
		allBuiltIns,
		plugins: async (folder) => {
			await copyPlugin(plugin, join(folder, name));
			if (kit === "none") return [join(folder, name)];
			await copyPlugin(KIT, join(folder, "pi-light-kit"));
			if (kit === "asks") await askForStarts(join(folder, "pi-light-kit"));
			return [join(folder, name), join(folder, "pi-light-kit")];
		},
	});
	world.models.judge(() => '{"level":"high"}');
	return world;
}

/** The kit lets subagents start without a question. This copy asks for each, as a stricter version might. */
async function askForStarts(kit: string): Promise<void> {
	const file = join(kit, "hosts/roam/guards/tool-rules.ts");
	const text = await readFile(file, "utf8");
	const at = "export function toolRule(name: string): ToolRule {\n";
	assert.ok(text.includes(at));
	const rule = "  if (name === 'pi__subagents__tools__spawn') return { kind: 'ask', why: 'it starts a subagent' };\n";
	await writeFile(file, text.replace(at, at + rule));
}

/** The questions answered so far; an answered one may stay in the list for a moment. */
const answered = new Set<string>();

/** The next question to the owner, with the call's arguments as the card shows them. */
const asked = () =>
	world.asOwner(async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const bound = withAbortSignal(AbortSignal.timeout(30_000), ctx);
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const now = inbox.revision.value;
				const row = (await inbox.actionablePage({ limit: 100 }, ctx)).rows.find(({ request }) => !answered.has(request));
				if (row !== undefined) {
					const input = row.input as unknown as { readonly text: string; readonly digest: string };
					return { request: row.request, digest: input.digest, args: JSON.parse(input.text) as { model: { thinking: string } } };
				}
				await until(inbox.revision, (next) => next !== now, bound);
			}
		} finally {
			await watching.stop();
		}
	});

/** Answers the questions of the calls one after the other with `answers`; the level each of them showed. */
async function answer(...answers: readonly boolean[]): Promise<string[]> {
	const levels: string[] = [];
	for (const allow of answers) {
		const { request, digest, args } = await asked();
		answered.add(request);
		levels.push(args.model.thinking);
		await world.asOwner(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow, card: digest } }, ctx));
	}
	return levels;
}

/** Switches "Approve automatically" on in `session`, as the owner does on the page. */
async function approveAutomatically(session: SessionId): Promise<void> {
	// The kit's own contract, read with this repository's Pi Roam: a declaration counts only for the copy it was made with.
	const kit = join(await world.newFolder("contract"), "kit");
	await copyPlugin(KIT, kit);
	await symlink(fileURLToPath(new URL("../../../node_modules", import.meta.url)), join(kit, "node_modules"));
	const { AutomaticApprovals } = await import(pathToFileURL(join(kit, "hosts/roam/approvals/contract.ts")).href);
	await world.asOwner(async (ctx) => {
		const held = (await ctx.get(AutomaticApprovals, { session })) as unknown as {
			set(args: { everywhere: boolean; on: boolean }, context: typeof ctx): Promise<unknown>;
		};
		await held.set({ everywhere: false, on: true }, ctx);
	});
}

const NOT_RUN = /spawn did not run: this call was not checked\. Make it again/;
const started = () => world.models.agents.filter(({ model }) => model === CHILD);

describe("a hook that changes the level of a start", () => {
	it("works without the kit", async () => {
		await start(HOOK, "a-hook", "none");
		assert.equal((await world.spawn(await world.session(), "one", { model: await world.choice(CHILD) })).first.level, "high");
	});

	it("works before the kit's gate", { skip }, async () => {
		await start(HOOK, "a-hook");
		assert.equal((await world.spawn(await world.session(), "one", { model: await world.choice(CHILD) })).first.level, "high");
	});

	it("is refused after the kit's gate, so the judge is no such hook", { skip }, async () => {
		await start(HOOK, "z-hook");
		const code = spawnCode({ name: "one", task: "Go.", model: await world.choice(CHILD) });
		assert.match(await world.run(await world.session(), code), /another plugin changed the call after it was checked/);
		assert.equal(started().length, 0);
	});
});

for (const name of ["a-judge", "z-judge"]) {
	describe(`the judge in the folder ${name}, beside the kit`, { skip }, () => {
		const call = async () => spawnCode({ name: "one", task: "Work as one.", model: await world.choice(CHILD) });

		it("sets the level, also beside all of Pi Roam's own plugins", async () => {
			await start(JUDGE, name, "as it is", true);
			const { read, first } = await world.spawn(await world.session(), "one", { model: await world.choice(CHILD) });
			assert.equal(first.level, "high");
			assert.match(read, /one: high, chosen by claude-haiku-5-5/);
		});

		it("asks nobody and starts nothing when the gate refuses the start", async () => {
			await start(JUDGE, name);
			const location = { machine: "elsewhere", folder: "/" };
			const args = { name: "one", task: "Go.", model: await world.choice(CHILD), location };
			assert.match(await world.run(await world.session(), spawnCode(args)), /did not run/);
			assert.deepEqual([world.models.judged.length, started().length], [0, 0]);
		});

		it("runs what a person approved, with the chosen level on the card", async () => {
			await start(JUDGE, name, "asks");
			const running = world.run(await world.session(), await call());
			assert.deepEqual(await answer(true, true), ["medium", "high"]);
			await running;
			assert.deepEqual(started().map(({ level }) => level), ["high"]);
		});

		// The gate lets a checked call run once. Behind the judge it refuses to run the first call again after a restart; in
		// front of it only the new call is left to run, which is checked from the start.
		const outside = name === "z-judge";
		it("never says that a subagent is there when a restart comes before the second answer", async () => {
			await start(JUDGE, name, "asks");
			const running = world.run(await world.session(), await call());
			assert.deepEqual(await answer(true), ["medium"]);
			assert.equal((await asked()).args.model.thinking, "high");
			await world.restart();
			// The gate may give up the question as Pi Roam stops. Else, in front of the judge, it asks again.
			if (outside) void answer(true).catch(() => {});
			const read = await running;
			assert.doesNotMatch(read, /may have partially run|was started/);
			if (!outside) assert.match(read, NOT_RUN);
			assert.deepEqual(started().map(({ level }) => level), /one: high, chosen by/.test(read) ? ["high"] : []);
			assert.equal(world.models.judged.length, 1);
		});

		it(`${outside ? "goes on" : "starts nothing and says so"} when a restart comes while the judge is asked`, async () => {
			await start(JUDGE, name);
			const judging = Promise.withResolvers<void>();
			world.models.judge(() => {
				judging.resolve();
				return "never";
			});
			const running = world.run(await world.session(), await call());
			await judging.promise;
			world.models.judge(() => '{"level":"high"}');
			await world.restart();
			assert.match(await running, outside ? /one: high, chosen by/ : NOT_RUN);
			assert.deepEqual(started().map(({ level }) => level), outside ? ["high"] : []);
		});

		it("starts no second subagent when a restart cuts off one that has begun, and says so", async () => {
			await start(JUDGE, name);
			const done = Promise.withResolvers<void>();
			world.models.hold(CHILD, done.promise);
			for (const level of ["high", "medium"]) {
				world.models.judge(() => JSON.stringify({ level }));
				const args = { name: level, task: `Work as ${level}.`, model: await world.choice(CHILD), once: true };
				const running = world.run(await world.session(), spawnCode(args));
				await world.models.seen(CHILD, ({ text }) => text.includes(args.task));
				await world.restart();
				const read = await running;
				assert.match(read, /interrupted by a restart, but its subagent was started and is there/);
				assert.doesNotMatch(read, NOT_RUN);
			}
			done.resolve();
		});

		it("starts nothing when a person declines the chosen level", async () => {
			await start(JUDGE, name, "asks");
			const running = world.run(await world.session(), await call());
			assert.deepEqual(await answer(true, false), ["medium", "high"]);
			assert.match(await running, /Script failed/);
			assert.equal(started().length, 0);
		});

		it("runs the chosen level where approvals are automatic", async () => {
			await start(JUDGE, name, "asks");
			const session = await world.session();
			await approveAutomatically(session);
			const read = await world.run(session, await call());
			assert.match(read, /Nobody was asked about this pi__subagents__tools__spawn/);
			assert.match(read, /one: high, chosen by/);
			assert.deepEqual((await world.models.seen(CHILD)).level, "high");
			assert.equal(started().length, 1);
		});
	});
}

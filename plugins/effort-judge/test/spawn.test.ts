// What happens to a start when Pi Roam does not answer the judge, and when the start is stopped meanwhile.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ToolExecutionResult } from "@earendil-works/pi-roam/v1/worker";
import type { JudgeAccess } from "../access.ts";
import { provider } from "../../models/test/rows.ts";
import { judgeExtension, SPAWN } from "../spawn.ts";

const never = () => new Promise<never>(() => {});
const access = (more: Partial<JudgeAccess>): JudgeAccess => ({
	list: async () => undefined,
	rows: async () => [],
	levels: never,
	registered: never,
	candidate: ({ provider, model }) => ({ provider, model, ask: never }),
	...more,
});
const LIST = { models: [{ provider: "Team", model: "m", thinking: "high" as const }], roles: {} };
const SET = { models: [{ provider: "p", account: "P", model: "m", thinking: "low" as const }], roles: {} };
const ARGS = { name: "one", task: "Go.", model: { provider: "p", model: "m", thinking: "low" } };

type How = {
	readonly stop?: AbortSignal;
	/** What Pi Roam keeps with the call over a restart. */
	readonly kept?: Map<string, unknown>;
	readonly task?: string;
	/** The level in the call. */
	readonly thinking?: string;
	/** What Pi Roam's own code commits for the start. */
	readonly made?: object;
	/** What the call's own api has beside the usual. */
	readonly own?: object;
};
const memoOf = (kept: Map<string, unknown>) => async (name: string, ...rest: unknown[]) => {
	if (rest.length > 1 && !kept.has(name)) kept.set(name, rest[0]);
	return kept.get(name);
};

/** The levels at which a start with `access` really ran: `call` as the agent made it, `new` in a call of the judge. */
async function starts(given: JudgeAccess, { stop, kept = new Map(), task = ARGS.task, thinking = ARGS.model.thinking, made = {}, own = {} }: How = {}) {
	const ran: [by: "call" | "new", level: string][] = [];
	const wrap = judgeExtension({ name: "test", access: given, ms: 100 }).wraps!.find((one) => one.kind === "tool" && one.tool === SPAWN);
	assert.ok(wrap?.kind === "tool");
	const result = { isError: false, output: [], diagnostics: [] };
	const tool = wrap.wrap({
		execute: async (args: typeof ARGS, api: { commit: (change: () => unknown, context: unknown) => Promise<unknown> }) => {
			ran.push(["call", args.model.thinking]);
			await api.commit(() => made, BACKGROUND_CONTEXT);
			return result;
		},
	} as never);
	const api = {
		taskId: "1",
		memo: memoOf(kept),
		commit: async (change: () => unknown) => change(),
		callId: "call",
		agent: async () => ({ model: { provider: "p", modelId: "main" } }),
		executeTool: async (_name: string, args: typeof ARGS) => {
			ran.push(["new", args.model.thinking]);
			return result;
		},
		...own,
	};
	const context = stop === undefined ? BACKGROUND_CONTEXT : withAbortSignal(stop, BACKGROUND_CONTEXT);
	return { ran, done: tool.execute({ ...ARGS, task, model: { ...ARGS.model, thinking } } as never, api as never, context) };
}

describe("a start while Pi Roam does not answer", () => {
	it("keeps the agent's level when a model list is there but can't be checked", async () => {
		for (const given of [access({ list: never }), access({ list: async () => LIST, rows: never })]) {
			const { ran, done } = await starts(given);
			await done;
			assert.deepEqual(ran, [["call", "low"]]);
		}
	});

	it("is at medium when only the models on offer are unknown", async () => {
		for (const list of [undefined, { models: [], roles: {} }, { models: [{ provider: "p", model: "m" }], roles: {} }]) {
			const { ran, done } = await starts(access({ list: async () => list, rows: never, levels: async () => ["low", "medium", "max"] }));
			await done;
			assert.deepEqual(ran, [["new", "medium"]]);
		}
	});

	it("is at most at xhigh when only the models on offer are unknown", async () => {
		const given = access({ rows: never, levels: async () => ["low", "max"] });
		for (const task of ["Go.", "requestedLevel: xhigh\nGo."]) {
			const { ran, done } = await starts(given, { task, thinking: "medium" });
			await done;
			assert.deepEqual(ran, [["new", "low"]], task);
		}
	});

	it("is at medium when the model's own levels are unknown too, but at the one a person set", async () => {
		for (const task of ["Go.", "requestedLevel: xhigh\nGo."]) {
			const { ran, done } = await starts(access({ rows: never }), { task });
			await done;
			assert.deepEqual(ran, [["new", "medium"]], task);
		}
		const list = async () => ({ models: [{ provider: "p", account: "P", model: "m", thinking: "max" as const }], roles: {} });
		const set = await starts(access({ list, rows: never }));
		await set.done;
		assert.deepEqual(set.ran, [["new", "max"]]);
	});

	it("does not happen once it is stopped", async () => {
		const stop = new AbortController();
		const { ran, done } = await starts(access({ list: never }), { stop: stop.signal });
		stop.abort(new Error("stopped"));
		await assert.rejects(async () => done, /stopped/);
		assert.deepEqual(ran, []);
	});
});

describe("a start that runs again after a restart", () => {
	const given = access({ list: async () => SET });
	const MADE = { conversation: 7, anchor: 6 };

	/** What the script gets when a gate refuses to run the call again, so that it never comes back to the judge. */
	const refused = async (kept: Map<string, unknown>, again = access({})) => {
		const [registered] = judgeExtension({ name: "test", access: again }).hooks!;
		const { afterTool } = registered!.handlers as { afterTool: (...args: unknown[]) => Promise<ToolExecutionResult | undefined> };
		const result = { isError: true, output: [], diagnostics: [{ severity: "error", code: "tool_error", message: "It did not run." }] };
		const call = { name: SPAWN, arguments: ARGS, parent: { taskId: "0", callId: "script" } };
		const said = (await afterTool(call, result, { taskId: "1", memo: memoOf(kept) }, BACKGROUND_CONTEXT)) ?? result;
		return said.diagnostics![0]!.message;
	};

	it("does not begin a second time, and says what came of the first", async () => {
		const asked: unknown[] = [];
		const answers = (registered: boolean) =>
			access({
				list: never,
				registered: async (made) => {
					asked.push(made);
					return registered;
				},
			});
		const cases: [made: object, again: JudgeAccess, said: RegExp][] = [
			[{}, answers(true), /was not started.* Make the call again/],
			[MADE, answers(true), /was started and is there/],
			[MADE, answers(false), /was not started.* Make the call again/],
			[MADE, access({ registered: async () => Promise.reject(new Error("no answer")) }), /may have partially run/],
		];
		for (const [made, again, said] of cases) {
			const kept = new Map<string, unknown>();
			const first = await starts(given, { kept, made });
			await first.done;
			assert.deepEqual(first.ran, [["call", "low"]]);
			assert.match(await refused(kept, again), said);
			const second = await starts(again, { kept });
			await assert.rejects(async () => second.done, said);
			assert.deepEqual(second.ran, []);
		}
		// Only the conversation of this very call counts, not another subagent of the same name.
		assert.deepEqual(asked, [MADE, MADE, MADE, MADE]);
	});

	it("is left to whoever refused it when it had not begun", async () => {
		const kept = new Map<string, unknown>();
		const { ran, done } = await starts(access({ rows: never }), { kept });
		await done;
		assert.equal(ran[0]![0], "new");
		assert.equal(await refused(kept), "It did not run.");
	});

	it("starts nothing by a new call whose maker does not run again", async () => {
		const stop = new AbortController();
		const own = { callId: "call/effort-judge", getTask: async () => ({ owner: "1" }) };
		const { ran, done } = await starts(access({}), { stop: stop.signal, own });
		setTimeout(() => stop.abort(new Error("its maker ended")), 50);
		await assert.rejects(async () => done, /its maker ended/);
		assert.deepEqual(ran, []);
	});
});

describe("a model with max but without xhigh", () => {
	const rows = async () => [provider("p", "P", "Anthropic", ["m", "claude-haiku-5-5"], ["low", "high", "max"])];
	const xhigh: JudgeAccess["candidate"] = (name) => ({ ...name, ask: async () => ({ text: '{"level":"xhigh"}' }) });

	it("runs at high when the judge or the call asks for the most", async () => {
		for (const task of ["Go.", "requestedLevel: max\nGo.", "requestedLevel: xhigh\nGo."]) {
			const { ran, done } = await starts(access({ rows, candidate: xhigh }), { task });
			await done;
			assert.deepEqual(ran, [["new", "high"]], task);
		}
	});

	it("runs at max when a person set that", async () => {
		const list = async () => ({ models: [{ provider: "p", model: "m", thinking: "max" as const }], roles: {} });
		const { ran, done } = await starts(access({ rows, list }));
		await done;
		assert.deepEqual(ran, [["new", "max"]]);
	});
});

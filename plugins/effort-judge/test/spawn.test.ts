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
	/** What the call's own api has beside the usual. */
	readonly own?: object;
};
const memoOf = (kept: Map<string, unknown>) => async (name: string, ...rest: unknown[]) => {
	if (rest.length > 1 && !kept.has(name)) kept.set(name, rest[0]);
	return kept.get(name);
};

/** The levels at which a start with `access` really ran: `call` as the agent made it, `new` in a call of the judge. */
async function starts(given: JudgeAccess, { stop, kept = new Map(), task = ARGS.task, own = {} }: How = {}) {
	const ran: [by: "call" | "new", level: string][] = [];
	const wrap = judgeExtension({ name: "test", access: given, ms: 100 }).wraps!.find((one) => one.kind === "tool" && one.tool === SPAWN);
	assert.ok(wrap?.kind === "tool");
	const result = { isError: false, output: [], diagnostics: [] };
	const tool = wrap.wrap({
		execute: async (args: typeof ARGS) => {
			ran.push(["call", args.model.thinking]);
			return result;
		},
	} as never);
	const api = {
		taskId: "1",
		memo: memoOf(kept),
		callId: "call",
		agent: async () => ({ model: { provider: "p", modelId: "main" } }),
		executeTool: async (_name: string, args: typeof ARGS) => {
			ran.push(["new", args.model.thinking]);
			return result;
		},
		...own,
	};
	const context = stop === undefined ? BACKGROUND_CONTEXT : withAbortSignal(stop, BACKGROUND_CONTEXT);
	return { ran, done: tool.execute({ ...ARGS, task } as never, api as never, context) };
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
			const { ran, done } = await starts(access({ list: async () => list, rows: never }));
			await done;
			assert.deepEqual(ran, [["new", "medium"]]);
		}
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
	it("does not begin a second time, and keeps what was decided", async () => {
		const kept = new Map<string, unknown>();
		const given = access({ list: async () => SET });
		const first = await starts(given, { kept });
		await first.done;
		assert.deepEqual(first.ran, [["call", "low"]]);
		const again = await starts(access({ list: never }), { kept });
		await assert.rejects(async () => again.done, /interrupted by a restart and may have partially run/);
		assert.deepEqual(again.ran, []);
	});

	/** What the script gets when a gate refuses to run the call again, so that it never comes back to the judge. */
	const refused = async (kept: Map<string, unknown>, nestedTools: readonly object[]) => {
		const [registered] = judgeExtension({ name: "test", access: access({}) }).hooks!;
		const { afterTool } = registered!.handlers as { afterTool: (...args: unknown[]) => Promise<ToolExecutionResult | undefined> };
		const api = { taskId: "1", conversationId: 1, memo: memoOf(kept), snapshot: async () => ({ nestedTools }) };
		const result = { isError: true, output: [], diagnostics: [{ severity: "error", code: "tool_error", message: "It did not run." }] };
		const call = { name: SPAWN, arguments: ARGS, parent: { taskId: "0", callId: "script" } };
		return ((await afterTool(call, result, api, BACKGROUND_CONTEXT)) ?? result).diagnostics?.map(({ message }) => message).join();
	};

	it("is said to have perhaps begun only when it had", async () => {
		const made = access({ rows: never });
		for (const nested of [[], [{ parentTaskId: "1", status: "done" }], [{ parentTaskId: "1", status: "running" }]]) {
			// Decided, and the new call made or not, but nothing marked as begun: such as when its last check failed.
			const kept = new Map<string, unknown>();
			const { ran, done } = await starts(made, { kept });
			await done;
			assert.deepEqual(ran, [["new", "medium"]]);
			assert.equal(await refused(kept, nested), "It did not run.");
		}
		const begun = new Map<string, unknown>();
		await (await starts(access({ list: async () => SET }), { kept: begun })).done;
		assert.match((await refused(begun, []))!, /may have partially run/);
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

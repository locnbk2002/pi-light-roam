// What happens to a start when Pi Roam does not answer the judge, and when the start is stopped meanwhile.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { JudgeAccess } from "../access.ts";
import { judgeExtension, SPAWN } from "../spawn.ts";

const never = () => new Promise<never>(() => {});
const access = (more: Partial<JudgeAccess>): JudgeAccess => ({
	list: async () => undefined,
	rows: async () => [],
	candidate: ({ provider, model }) => ({ provider, model, ask: never }),
	...more,
});
const LIST = { models: [{ provider: "Team", model: "m", thinking: "high" as const }], roles: {} };
const ARGS = { name: "one", task: "Go.", model: { provider: "p", model: "m", thinking: "low" } };

/** The levels at which a start with `access` really ran: `call` as the agent made it, `new` in a call of the judge. */
async function starts(given: JudgeAccess, stop?: AbortSignal) {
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
		callId: "call",
		agent: async () => ({ model: { provider: "p", modelId: "main" } }),
		executeTool: async (_name: string, args: typeof ARGS) => {
			ran.push(["new", args.model.thinking]);
			return result;
		},
	};
	const context = stop === undefined ? BACKGROUND_CONTEXT : withAbortSignal(stop, BACKGROUND_CONTEXT);
	return { ran, done: tool.execute(ARGS as never, api as never, context) };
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
		const { ran, done } = await starts(access({ rows: never }));
		await done;
		assert.deepEqual(ran, [["new", "medium"]]);
	});

	it("does not happen once it is stopped", async () => {
		const stop = new AbortController();
		const { ran, done } = await starts(access({ list: never }), stop.signal);
		stop.abort(new Error("stopped"));
		await assert.rejects(async () => done, /stopped/);
		assert.deepEqual(ran, []);
	});
});

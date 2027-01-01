import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { provider } from "../../models/test/rows.ts";
import { headerOf, judgeModels, type ModelList, savedLevel } from "../level.ts";

const rows = [
	provider("p-far", "Far", "Anthropic", ["claude-haiku-5-5", "claude-opus-5-6"]),
	provider("p-near", "Near", "Anthropic", ["claude-haiku-5-5", "gpt-5.6-luna"]),
];
const opus = { provider: "p-far", model: "claude-opus-5-6" };
const haiku = { provider: "p-far", model: "claude-haiku-5-5" };
const luna = { provider: "p-near", model: "gpt-5.6-luna" };

describe("what a task says about its start", () => {
	it("counts at the very start of the task only, in any order", () => {
		assert.deepEqual(headerOf("requestedLevel: high\nsolutionSpace: open\nRole: Counsel \nGo."), { role: "counsel", level: "high" });
		assert.deepEqual(headerOf("solutionSpace: open\n\n RequestedLevel: low \nGo."), { level: "low" });
		assert.deepEqual(headerOf("Read this.\nrequestedLevel: high\nrole: counsel"), {});
		assert.deepEqual(headerOf("requestedLevel: enormous\nrole:"), {});
	});

	it("asks for xhigh at most", () => {
		assert.deepEqual(headerOf("requestedLevel: max"), { level: "xhigh" });
	});
});

describe("a level of the model list", () => {
	type Asked = { asked?: "low" | "medium" | "high" | "xhigh"; role?: string };
	const list = (models: ModelList["models"], roles: ModelList["roles"] = {}): ModelList => ({ models, roles });
	const of = (value: ModelList, call: Asked = {}, offered: typeof rows | undefined = rows) => savedLevel(value, opus, call, offered);
	const set = (level: string) => ({ kind: "set", level });
	const none = { kind: "none" };

	it("counts, also a medium and whatever the agent asked for", () => {
		assert.deepEqual(of(list([{ ...opus, thinking: "medium" }]), { asked: "low" }), set("medium"));
		assert.deepEqual(of(list([{ ...opus, thinking: "high" }])), set("high"));
	});

	it("is none where the entry is automatic, whatever the agent asked for", () => {
		assert.deepEqual(of(list([opus]), { asked: "high" }), none);
		assert.deepEqual(of(list([])), none);
	});

	it("is the one of the role that the call names", () => {
		const value = list([{ ...opus, thinking: "low" }], { counsel: { ...opus, thinking: "high" }, tester: opus });
		assert.deepEqual(of(value, { asked: "low", role: "counsel" }), set("high"));
		assert.deepEqual(of(value, { asked: "high", role: "tester" }), none);
		assert.deepEqual(of(value, { asked: "high", role: "debugger" }), set("low"));
	});

	it("is never another role's when the call names its own", () => {
		const value = list([opus], { counsel: { ...opus, thinking: "medium" }, tester: haiku });
		for (const role of ["debugger", "tester"]) assert.deepEqual(of(value, { asked: "medium", role }), none);
	});

	it("is never another role's when the list has only that one for the model", () => {
		const value = list([], { counsel: { ...opus, thinking: "high" } });
		assert.deepEqual(of(value, { asked: "high", role: "debugger" }), none);
		assert.deepEqual(of(value, { asked: "low" }), set("high"));
	});

	it("may be a role's when the call names none and has its level", () => {
		const value = list([opus], { counsel: { ...opus, thinking: "high" } });
		assert.deepEqual(of(value, { asked: "high" }), { kind: "perhaps", level: "high", role: "counsel" });
		assert.deepEqual(of(value, { asked: "medium" }), none);
	});

	it("is the roles' when the model is there for roles only and they agree", () => {
		const roles = { counsel: { ...opus, thinking: "high" as const }, planner: { ...opus, thinking: "high" as const } };
		assert.deepEqual(of(list([], roles), { asked: "low" }), set("high"));
		assert.deepEqual(of(list([], { ...roles, tester: opus }), { asked: "low" }), none);
	});

	it("is never the judge's own", () => {
		assert.deepEqual(of(list([], { "effort-judge": { ...opus, thinking: "low" } }), { asked: "low" }), none);
	});

	it("is recognised as the level the model runs at", () => {
		const value = list([opus], { counsel: { ...opus, thinking: "xhigh" } });
		assert.deepEqual(of(value, { asked: "high" }), { kind: "perhaps", level: "xhigh", role: "counsel" });
	});

	it("goes by an account's name only for an entry from the file, and only by a name that one account has", () => {
		const named = { provider: "far", model: opus.model, thinking: "high" as const };
		assert.deepEqual(of(list([named])), set("high"));
		assert.deepEqual(of(list([{ ...named, account: "far" }])), none);
		const twice = [...rows, provider("p-other", "Far", "Anthropic", [opus.model])];
		assert.deepEqual(of(list([named]), {}, twice), none);
		const idFirst = [...rows, provider("far", "Else", "Anthropic", [opus.model])];
		assert.deepEqual(of(list([named]), {}, idFirst), none);
	});

	it("is unknown without the models on offer only where a set one may be meant", () => {
		const named = { provider: "far", model: opus.model, thinking: "high" as const };
		const without = (value: ModelList, call: Asked = {}) => savedLevel(value, opus, call, undefined);
		assert.deepEqual(without(list([named])), { kind: "unknown" });
		assert.deepEqual(without(list([opus], { counsel: named })), { kind: "unknown" });
		assert.deepEqual(without(list([opus], { counsel: named }), { role: "debugger" }), none);
		assert.deepEqual(without(list([{ ...opus, thinking: "low" }])), set("low"));
		// The general entry does not stand in for the role's, which may be the one that applies.
		const both = list([{ ...opus, thinking: "medium" }], { counsel: named });
		assert.deepEqual(without(both, { asked: "high", role: "counsel" }), { kind: "unknown" });
		assert.deepEqual(without(both, { asked: "high" }), { kind: "perhaps", level: "high", role: "counsel" });
		assert.deepEqual(without(both, { asked: "medium", role: "debugger" }), set("medium"));
		const others = [{ ...named, account: "far" }, { ...named, model: "other" }, { provider: "far", model: opus.model }];
		assert.deepEqual(without(list(others)), none);
	});
});

describe("the models that may judge", () => {
	const near = { ...haiku, provider: "p-near" };

	it("are the small ones on offer, from the account in use and then the nearest", () => {
		assert.deepEqual(judgeModels(undefined, rows, opus), [haiku, near, luna]);
		assert.deepEqual(judgeModels(undefined, rows, undefined), [near, haiku, luna]);
	});

	it("are from two accounts at most", () => {
		const more = [provider("p-farthest", "Farthest", "Anthropic", [haiku.model]), ...rows];
		assert.deepEqual(judgeModels(undefined, more, undefined), [near, haiku, luna]);
		assert.deepEqual(judgeModels(undefined, more, { provider: "p-farthest", model: "main" }), [{ ...haiku, provider: "p-farthest" }, near, luna]);
	});

	it("are only the chosen one when the list names it", () => {
		const chosen = (entry: ModelList["models"][number]) => judgeModels({ models: [], roles: { "effort-judge": entry } }, rows, opus);
		assert.deepEqual(chosen(opus), [opus]);
		assert.deepEqual(chosen({ provider: "far", model: opus.model }), [opus]);
		assert.deepEqual(chosen({ ...opus, model: "gone" }), []);
		assert.deepEqual(chosen({ provider: "gone", model: haiku.model }), []);
		const twice = [...rows, provider("p-other", "Far", "Anthropic", [opus.model])];
		assert.deepEqual(judgeModels({ models: [], roles: { "effort-judge": { provider: "far", model: opus.model } } }, twice, opus), []);
	});
});

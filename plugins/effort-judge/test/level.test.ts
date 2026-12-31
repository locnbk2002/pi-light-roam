import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { provider } from "../../models/test/rows.ts";
import { judgeModels, listedLevel, type ModelList, requestedLevel } from "../level.ts";

const rows = [
	provider("p-far", "Far", "Anthropic", ["claude-haiku-5-5", "claude-opus-5-6"]),
	provider("p-near", "Near", "Anthropic", ["claude-haiku-5-5", "gpt-5.6-luna"]),
];
const opus = { provider: "p-far", model: "claude-opus-5-6" };
const haiku = { provider: "p-far", model: "claude-haiku-5-5" };
const luna = { provider: "p-near", model: "gpt-5.6-luna" };

describe("a level that was asked for in words", () => {
	it("counts at the start of the task only", () => {
		assert.equal(requestedLevel("requestedLevel: high\nsolutionSpace: open\nGo."), "high");
		assert.equal(requestedLevel("solutionSpace: open\n\n RequestedLevel: MAX \nGo."), "max");
		assert.equal(requestedLevel("Read this.\nThen that.\nrequestedLevel: high"), undefined);
		assert.equal(requestedLevel("requestedLevel: enormous"), undefined);
	});
});

describe("a level of the model list", () => {
	const list = (models: ModelList["models"], roles: ModelList["roles"] = {}): ModelList => ({ models, roles });
	const of = (value: ModelList, asked?: "low" | "medium" | "high" | "xhigh") => listedLevel(value, opus, asked, rows);

	it("counts, also a medium and whatever the agent asked for", () => {
		assert.equal(of(list([{ ...opus, thinking: "medium" }]), "low"), "medium");
		assert.equal(of(list([{ ...opus, thinking: "high" }])), "high");
	});

	it("is none where the entry is automatic, whatever the agent asked for", () => {
		assert.equal(of(list([opus]), "high"), undefined);
		assert.equal(of(list([])), undefined);
	});

	it("is the role's when the call has it", () => {
		const value = list([opus], { counsel: { ...opus, thinking: "high" } });
		assert.equal(of(value, "high"), "high");
		assert.equal(of(value, "medium"), undefined);
		assert.equal(of(list([], { counsel: { ...opus, thinking: "high" } }), "low"), "high");
	});

	it("is recognised as the level the model runs at", () => {
		assert.equal(of(list([{ ...opus, thinking: "xhigh" }]), "high"), "high");
	});

	it("goes by an account's name only for an entry from the file", () => {
		const named = { provider: "far", model: opus.model, thinking: "high" as const };
		assert.equal(of(list([named])), "high");
		assert.equal(of(list([{ ...named, account: "far" }])), undefined);
	});
});

describe("the models that may judge", () => {
	it("are the small ones on offer, from the account in use, else the nearest", () => {
		assert.deepEqual(judgeModels(undefined, rows, opus), [haiku, luna]);
		assert.deepEqual(judgeModels(undefined, rows, undefined), [{ ...haiku, provider: "p-near" }, luna]);
	});

	it("are only the chosen one when the list names it", () => {
		const chosen = (entry: ModelList["models"][number]) => judgeModels({ models: [], roles: { "effort-judge": entry } }, rows, opus);
		assert.deepEqual(chosen(opus), [opus]);
		assert.deepEqual(chosen({ provider: "far", model: opus.model }), [opus]);
		assert.deepEqual(chosen({ ...opus, model: "gone" }), []);
		assert.deepEqual(chosen({ provider: "gone", model: haiku.model }), []);
	});
});

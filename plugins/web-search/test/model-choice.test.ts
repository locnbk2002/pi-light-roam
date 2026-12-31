// Which model searches, and what happens when the chosen one cannot.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, type Offer } from "../model-choice.ts";

type Row = Offer["rows"][number];
const row = (provider: string, name: string, ...models: string[]) =>
	({ provider, name, models: models.map((model) => ({ model })) }) as unknown as Row;
const ROWS = [
	row("t1", "Claude", "claude"),
	row("t2", "Work", "gpt-a", "gpt-b", "chat-latest"),
	row("t3", "Mine", "gpt-c"),
];
const choose = (more: Partial<Offer>) =>
	chooseModel({ rows: ROWS, openai: new Set(["t2", "t3"]), running: [], list: undefined, ...more });
const at = (provider: string, model: string) => ({ provider, model });
const list = (models: object[], roles: object = {}) => ({ models, roles }) as Offer["list"];

test("the model the agent runs on searches when it is one of OpenAI", () => {
	assert.deepEqual(choose({ running: [at("t2", "gpt-a")], list: list([at("t3", "gpt-c")]) }), at("t2", "gpt-a"));
	assert.deepEqual(choose({ running: [at("t1", "claude"), at("t3", "gpt-c")] }), at("t3", "gpt-c"));
});

test("else the first of the model list that can", () => {
	const models = [
		at("t1", "claude"),
		at("gone", "gpt-a"),
		at("t2", "chat-latest"),
		at("t2", "gpt-gone"),
		at("t2", "gpt-b"),
		at("t2", "gpt-a"),
	];
	assert.deepEqual(choose({ running: [at("t1", "claude")], list: list(models) }), at("t2", "gpt-b"));
});

test("the one chosen for searches comes first, and is not replaced when it cannot search", () => {
	const running = [at("t2", "gpt-a")];
	assert.deepEqual(choose({ running, list: list([], { "web-search": at("t3", "gpt-c") }) }), at("t3", "gpt-c"));
	for (const wrong of [at("t1", "claude"), at("t2", "chat-latest"), at("t2", "gone"), at("gone", "gpt-a")]) {
		assert.equal(choose({ running, list: list([at("t2", "gpt-a")], { "web-search": wrong }) }), "chosen_model");
	}
	assert.deepEqual(choose({ running, list: list([], { counsel: at("t3", "gpt-c") }) }), at("t2", "gpt-a"));
});

test("the name of an account counts as in the list: only without a picked account, and only when it is the only one", () => {
	assert.deepEqual(choose({ list: list([at(" work ", "gpt-a")]) }), at("t2", "gpt-a"));
	assert.equal(choose({ list: list([{ ...at("Work", "gpt-a"), account: "Work" }]) }), "no_model");
	assert.equal(choose({ rows: [...ROWS, row("t4", "WORK", "gpt-a")], list: list([at("work", "gpt-a")]) }), "no_model");
});

test("nothing is made up when no model fits", () => {
	assert.equal(choose({}), "no_model");
	assert.equal(choose({ running: [at("t2", "chat-latest")] }), "no_model");
	assert.equal(choose({ openai: new Set(), running: [at("t2", "gpt-a")] }), "no_model");
});

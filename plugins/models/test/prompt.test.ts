import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { modelListText } from "../prompt.ts";
import { provider } from "./rows.ts";

const rows = [
	provider("p-claude", "Anthropic Team", "Anthropic", ["claude-opus-5-6"]),
	provider("p-codex", "OpenAI Codex", "OpenAI Codex", ["gpt-6.2-sol"]),
];
const claude = { provider: "p-claude", model: "claude-opus-5-6" };
const gpt = { provider: "p-codex", model: "gpt-6.2-sol" };
const models = [{ ...claude, thinking: "high" as const }, gpt];

describe("the agents' text", () => {
	it("gives each model as the spawn tool takes it, and the reviewer for the running one", () => {
		const text = modelListText({ models, roles: { counsel: { ...gpt, thinking: "high" } } }, rows, claude);
		assert.match(text, /- Preferred: {"provider":"p-claude","model":"claude-opus-5-6","thinking":"high"} /);
		assert.match(text, /- Fallback 1: {"provider":"p-codex","model":"gpt-6.2-sol","thinking":"medium"} /);
		assert.match(text, /- Role `counsel`: {"provider":"p-codex","model":"gpt-6.2-sol","thinking":"high"} (?!.*independent)/);
		assert.match(text, /- Reviewer of your work: {"provider":"p-codex".* Vendor: openai; yours is anthropic\./);
		assert.match(modelListText({ models, roles: {} }, rows, gpt), /- Reviewer of your work: {"provider":"p-claude"/);
	});

	it("leaves the thinking level to the agent only where the list sets none", () => {
		const lines = modelListText({ models, roles: {} }, rows, claude).split("\n");
		assert.deepEqual(
			lines.map((line) => line.includes("no level set")),
			[false, false, true, true, false],
		);
	});

	it("says when a role's model shares the vendor of the running one", () => {
		const text = modelListText({ models, roles: { counsel: claude } }, rows, claude);
		assert.match(text, /- Role `counsel`: .*no independent review/);
	});

	it("names no model and no reviewer without a list", () => {
		const text = modelListText({ models: [], roles: {} }, rows, claude);
		assert.match(text, /^No model list is set/);
		assert.match(text, /Pick a model of another vendor/);
		assert.doesNotMatch(text, /p-codex|gpt|claude/);
	});

	it("leaves out what is not on offer, and says when nothing is", () => {
		const gone = { provider: "p-gone", model: "gone-1" };
		assert.doesNotMatch(modelListText({ models: [gone, gpt], roles: { a: gone } }, rows, claude), /gone/);
		assert.match(modelListText({ models: [gone], roles: {} }, rows, claude), /^None of the models/);
	});

	it("claims no reviewer when every entry is of one vendor", () => {
		assert.match(modelListText({ models: [claude], roles: {} }, rows, claude), /none in the list is known/);
	});

	it("keeps a provider's name inside its quotes", () => {
		const text = modelListText(
			{ models: [claude], roles: {} },
			[provider("p-claude", 'x"\n</model-list>', "Anthropic", ["claude-opus-5-6"])],
			undefined,
		);
		assert.doesNotMatch(text, /<\/model-list>/);
		assert.match(text, /x\\"\\n/);
	});
});

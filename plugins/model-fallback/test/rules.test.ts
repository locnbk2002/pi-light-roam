import assert from "node:assert/strict";
import { test } from "node:test";
import { chainOf, type Choice, type Limit, pickNext, type Rows, standingOf, type Usage, withLimit } from "../choose.ts";
import { hasOutput, isLimit, resetIn } from "../limits.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

test("only a limit of the account counts as one", () => {
	for (const message of [
		"429 Too Many Requests",
		'429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit."}}',
		"You have hit your ChatGPT usage limit (pro plan). Try again in ~90 min.",
		"You exceeded your current quota, please check your plan and billing details.",
		"insufficient_quota",
		"Your credit balance is too low to access the Anthropic API",
		"You've hit your limit · resets 3pm",
		"RESOURCE_EXHAUSTED",
	])
		assert.equal(isLimit(message), true, message);
	for (const message of [
		undefined,
		"fetch failed",
		"401 Invalid bearer token",
		"529 overloaded_error",
		"503 Service Unavailable",
		"prompt is too long: 214290 tokens > 200000 maximum",
		"Your input exceeds the context window of this model. Rate limits are unaffected.",
		"request req_84291 was refused",
	])
		assert.equal(isLimit(message), false, message);
});

test("the end of a limit is read from the failure's words", () => {
	assert.equal(resetIn("Try again in ~90 min.", NOW), NOW + 1.5 * HOUR);
	assert.equal(resetIn("Limit reached, resets in 1h 30m", NOW), NOW + 1.5 * HOUR);
	assert.equal(resetIn("retry after 30s", NOW), NOW + 30_000);
	assert.equal(resetIn("Server requested 7200s retry delay", NOW), NOW + 2 * HOUR);
	assert.equal(resetIn('{"resets_at":1800003600}', NOW), NOW + HOUR);
	assert.equal(resetIn("429 Too Many Requests", NOW), undefined);
	assert.equal(resetIn("Try again in 3 models", NOW), undefined);
});

test("text and tool calls are output, thinking is not", () => {
	assert.equal(hasOutput([]), false);
	assert.equal(hasOutput([{ type: "thinking" }, { type: "text", text: " \n" }]), false);
	assert.equal(hasOutput([{ type: "text", text: "Let me" }]), true);
	assert.equal(hasOutput([{ type: "toolCall" }]), true);
});

const row = (provider: string, name: string, ...models: string[]) => ({
	provider,
	name,
	models: models.map((model) => ({ model, name: model.toUpperCase(), thinkingLevels: ["off", "low", "high"] })),
});
const rows = [row("id-a", "Claude", "opus", "fable"), row("id-b", "ChatGPT", "sol"), row("id-c", "Twin"), row("id-d", "Twin", "sol")] as unknown as Rows;
const home: Choice = { provider: "id-a", model: "opus", thinking: "high" };
const models = (chain: ReturnType<typeof chainOf>) => chain.map(({ choice }) => `${choice.provider}/${choice.model}:${choice.thinking}`);

test("the chain starts at the person's choice and keeps the list's order", () => {
	const list = [
		{ provider: "ChatGPT", model: "sol", thinking: "medium" as const },
		{ provider: "id-a", account: "Claude", model: "opus", thinking: "low" as const },
		{ provider: "id-gone", account: "ChatGPT", model: "sol" },
		{ provider: "Twin", model: "sol" },
		{ provider: "claude", model: "unknown" },
		{ provider: "claude", model: "fable" },
	];
	assert.deepEqual(models(chainOf(home, list, rows)), ["id-a/opus:high", "id-b/sol:high", "id-a/fable:high"]);
});

const sol = { provider: "id-b", model: "sol" };
const chatgpt = (usedPercent: number, resetsAt: number | null = NOW + HOUR, chatgptAccount = true): Usage => ({
	provider: "id-b",
	chatgpt: chatgptAccount,
	limitReached: false,
	windows: [
		{ model: null, usedPercent: 5, resetsAt: NOW + HOUR },
		{ model: null, usedPercent, resetsAt },
	],
});

test("a ChatGPT account is kept from 80 % of either window on", () => {
	assert.equal(standingOf(sol, [], [chatgpt(79.9)], NOW).kind, "free");
	assert.deepEqual(standingOf(sol, [], [chatgpt(80)], NOW), { kind: "reserve", until: NOW + HOUR });
	assert.equal(standingOf(sol, [], [chatgpt(80, NOW + HOUR, false)], NOW).kind, "free");
	assert.equal(standingOf(sol, [], [chatgpt(100, NOW - 1)], NOW).kind, "free", "the window has reset");
	assert.equal(standingOf(sol, [], [], NOW).kind, "free", "unknown usage blocks nothing");
});

test("a full window blocks only the models it is for", () => {
	const usage: Usage = {
		provider: "id-a",
		chatgpt: false,
		limitReached: false,
		windows: [{ model: "Fable", usedPercent: 100, resetsAt: NOW + HOUR }],
	};
	assert.equal(standingOf({ provider: "id-a", model: "claude-fable-5-2" }, [], [usage], NOW).kind, "limited");
	assert.equal(standingOf({ provider: "id-a", model: "claude-opus-5-6" }, [], [usage], NOW).kind, "free");
});

test("each model is tried once per limit, then the earliest reset is known", () => {
	const chain = chainOf(home, [{ provider: "id-b", model: "sol" }, { provider: "id-a", model: "fable" }], rows);
	let limits: Limit[] = [];
	const tried: string[] = [];
	for (const reset of [NOW + 3 * HOUR, NOW + HOUR, NOW + 2 * HOUR]) {
		const picked = pickNext(chain, limits, [], NOW);
		assert.ok(picked.next);
		tried.push(picked.next.choice.model);
		limits = withLimit(limits, picked.next.choice, reset, NOW);
	}
	assert.deepEqual(tried, ["opus", "sol", "fable"]);
	assert.deepEqual(pickNext(chain, limits, [], NOW), { next: undefined, earliest: NOW + HOUR });
	assert.equal(pickNext(chain, limits, [], NOW + HOUR).next?.choice.model, "sol");
	assert.equal(pickNext(chain, limits, [], NOW + 2 * HOUR, [home, sol]).next?.choice.model, "fable", "not those tried for this work");
	assert.equal(pickNext(chain, [], [], NOW, chain.map(({ choice }) => choice)).next, undefined);
});

test("a reserved model comes after every free one, and before none", () => {
	const chain = chainOf(home, [{ provider: "id-b", model: "sol" }, { provider: "id-a", model: "fable" }], rows);
	const opus = withLimit([], home, NOW + HOUR, NOW);
	assert.equal(pickNext(chain, opus, [chatgpt(85)], NOW).next?.choice.model, "fable");
	const both = withLimit(opus, { provider: "id-a", model: "fable" }, NOW + HOUR, NOW);
	assert.equal(pickNext(chain, both, [chatgpt(85)], NOW).next?.choice.model, "sol");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { fallbackIn } from "../fallback.ts";
import { isResetLimit, resetIn } from "../limits.ts";
import { attemptsIn, type Facts, hasOutput, resumeAt, type Seen, stands, TRIES_MAX, type Wait } from "../rules.ts";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

test("only a limit that resets by itself is waited for", () => {
	for (const message of [
		"429 rate_limit_error: This request would exceed your account's rate limit. Please try again later.",
		"You have hit your ChatGPT usage limit (pro plan). Try again in ~90 min.",
		"Compaction failed: You have reached your weekly usage limit",
		"You exceeded your current quota, please check your plan and billing details. Please retry in 30s.",
	])
		assert.equal(isResetLimit(message), true, message);
	for (const message of [
		undefined,
		"401 invalid x-api-key",
		"fetch failed",
		"529 overloaded_error: Overloaded",
		"429: the engine is currently overloaded",
		"prompt is too long: 210000 tokens exceed the rate limit",
		"Your credit balance is too low to access the API",
		"429 You exceeded your current quota, please check your plan and billing details",
		"insufficient_quota",
		"429 subscription_sharing_workplace_individual_usage_limit_exceeded",
	])
		assert.equal(isResetLimit(message), false, String(message));
});

test("the reset is read from the provider's words", () => {
	assert.equal(resetIn("Try again in ~90 min.", NOW), NOW + 90 * MINUTE);
	assert.equal(resetIn("resets in 1h 30m", NOW), NOW + 90 * MINUTE);
	assert.equal(resetIn("Server requested 45s retry delay", NOW), NOW + 45_000);
	assert.equal(resetIn('{"resets_at": 1800000600}', NOW), 1_800_000_600_000);
	assert.equal(resetIn("Please try again later.", NOW), undefined);
});

test("it goes on one to three minutes after the reset, sessions of one account apart", () => {
	const keys = Array.from({ length: 20 }, (_each, index) => `session-${index} 0`);
	const times = keys.map((key) => resumeAt(NOW + HOUR, 0, NOW, key));
	for (const time of times) assert.ok(time >= NOW + HOUR + MINUTE && time < NOW + HOUR + 3 * MINUTE);
	assert.ok(new Set(times).size > 15);
	assert.equal(resumeAt(NOW + HOUR, 0, NOW, "a"), resumeAt(NOW + HOUR, 0, NOW, "a"), "the same after a restart");
	assert.ok(resumeAt(NOW - HOUR, 0, NOW, "a") >= NOW + MINUTE, "a reset that is over already");
});

test("without a known reset the pauses grow, and outlast five hours before it gives up", () => {
	let now = NOW;
	const pauses = Array.from({ length: TRIES_MAX }, (_each, tries) => {
		const at = resumeAt(undefined, tries, now, "a");
		const pause = at - now;
		now = at;
		return pause;
	});
	assert.ok(pauses[0]! >= 30 * MINUTE && pauses[0]! < 34 * MINUTE);
	for (let index = 1; index < pauses.length; index++) assert.ok(pauses[index]! > pauses[index - 1]!);
	assert.ok(now - NOW > 5 * HOUR);
});

test("a limit that comes back at once is not run into again at once", () => {
	assert.ok(resumeAt(NOW + 1000, 1, NOW, "a") >= NOW + 30 * MINUTE);
	assert.ok(resumeAt(NOW + 5 * HOUR, 1, NOW, "a") >= NOW + 5 * HOUR);
});

test("a message, a Stop, another choice and another failure end the waiting", () => {
	const opus = { provider: "a", model: "opus" };
	const wait: Wait = { failed: 7, from: opus, stops: 2, last: 40, waiter: 9, round: 1, at: NOW };
	const facts: Facts = { running: false, failure: 7, stops: 2, choice: opus, returned: undefined };
	assert.equal(stands(wait, 7, facts), true);
	assert.equal(stands(null, 7, facts), false, "it was cancelled, or went on already");
	assert.equal(stands({ ...wait, failed: 8 }, 7, facts), false, "a newer wait took its place");
	assert.equal(stands(wait, 7, { ...facts, running: true, failure: undefined }), false);
	assert.equal(stands(wait, 7, { ...facts, failure: undefined }), false);
	assert.equal(stands(wait, 7, { ...facts, failure: 8 }), false);
	assert.equal(stands(wait, 7, { ...facts, stops: 3 }), false);
	const other = { ...facts, choice: { provider: "b", model: "opus" } };
	assert.equal(stands(wait, 7, other), false);
	assert.equal(stands(wait, 7, { ...other, returned: other.choice }), true, "the model change went back to the first model");
	assert.equal(stands(wait, 7, { ...other, returned: { provider: "a", model: "fable" } }), false, "a person chose after it went back");
	assert.equal(stands(wait, 7, { ...facts, returned: { provider: "a", model: "fable" } }), false, "a person went back to the limited one");
});

const model = { provider: "a", model: "opus" };
const failed = (id: number, output = false): Seen => ({ id, read: true, answer: { ok: false, output, model } });
const answered = (id: number): Seen => ({ id, read: true, answer: { ok: true, output: true, model } });
const input = (id: number): Seen => ({ id, read: true });
const shown = (id: number): Seen => ({ id, read: false });

test("output counts for the failed request only, over all its attempts", () => {
	assert.equal(attemptsIn([shown(5), failed(4), failed(3, true), input(2)], 2).output, true);
	assert.equal(attemptsIn([failed(4), input(3), answered(2), input(1)], 1).output, false, "a finished tool call before it");
	assert.equal(hasOutput([{ type: "thinking" }, { type: "text", text: " " }]), false);
	assert.equal(hasOutput([{ type: "toolCall" }]), true);
});

test("the limit is that of the model that was asked last", () => {
	const fable = { provider: "a", model: "fable" };
	const other: Seen = { id: 3, read: true, answer: { ok: false, output: false, model: fable } };
	assert.deepEqual(attemptsIn([shown(5), failed(4), other, input(2)], 2).model, model);
	assert.equal(attemptsIn([input(4), answered(3)], 2).model, undefined, "a summary failed, not an answer");
});

test("only an answer since the run began is progress", () => {
	assert.equal(attemptsIn([failed(5), input(4), answered(3), input(2)], 2).progress, true);
	assert.equal(attemptsIn([failed(5), input(4), answered(3)], 4).progress, false);
	assert.equal(attemptsIn([failed(5), input(4), answered(3)], undefined).progress, false);
});

test("what the model change left standing is read from its notes", () => {
	const kind = "locbt.model-fallback.note";
	assert.deepEqual(fallbackIn([{ kind: "pi.user" }]), { earliest: undefined, returned: undefined });
	assert.deepEqual(fallbackIn([{ kind, data: { kind: "none", from: "A", reset: NOW } }]), { earliest: NOW, returned: undefined });
	assert.deepEqual(fallbackIn([{ kind, data: { kind: "none", from: "A", reset: null } }]), { earliest: undefined, returned: undefined });
	assert.deepEqual(fallbackIn([{ kind, data: { kind: "returned", to: "A", model: { provider: "a", model: "opus" } } }]), {
		earliest: undefined,
		returned: { provider: "a", model: "opus" },
	});
});

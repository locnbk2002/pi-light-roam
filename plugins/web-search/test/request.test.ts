// One request without a server: what it leaves out, and how it ends when nobody answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { search, type SearchModel, type Send } from "../request.ts";

const model = (more = {}) => ({ id: "gpt", api: "openai-responses", reasoning: true, ...more }) as SearchModel;
const ended = (stopReason: string, errorMessage?: string) =>
	({ stopReason, errorMessage, usage: { totalTokens: 7 } }) as unknown as AssistantMessage;
/** Waits as Pi's request code does: until the signal, and then answers with an error of its own. */
const never: Send = (_context, { signal }) =>
	new Promise((resolve) => signal!.addEventListener("abort", () => resolve(ended("aborted", "Request was aborted"))));

/** The payload that goes out when Pi made `usual`. */
async function payload(of: SearchModel, usual: object) {
	let sent: unknown;
	await search(
		"q",
		of,
		async (_context, { onPayload }) => {
			sent = await onPayload!(usual, of);
			return ended("error", "");
		},
		1_000,
	);
	return sent as Record<string, unknown>;
}

test("nothing of what Pi would send stays but the limit of the length, where OpenAI takes one", async () => {
	const usual = {
		input: ["the conversation"],
		tools: ["another tool"],
		prompt_cache_key: "session",
		metadata: {},
		max_output_tokens: 8_000,
	};
	const sent = await payload(model(), usual);
	assert.equal(sent.max_output_tokens, 8_000);
	assert.ok(!JSON.stringify(sent).includes("the conversation") && !JSON.stringify(sent).includes("another tool"));
	assert.ok(!("prompt_cache_key" in sent) && !("metadata" in sent));
	assert.ok(!("max_output_tokens" in (await payload(model(), {}))));
});

test("the effort is low, or the lowest the model has", async () => {
	const effort = async (more: object) => (await payload(model(more), {})).reasoning;
	assert.deepEqual(await effort({}), { effort: "low" });
	assert.deepEqual(await effort({ thinkingLevelMap: { off: null, minimal: null, low: null } }), { effort: "medium" });
	assert.equal(await effort({ reasoning: false }), undefined);
});

test("a search ends at its time limit, and what it used is told", async () => {
	assert.deepEqual(await search("q", model(), never, 20), { usage: { totalTokens: 7 }, failure: "timeout" });
});

test("a Stop ends it as a Stop, also before it began", async () => {
	const stop = new AbortController();
	const running = search("q", model(), never, 10_000, stop.signal);
	stop.abort(new Error("stopped"));
	await assert.rejects(running, /stopped/);
	await assert.rejects(
		search("q", model(), () => assert.fail("sent"), 10_000, stop.signal),
		/stopped/,
	);
});

test("an error before the request is a failure like any other", async () => {
	const told = async (words: string) =>
		search(
			"q",
			model(),
			async () => {
				throw new Error(words);
			},
			1_000,
		);
	assert.deepEqual(await told("No API key for provider: openai"), { failure: "not_connected" });
	assert.deepEqual(await told("fetch failed"), { failure: "network" });
});

// The section when Pi Roam doesn't answer as it should: a request goes on in time, and never with a value that may be old.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ModelListKind, ModelListValue } from "../contract.ts";
import { LOOKUP_MS, type Offers } from "../lookup.ts";
import { modelListSection } from "../section.ts";
import { provider } from "./rows.ts";

const STUDIO = provider("p-studio", "studio", "Studio", ["claude-test"]);
const WORKSHOP = provider("p-workshop", "workshop", "Workshop", ["gpt-test"]);
const LIST: ModelListValue = {
	models: [
		{ provider: "studio", model: "claude-test" },
		{ provider: "workshop", model: "gpt-test" },
	],
	roles: {},
};

/** A value that can be watched, as a reference's member is. */
function watchable<T>(now: () => T) {
	return {
		get value() {
			return now();
		},
		watch: async () => ({ value: now(), closed: new Promise(() => {}), start: () => {}, stop: async () => {} }),
	};
}

/** Pi Roam's list for the agents, in the parts the section reads. */
function offers(list: (context: Context) => Promise<readonly ProviderRows[]>, complete: () => boolean = () => true) {
	return {
		complete: watchable(complete),
		list: (_query: object, context: Context) => list(context),
	} as unknown as Offers;
}

/** A held list of value `value`. */
function held(value: ModelListValue, state = "live") {
	const read = { models: watchable(() => value.models), roles: watchable(() => value.roles) };
	const ref = { state: watchable(() => ({ kind: state })), granted: new Set(["read"]), ...read };
	return [{ ref }] as unknown as readonly HeldThing<typeof ModelListKind>[];
}

/** The section's text for an agent on `claude-test`. */
function render(things: ReturnType<typeof held>, from: Offers | undefined, context = BACKGROUND_CONTEXT) {
	const section = modelListSection(things, () => from, () => false);
	const input = { agent: { model: { provider: "p-studio", modelId: "claude-test" } }, conversationId: 1, shown: {} };
	return section.render(input as never, context);
}

const UNCHECKED = /can't be checked right now/;

describe("the section", () => {
	it("gives the models when they are confirmed", async () => {
		assert.match((await render(held(LIST), offers(async () => [STUDIO, WORKSHOP])))!, /gpt-test/);
	});

	it("gives no value when the lookup fails", async () => {
		const text = await render(held(LIST), offers(async () => Promise.reject(new Error("gone"))));
		assert.match(text!, UNCHECKED);
		assert.doesNotMatch(text!, /-test/);
		assert.match((await render(held(LIST), undefined))!, UNCHECKED);
	});

	it("goes on without a lookup that hangs, and ends it", async () => {
		let asked: Context | undefined;
		const from = offers((context) => {
			asked = context;
			return new Promise(() => {});
		});
		const started = performance.now();
		assert.match((await render(held(LIST), from))!, UNCHECKED);
		assert.ok(performance.now() - started < LOOKUP_MS + 500);
		assert.equal(asked?.abortSignal?.aborted, true);
	});

	it("stops at once with its request", async () => {
		const stop = new AbortController();
		const rendering = render(
			held(LIST),
			offers(() => new Promise(() => {})),
			withAbortSignal(stop.signal, BACKGROUND_CONTEXT),
		);
		stop.abort(new Error("stopped"));
		const started = performance.now();
		await assert.rejects(async () => rendering, /stopped/);
		assert.ok(performance.now() - started < LOOKUP_MS / 2);
	});

	it("gives no value while a provider loads, also when another went meanwhile", async () => {
		// Pi Roam takes a removed provider out at once, but says the list is complete only when every other one is in.
		const loading = await render(held(LIST), offers(async () => [STUDIO], () => false));
		assert.match(loading!, UNCHECKED);
		assert.doesNotMatch(loading!, /-test/);
		let complete = true;
		const during = offers(async () => {
			complete = false;
			return [STUDIO];
		}, () => complete);
		assert.match((await render(held(LIST), during))!, UNCHECKED);
	});

	it("asks for nothing when the list is empty, and gives no value while the list itself is away", async () => {
		const never = offers(async () => assert.fail("asked"));
		assert.match((await render(held({ models: [], roles: {} }), never))!, /^No model list is set/);
		assert.match((await render([], never))!, /^No model list is set/);
		assert.match((await render(held(LIST, "failed"), never))!, UNCHECKED);
	});
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelEntry } from "../contract.ts";
import { offerOf, onOffer, reviewerFor } from "../offered.ts";
import type { Vendor } from "../vendor.ts";
import { provider } from "./rows.ts";

// As Pi Roam lists them: the nearest place's last.
const rows = [
	provider("p-far", "Anthropic", "Anthropic", ["claude-opus-5-6", "claude-old"]),
	provider("p-team", "Anthropic Team", "Anthropic", ["claude-opus-5-6"]),
	provider("p-codex", "OpenAI Codex", "OpenAI Codex", ["gpt-6.2-sol"]),
];

/** The provider and model `entry` finds, or why not. */
function found(entry: ModelEntry) {
	const offer = offerOf(entry, rows);
	return offer.kind === "offered" ? `${offer.model.choice.provider}/${offer.model.choice.model}` : offer.kind;
}

describe("a provider named in the file", () => {
	const model = "claude-opus-5-6";

	it("is the account with that id or that name, however its case and outer spaces are written", () => {
		assert.equal(found({ provider: "p-far", model }), "p-far/claude-opus-5-6");
		assert.equal(found({ provider: "Anthropic Team", model }), "p-team/claude-opus-5-6");
		assert.equal(found({ provider: " anthropic team ", model }), "p-team/claude-opus-5-6");
	});

	it("is no account when the entry gives only its type or built-in name", () => {
		const mine = [provider("p-one", "Work", "OpenAI Codex", ["gpt-6.2-sol"])];
		for (const type of ["openai-codex", "OpenAI Codex"])
			assert.deepEqual(offerOf({ provider: type, model: "gpt-6.2-sol" }, mine), { kind: "no-name", provider: type });
		// Unless an account is really called that.
		assert.equal(found({ provider: "anthropic", model }), "p-far/claude-opus-5-6");
	});

	it("is not guessed when several accounts have the name, also when only one has the model", () => {
		const twins = [provider("p-one", "Work", "Anthropic", [model]), provider("p-two", "work", "Anthropic", ["claude-old"])];
		const entry = { provider: "Work", model };
		assert.deepEqual(offerOf(entry, twins), { kind: "shared-name", provider: "Work" });
		assert.deepEqual(onOffer([entry], twins), []);
		const byId = offerOf({ provider: "p-one", model }, twins);
		assert.equal(byId.kind === "offered" && byId.model.choice.provider, "p-one");
	});
});

describe("a provider picked in Settings", () => {
	it("is only ever that one, also when another has its name now", () => {
		const entry = { provider: "p-gone", account: "Anthropic Team", model: "claude-opus-5-6" };
		assert.deepEqual(offerOf(entry, rows), { kind: "no-provider", provider: "Anthropic Team" });
		assert.equal(found({ ...entry, provider: "p-team", account: "Renamed since" }), "p-team/claude-opus-5-6");
		assert.equal(found({ ...entry, provider: "Anthropic Team" }), "no-provider");
		const twins = [provider("p-one", "Work", "Anthropic", ["m"]), provider("p-two", "Work", "Anthropic", ["m"])];
		const offer = offerOf({ provider: "p-one", account: "Work", model: "m" }, twins);
		assert.equal(offer.kind === "offered" && offer.model.choice.provider, "p-one");
	});
});

describe("an entry not on offer", () => {
	it("says whether the provider or the model is missing", () => {
		assert.deepEqual(offerOf({ provider: "p-gone", account: "My account", model: "x" }, rows), {
			kind: "no-provider",
			provider: "My account",
		});
		assert.deepEqual(offerOf({ provider: "p-codex", model: "gpt-1" }, rows), {
			kind: "no-model",
			provider: "OpenAI Codex",
		});
	});

	it("is skipped, and a model two entries name counts once", () => {
		const models = onOffer(
			[
				{ provider: "p-gone", model: "x" },
				{ provider: "p-team", model: "claude-opus-5-6" },
				{ provider: "Anthropic Team", model: "claude-opus-5-6", thinking: "low" },
				{ provider: "p-codex", model: "gpt-6.2-sol" },
			],
			rows,
		);
		assert.deepEqual(models.map(({ choice }) => choice.model), ["claude-opus-5-6", "gpt-6.2-sol"]);
	});
});

it("runs at the entry's level, or the nearest the model has", () => {
	const level = (thinking: ModelEntry["thinking"], of = rows) => {
		const offer = offerOf({ provider: "p-codex", model: "gpt-6.2-sol", ...(thinking && { thinking }) }, of);
		return offer.kind === "offered" ? offer.model.choice.thinking : offer.kind;
	};
	assert.deepEqual([level(undefined), level("minimal"), level("max")], ["medium", "low", "high"]);
	assert.equal(level("high", [provider("p-codex", "C", "OpenAI Codex", ["gpt-6.2-sol"], ["off"])]), "off");
});

describe("the reviewer", () => {
	const gateway = provider("p-router", "OpenRouter", "OpenRouter", ["openrouter/auto", "meta-llama/llama-4"]);
	const reviewer = (author: Vendor | undefined, ...models: [provider: string, model: string][]) =>
		reviewerFor(
			author,
			onOffer(models.map(([provider, model]) => ({ provider, model })), [...rows, gateway]),
		)?.choice.model;

	it("is the first entry of another vendor than the running model's", () => {
		const models: [string, string][] = [["p-team", "claude-opus-5-6"], ["p-far", "claude-old"], ["p-codex", "gpt-6.2-sol"]];
		assert.equal(reviewer("anthropic", ...models), "gpt-6.2-sol");
		assert.equal(reviewer("openai", ...models), "claude-opus-5-6");
	});

	it("is never a model whose vendor only its provider could tell", () => {
		assert.equal(reviewer("anthropic", ["p-router", "openrouter/auto"]), undefined);
		assert.equal(reviewer("anthropic", ["p-router", "openrouter/auto"], ["p-router", "meta-llama/llama-4"]), "meta-llama/llama-4");
	});

	it("is nobody for a running model of unknown vendor", () => {
		assert.equal(reviewer(undefined, ["p-codex", "gpt-6.2-sol"]), undefined);
	});
});

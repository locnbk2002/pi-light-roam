import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelEntry } from "../contract.ts";
import { offerOf, onOffer, reviewerFor, vendorAmong } from "../offered.ts";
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

describe("an entry's provider", () => {
	it("is found by id, then by its name, then as any account of its type, the nearest first", () => {
		const model = "claude-opus-5-6";
		assert.equal(found({ provider: "p-far", model }), "p-far/claude-opus-5-6");
		assert.equal(found({ provider: "anthropic team", model }), "p-team/claude-opus-5-6");
		assert.equal(found({ provider: "Anthropic", model }), "p-far/claude-opus-5-6");
		assert.equal(found({ provider: "openai-codex", model: "gpt-6.2-sol" }), "p-codex/gpt-6.2-sol");
		const mine = [provider("p-one", "Work", "Anthropic", [model]), provider("p-two", "Mine", "Anthropic", [model])];
		const offer = offerOf({ provider: "anthropic", model }, mine);
		assert.equal(offer.kind === "offered" && offer.model.choice.provider, "p-two");
	});

	it("connected again under its saved name is found, and never replaced by another account", () => {
		const entry = { provider: "p-gone", model: "claude-opus-5-6" };
		assert.equal(found({ ...entry, account: "Anthropic Team" }), "p-team/claude-opus-5-6");
		assert.equal(found({ ...entry, account: "Anthropic Max" }), "no-provider");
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
	const models = onOffer(
		[
			{ provider: "p-team", model: "claude-opus-5-6" },
			{ provider: "p-far", model: "claude-old" },
			{ provider: "p-codex", model: "gpt-6.2-sol" },
		],
		rows,
	);
	const reviewer = (id: string, model: string) => reviewerFor(vendorAmong(rows, id, model), models)?.choice.model;

	it("is the first entry of another vendor than the running model's", () => {
		assert.equal(reviewer("p-team", "claude-opus-5-6"), "gpt-6.2-sol");
		assert.equal(reviewer("p-codex", "gpt-6.2-sol"), "claude-opus-5-6");
	});

	it("is nobody when only the same vendor is left, or the running model's provider is unknown", () => {
		assert.equal(reviewerFor(vendorAmong(rows, "p-far", "claude-old"), models.slice(0, 2)), undefined);
		assert.equal(reviewer("p-gone", "claude-opus-5-6"), undefined);
	});
});

// A model list held against the models on offer: which entry is which model of which provider, and why an entry is
// skipped. Used by the prompt section and by the Settings page, so both say the same. Pure.

import { THINKING_LEVELS, type ModelChoice, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ModelInfo, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { ModelEntry } from "./contract.ts";
import { differentVendors, type Vendor, vendorOf } from "./vendor.ts";

/** The level that agents are shown for an automatic entry, to start from: Pi Roam's own for a new choice. */
export const DEFAULT_THINKING: ThinkingLevel = "medium";

/**
 * A model on offer: the choice to start it with, whether a person set its thinking level, the levels it has, its names as
 * people read them, and its vendor.
 */
export type OfferedModel = {
	readonly choice: ModelChoice;
	readonly levelSet: boolean;
	readonly levels: readonly ThinkingLevel[];
	readonly name: string;
	readonly account: string;
	readonly vendor: Vendor | undefined;
};

/**
 * An entry on offer, or why it is skipped: the provider picked in Settings is gone; no account has the name the file
 * gives, or several have it; or the provider lacks the model.
 */
export type EntryOffer =
	| { readonly kind: "offered"; readonly model: OfferedModel }
	| { readonly kind: "no-provider" | "no-name" | "shared-name" | "no-model"; readonly provider: string };

/**
 * Entry `entry` among `rows` (Pi Roam's list for some agents). One picked in Settings (it has an `account`) is the
 * provider with that id and no other. One from the file names an account by its id or its name here, never by its type,
 * and isn't guessed when several have that name.
 */
export function offerOf(entry: ModelEntry, rows: readonly ProviderRows[]): EntryOffer {
	const { provider, account } = entry;
	const byId = rows.find((row) => row.provider === provider);
	if (byId === undefined && account !== undefined) return { kind: "no-provider", provider: account };
	const named = byId === undefined ? rows.filter((row) => folded(row.name) === folded(provider)) : [byId];
	const [row] = named;
	if (row === undefined) return { kind: "no-name", provider };
	if (named.length > 1) return { kind: "shared-name", provider };
	const info = row.models.find(({ model }) => model === entry.model);
	return info === undefined
		? { kind: "no-model", provider: row.name }
		: { kind: "offered", model: offered(row, info, entry.thinking) };
}

/** The models of `entries` on offer among `rows`, in order, each once. */
export function onOffer(entries: readonly ModelEntry[], rows: readonly ProviderRows[]): OfferedModel[] {
	const models: OfferedModel[] = [];
	for (const entry of entries) {
		const offer = offerOf(entry, rows);
		if (offer.kind === "offered" && !models.some((model) => sameModel(model.choice, offer.model.choice)))
			models.push(offer.model);
	}
	return models;
}

/** The model of `models` that reviews work of a model by `author`: the first known to be another vendor's. */
export function reviewerFor(
	author: Vendor | undefined,
	models: readonly OfferedModel[],
): OfferedModel | undefined {
	return models.find(({ vendor }) => differentVendors(author, vendor));
}

/** Whether two choices name one model of one provider. */
function sameModel(a: ModelChoice, b: ModelChoice): boolean {
	return a.provider === b.provider && a.model === b.model;
}

/** A provider's name as names are compared. */
function folded(name: string): string {
	return name.trim().toLowerCase();
}

/** Model `info` of `row` at the level `thinking` (none: the default) runs at there. */
function offered(row: ProviderRows, info: ModelInfo, thinking: ThinkingLevel | undefined): OfferedModel {
	const level = levelRunAt(thinking ?? DEFAULT_THINKING, info.thinkingLevels);
	return {
		choice: { provider: row.provider, model: info.model, thinking: level },
		levelSet: thinking !== undefined,
		levels: info.thinkingLevels,
		name: info.name,
		account: row.name,
		vendor: vendorOf(info.model),
	};
}

/** The level a choice of `level` runs at among `levels`, by Pi Roam's rule: the next higher one, else the highest. */
function levelRunAt(level: ThinkingLevel, levels: readonly ThinkingLevel[]): ThinkingLevel {
	const asked = THINKING_LEVELS.indexOf(level);
	return levels.find((each) => THINKING_LEVELS.indexOf(each) >= asked) ?? levels.at(-1) ?? "off";
}

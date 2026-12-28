// A model list held against the models on offer: which entry is which model of which provider, and why an entry is
// skipped. Used by the prompt section and by the Settings page, so both say the same. Pure.

import { THINKING_LEVELS, type ModelChoice, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ModelInfo, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { ModelEntry } from "./contract.ts";
import { differentVendors, providerType, type Vendor, vendorOf } from "./vendor.ts";

/** The level of an entry that names none: Pi Roam's own for a new choice. */
export const DEFAULT_THINKING: ThinkingLevel = "medium";

/**
 * A model on offer: the choice to start it with, whether a person set its thinking level, its names as people read them,
 * and its vendor.
 */
export type OfferedModel = {
	readonly choice: ModelChoice;
	readonly levelSet: boolean;
	readonly name: string;
	readonly account: string;
	readonly vendor: Vendor;
};

/** An entry on offer, or why not: no such provider here, or the provider lacks the model. */
export type EntryOffer =
	| { readonly kind: "offered"; readonly model: OfferedModel }
	| { readonly kind: "no-provider"; readonly provider: string }
	| { readonly kind: "no-model"; readonly provider: string };

/** Entry `entry` among `rows` (Pi Roam's list for some agents, nearest provider last). */
export function offerOf(entry: ModelEntry, rows: readonly ProviderRows[]): EntryOffer {
	const providers = matching(entry, rows);
	const nearest = providers.at(-1);
	if (nearest === undefined) return { kind: "no-provider", provider: entry.account ?? entry.provider };
	for (const row of providers.toReversed()) {
		const info = row.models.find(({ model }) => model === entry.model);
		if (info !== undefined) return { kind: "offered", model: offered(row, info, entry.thinking) };
	}
	return { kind: "no-model", provider: nearest.name };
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

/** The vendor of model `model` of provider `provider`, as `rows` tell it. */
export function vendorAmong(rows: readonly ProviderRows[], provider: string, model: string): Vendor {
	const row = rows.find((each) => each.provider === provider);
	return row === undefined ? { name: undefined, word: "" } : vendorOf(model, row.providerName);
}

/** The model of `models` that reviews work of a model by `author`: the first known to be another vendor's. */
export function reviewerFor(author: Vendor, models: readonly OfferedModel[]): OfferedModel | undefined {
	return models.find(({ vendor }) => differentVendors(author, vendor));
}

/** Whether two choices name one model of one provider. */
function sameModel(a: ModelChoice, b: ModelChoice): boolean {
	return a.provider === b.provider && a.model === b.model;
}

/**
 * The rows `entry` names, by the most exact match there is: the provider's id; the name of the account saved with it;
 * a provider's name here; its own name or type, which every account of it shares.
 */
function matching({ provider, account }: ModelEntry, rows: readonly ProviderRows[]): readonly ProviderRows[] {
	const byName = (name: string) => rows.filter((row) => folded(row.name) === folded(name));
	const byId = rows.filter((row) => row.provider === provider);
	if (byId.length > 0) return byId;
	if (account !== undefined) return byName(account);
	const named = byName(provider);
	if (named.length > 0) return named;
	return rows.filter(({ providerName }) =>
		[providerName, providerType(providerName)].some((name) => name !== undefined && folded(name) === folded(provider)),
	);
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
		name: info.name,
		account: row.name,
		vendor: vendorOf(info.model, row.providerName),
	};
}

/** The level a choice of `level` runs at among `levels`, by Pi Roam's rule: the next higher one, else the highest. */
function levelRunAt(level: ThinkingLevel, levels: readonly ThinkingLevel[]): ThinkingLevel {
	const asked = THINKING_LEVELS.indexOf(level);
	return levels.find((each) => THINKING_LEVELS.indexOf(each) >= asked) ?? levels.at(-1) ?? "off";
}

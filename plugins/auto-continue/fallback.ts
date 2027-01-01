// What the plugin `locbt.model-fallback` did after a limit, as its notes in the chat tell (its `contract.ts`). It may be
// missing or switched off; then there are none. It always comes first: this plugin only acts on what it left standing.

import { plugin } from "@earendil-works/pi-roam/v1";
import type { Model } from "./rules.ts";

const NOTE = plugin("locbt.model-fallback").id("note");

export type Done = {
	/** No other model could be used; the first of them all resets then, if that is known. */
	readonly earliest: number | undefined;
	/** The model it went back to, if it did. */
	readonly returned: Model | undefined;
};

/** Reads the notes among `entries`, oldest first. */
export function fallbackIn(entries: readonly { readonly kind: string; readonly data?: unknown }[]): Done {
	const notes = entries.flatMap(({ kind, data }) =>
		kind === NOTE && typeof data === "object" && data !== null ? [data as Readonly<Record<string, unknown>>] : [],
	);
	const earliest = notes.find(({ kind }) => kind === "none")?.reset;
	return {
		earliest: typeof earliest === "number" ? earliest : undefined,
		returned: modelOf(notes.findLast(({ kind }) => kind === "returned")?.model),
	};
}

/** A model in a note, which is any JSON to this plugin. */
function modelOf(value: unknown): Model | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { provider, model } = value as Readonly<Record<string, unknown>>;
	return typeof provider === "string" && typeof model === "string" ? { provider, model } : undefined;
}

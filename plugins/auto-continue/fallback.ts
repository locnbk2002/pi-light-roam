// What the plugin `locbt.model-fallback` did after a limit, as its notes in the chat tell (its `contract.ts`). It may be
// missing or switched off; then there are none. It always comes first: this plugin only acts on what it left standing.

import { plugin } from "@earendil-works/pi-roam/v1";

const NOTE = plugin("locbt.model-fallback").id("note");

export type Done = {
	/** No other model could be used; the first of them all resets then, if that is known. */
	readonly earliest: number | undefined;
	/** Whether it went back to the model that a person had chosen. */
	readonly returned: boolean;
};

/** Reads the notes among `entries`. */
export function fallbackIn(entries: readonly { readonly kind: string; readonly data?: unknown }[]): Done {
	const notes = entries.flatMap(({ kind, data }) =>
		kind === NOTE && typeof data === "object" && data !== null ? [data as Readonly<Record<string, unknown>>] : [],
	);
	const earliest = notes.find(({ kind }) => kind === "none")?.reset;
	return {
		earliest: typeof earliest === "number" ? earliest : undefined,
		returned: notes.some(({ kind }) => kind === "returned"),
	};
}

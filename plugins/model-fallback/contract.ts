// What the page asks a session's worker, and what the chat shows. Data only: every facet imports it.

import { bool, int, method, obj, Session, SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { modelFallbackPlugin } from "./plugin.ts";
import type { Wait } from "./recovery.ts";

/** The button under a failure after which the work did not go on by itself. */
export const Recovery = modelFallbackPlugin.remote("recovery", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Goes on with the model that was offered for the failure `task`; `false`: the conversation went on since. */
		proceed: method(obj({ conversation: ConversationKey, task: int({ min: 0 }) }), bool()),
	},
	// Named like the tick of the session's agent that lets a person choose its model.
	ticks: { configure: { gives: ["proceed"] } },
});

/**
 * A line in the chat. `reset`: when the limit of `from` ends, in ms since 1970, if that is known.
 * - `switched`: the session runs on `to`; `continued`: and its work went on by itself.
 * - `offer`: it did not go on, and a person may let it; `why`: because the failed answer had begun already,
 *   the failure is old, or it was the summary of the conversation that failed.
 * - `none`: no other model can be used now; `reset` is the earliest one known of all.
 * - `returned`: the session is back on `to`; `model` is the same for other plugins, which wait for it (`locbt.auto-continue`).
 */
export type Note =
	| { readonly kind: "switched"; readonly from: string; readonly to: string; readonly reset: number | null; readonly continued: boolean }
	| {
			readonly kind: "offer";
			readonly from: string;
			readonly to: string;
			readonly reset: number | null;
			readonly task: number;
			readonly why: Wait;
	  }
	| { readonly kind: "none"; readonly from: string; readonly reset: number | null }
	| { readonly kind: "returned"; readonly to: string; readonly model?: { readonly provider: string; readonly model: string } };

export const FallbackNote = modelFallbackPlugin.entry<Note>("note");

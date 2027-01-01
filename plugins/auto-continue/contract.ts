// What the page asks a session's worker, what the chat shows, and the question when it gives up. Data only.

import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	obj,
	participant,
	Session,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { autoContinuePlugin } from "./plugin.ts";

/** A conversation that waits after the failure `task`, and when it goes on. */
const Waiting = obj({ conversation: ConversationKey, task: int({ min: 0 }), at: EpochMs });
export type Waiting = Static<typeof Waiting>;

const Which = obj({ conversation: ConversationKey, task: int({ min: 0 }) });

/** The waiting conversations of a session, and the two buttons. `false`: it did not wait any more. */
export const Waits = autoContinuePlugin.remote("waits", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { waits: arr(Waiting) },
	methods: { proceed: method(Which, bool()), cancel: method(Which, bool()) },
	// Named like the ticks of the session's agent: who may write to it may also let it go on.
	ticks: { read: { gives: ["waits"] }, send: { gives: ["read", "proceed", "cancel"] } },
});

/** A line in the chat: `model` reached a limit that ends at `reset`, and the session waits; or it gave up waiting. */
export type Note =
	| { readonly kind: "waits"; readonly model: string; readonly reset: number | null; readonly task: number }
	| { readonly kind: "gave-up"; readonly model: string };

export const WaitNote = autoContinuePlugin.entry<Note>("note");

/** Asked when it gives up, so that the Inbox shows it. The waiting task learns the answer itself. */
export const GaveUp = autoContinuePlugin.request("gave-up", {
	version: 1,
	input: obj({ model: str({ max: 300 }) }),
	answer: obj({ proceed: bool() }),
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	answeredBy: { atLeast: participant },
	title: messages.message("askTitle"),
	describe: ({ model }) => `${model} is still at its usage limit. Continue now?`,
});

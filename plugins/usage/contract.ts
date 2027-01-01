// How much of a session's model accounts is used: what the page shows and what other plugins read. Data only: every
// facet imports it. Another plugin of this repository writes the form down for itself, since this one may be missing or
// switched off; a hold then waits, so bound it with a deadline and go on as with "unknown".
//
//   const usage = await ctx.get(SessionUsage, { session });      // in the session's own worker, or on the server
//   await until(usage.complete, (complete) => complete, limited); // each was read, or failed to be
//   usage.accounts.value.find((account) => account.provider === provider);
//
// Nothing here names a person: no sign-in, no mail address, no account id of the provider, no name of the account.

import {
	arr,
	bool,
	EpochMs,
	method,
	nul,
	num,
	obj,
	oneOf,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { usagePlugin } from "./plugin.ts";

/** One limit of an account. */
export const UsageWindow = obj({
	/** How long it runs: `five-hour` or `week`. */
	window: oneOf("five-hour", "week"),
	/** The model it is for, as the provider calls it ("Fable"); `null`: every model of the account. */
	model: union([str({ max: 100 }), nul()]),
	/** How much of it is used, in percent: 35 is 35 %. It was so at the account's `readAt`. */
	usedPercent: num({ min: 0, max: 100 }),
	/** When it starts again; `null`: not reported. Once that time is over, `usedPercent` says nothing any more. */
	resetsAt: union([EpochMs, nul()]),
});
export type UsageWindow = Static<typeof UsageWindow>;

/**
 * What is known of an account:
 * - `current`: read a few minutes ago at most.
 * - `out-of-date`: older, because it could not be read again since (`why`), or is being read right now. The windows are
 *   those of `readAt`.
 * - `unknown`: nothing could be read (`why`). There are no windows: that is not 0 %.
 * - `no-usage`: this account reports none, such as one with an API key.
 */
export const UsageState = oneOf("current", "out-of-date", "unknown", "no-usage");
export type UsageState = Static<typeof UsageState>;

/**
 * Why the last reading failed:
 * - `sign-in`: the account has no valid sign-in; a person signs in again.
 * - `refused`: the provider refused the request, or asked to wait.
 * - `unreachable`: no answer, or an error of the provider.
 * - `unreadable`: an answer that is not understood, or an account whose usage there is no known way to ask for.
 * - `own-settings`: the provider is set up in Pi Roam with an address of its own, so its sign-in is not sent.
 */
export const UsageFailure = oneOf("sign-in", "refused", "unreachable", "unreadable", "own-settings");
export type UsageFailure = Static<typeof UsageFailure>;

/** One account's usage. */
export const AccountUsage = obj({
	/** Pi Roam's id of the model provider, as in a model choice. */
	provider: ProviderId,
	/** Whose subscription it is; `other` has the state `no-usage`. */
	service: oneOf("claude", "chatgpt", "other"),
	state: UsageState,
	/** `null` while the last reading went well. */
	why: union([UsageFailure, nul()]),
	/** The limits the provider reported, those of the whole account first. One that it did not report is missing. */
	windows: arr(UsageWindow, { max: 20 }),
	/** Whether the provider said at `readAt` that it takes no requests now. Only ChatGPT says so; else `false`. */
	limitReached: bool(),
	/** When the windows were read; `null`: never. */
	readAt: union([EpochMs, nul()]),
});
export type AccountUsage = Static<typeof AccountUsage>;

/**
 * The accounts that the agents of `session` may use, in Pi Roam's order, each with its usage. For the people who may see
 * that session's agent, for its own worker, and for server code. While someone holds it, each account is read again every
 * few minutes, once for all sessions together; no model is asked.
 */
export const SessionUsage = usagePlugin.remote("session-usage", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/**
		 * Whether the accounts are known and each was read lately, or failed to be. It stays so while one is read again as
		 * usual: what is there is a few minutes old at most, or its `state` and `why` say otherwise.
		 */
		complete: bool(),
		/** An account is missing until its first reading ended, well or not. */
		accounts: arr(AccountUsage),
	},
	methods: {
		/**
		 * Reads the accounts again and returns when that is done. One that was read a moment ago, or whose provider asked to
		 * wait, is left as it is.
		 */
		readAgain: method(obj({})),
	},
});

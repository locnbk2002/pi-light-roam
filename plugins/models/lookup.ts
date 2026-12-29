// What is on offer to the session's agents, confirmed for one request. Pi Roam answers from its own server on the same
// machine; when it doesn't in time (a provider's models still load, a link is coming back), the request goes on without.

import { type Context, type Reference, until, withCancel } from "@earendil-works/pi-roam/v1";
import type { ProviderRows, SessionModels } from "@earendil-works/pi-roam/v1/providers";

/** What the lookup reads of Pi Roam's list for a session's agents. */
export type Offers = Pick<Reference<typeof SessionModels>, "complete" | "list">;

/** How long a request waits for the lookup at most, in milliseconds. */
export const LOOKUP_MS = 1000;

/**
 * The models `offers` lists now; `undefined` when that can't be confirmed within `ms`: the call failed or is late, or
 * the list isn't complete. Ends the call at the deadline, and with `context`, whose own end it passes on.
 */
export async function confirmedRows(
	offers: Offers | undefined,
	context: Context,
	ms: number = LOOKUP_MS,
): Promise<readonly ProviderRows[] | undefined> {
	if (offers === undefined) return undefined;
	const { context: bounded, cancel } = withCancel(context);
	const over = Promise.withResolvers<undefined>();
	const timer = setTimeout(() => over.resolve(undefined), ms);
	const stopped = () => over.resolve(undefined);
	context.abortSignal?.addEventListener("abort", stopped, { once: true });
	try {
		return await Promise.race([completeRows(offers, bounded), over.promise]);
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
		context.abortSignal?.removeEventListener("abort", stopped);
		cancel();
		context.abortSignal?.throwIfAborted();
	}
}

/** The rows once the list is complete, and still is when they arrive: a provider may start loading in between. */
async function completeRows(offers: Offers, context: Context): Promise<readonly ProviderRows[] | undefined> {
	await until(offers.complete, (complete) => complete, context);
	const rows = await offers.list?.({}, context);
	return offers.complete.value ? rows : undefined;
}

// A time limit over a piece of work of many parts, such as finding a model and its sign-in.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";

/**
 * What `work` answers. Rejects after `ms`, or when `context` is stopped, also when `work` never answers; the context
 * `work` gets is stopped then too, so it starts nothing more.
 */
export async function within<T>(ms: number, context: Context, work: (limited: Context) => Promise<T>): Promise<T> {
	context.abortSignal?.throwIfAborted();
	const limit = new AbortController();
	const gaveUp = Promise.withResolvers<never>();
	const stopped = () => gaveUp.reject(context.abortSignal?.reason);
	context.abortSignal?.addEventListener("abort", stopped, { once: true });
	const timer = setTimeout(() => {
		const late = new Error(`it took longer than ${ms / 1000} seconds`);
		gaveUp.reject(late);
		limit.abort(late);
	}, ms);
	try {
		return await Promise.race([work(withAbortSignal(limit.signal, context)), gaveUp.promise]);
	} finally {
		clearTimeout(timer);
		context.abortSignal?.removeEventListener("abort", stopped);
	}
}

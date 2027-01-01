import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";

/**
 * What `work` answers. Rejects after `ms`, or when `context` is stopped, also when `work` never answers. The context
 * `work` gets is stopped then too.
 */
export async function within<T>(ms: number, context: Context, work: (limited: Context) => Promise<T>): Promise<T> {
	context.abortSignal?.throwIfAborted();
	const limit = new AbortController();
	const over = Promise.withResolvers<never>();
	const end = (reason: unknown) => {
		over.reject(reason);
		limit.abort(reason);
	};
	const stopped = () => end(context.abortSignal?.reason);
	const timer = setTimeout(() => end(new Error(`no answer within ${ms} ms`)), ms);
	context.abortSignal?.addEventListener("abort", stopped, { once: true });
	try {
		return await Promise.race([work(withAbortSignal(limit.signal, context)), over.promise]);
	} finally {
		clearTimeout(timer);
		context.abortSignal?.removeEventListener("abort", stopped);
	}
}

// Wakes sessions: looks at each watched pull request every minute and puts what is new in front of the session's agent.
//
// A watch acts for the person who turned it on. It ends when they may no longer use the machine or send to the session,
// and when the pull request is merged or closed. An agent that answers each failed check with a change that fails again
// would go on for ever, so a watch stops after `WAKES_MAX` messages until a person turns it on again.

import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Ctx, Host, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { reportError } from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { type Ref, WatchNews } from "./contract.ts";
import type { Whole } from "./host.ts";
import { freshIn, nameOf, newsOf, seenWith, wordsOf } from "./news.ts";
import { pullRequestsPlugin } from "./plugin.ts";
import { Store, type Watch } from "./store.ts";

/** How often a pull request is looked at, and the longest pause after failures, in ms. */
const PAUSE_MS = 60_000;
const PAUSE_MAX_MS = 15 * 60_000;

/** How many are looked at together. */
const AT_ONCE = 4;

/** How many messages a watch sends. */
export const WAKES_MAX = 20;

type ServerCtx = Ctx<PiRoamPrincipal>;

/** What a watch does as the person it is for. */
export type Look = {
	/** Whether they may still use the machine and write to the session. */
	may(watch: Watch, ctx: ServerCtx): Promise<boolean>;
	read(watch: Watch, ctx: ServerCtx): Promise<Whole>;
};

const keyOf = ({ session, host, repo, number }: Watch) => [session, host, repo, number].join("\n");

/** Looks again and again until `ctx` ends. */
export async function watchAll(server: Host<PiRoamPrincipal>, look: Look, ctx: ServerCtx): Promise<void> {
	/** When one that failed is looked at again, and its pause then. */
	const failed = new Map<string, { readonly until: number; readonly pause: number }>();
	const one = async (watch: Watch) => {
		const key = keyOf(watch);
		const last = failed.get(key);
		if (last !== undefined && Date.now() < last.until) return;
		try {
			await server.root((root) => lookAt(watch, look, root), ctx);
			failed.delete(key);
		} catch (error) {
			if (ctx.abortSignal?.aborted) return;
			const pause = Math.min(PAUSE_MAX_MS, (last?.pause ?? PAUSE_MS) * 2);
			failed.set(key, { until: Date.now() + pause, pause });
			reportError(`pull-requests: ${watch.repo} ${watch.number} could not be looked at`, error, ctx);
		}
	};
	for (;;) {
		const watches = await server.root(async (root) => (await root.get(Store, {})).watches({}, root), ctx);
		const left = watches.filter(({ wakes, pending }) => wakes < WAKES_MAX || pending !== null);
		const worker = async () => {
			for (let next = left.shift(); next !== undefined; next = left.shift()) await one(next);
		};
		await Promise.all(Array.from({ length: AT_ONCE }, worker));
		await sleep(PAUSE_MS, undefined, ctx.abortSignal === undefined ? {} : { signal: ctx.abortSignal });
	}
}

async function lookAt(watch: Watch, look: Look, ctx: ServerCtx): Promise<void> {
	const store = await ctx.get(Store, {});
	const end = async () => void (await store.drop({ ...whereOf(watch.session, watch), turn: watch.turn }, ctx));
	if (!(await look.may(watch, ctx))) return end();
	if (watch.pending !== null) return deliver(watch, ctx);
	const whole = await look.read(watch, ctx);
	const { details } = whole;
	if (details.summary.state !== "open") return end();
	const fresh = freshIn(details, new Set(watch.seen), watch.since, watch.login);
	if (fresh.notes.length + fresh.checks.length === 0) return;
	const outside = await whole.outsiders(fresh.notes.map(({ id }) => id));
	const news = newsOf({ ...fresh, notes: fresh.notes.filter(({ id }) => !outside.has(id)) });
	const seen = seenWith(watch.seen, details, fresh);
	if (news.length === 0) return void (await store.heard({ ...watch, seen }, ctx));
	// The hosts may have taken a while.
	if (!(await look.may(watch, ctx))) return end();
	const { summary } = details;
	const pending = { text: wordsOf(summary, news), title: nameOf(summary), url: summary.url, news };
	const next = { ...watch, seen, wakes: watch.wakes + 1, pending };
	if (await store.heard(next, ctx)) await deliver(next, ctx);
}

/** Sends the message a watch holds. Sent again after a failure, it has the same id, and the session takes it once. */
async function deliver(watch: Watch, ctx: ServerCtx): Promise<void> {
	if (watch.pending === null) return;
	const { text, title, url, news } = watch.pending;
	await (await ctx.get(SessionControl, { session: watch.session })).send(
		{
			text,
			author: { kind: "plugin", plugin: pullRequestsPlugin.name, name: title },
			entry: { kind: WatchNews.kind, data: { title, url, news } },
			requestId: createHash("sha256").update(`${watch.turn} ${watch.wakes}`).digest("hex"),
			whenBusy: "followUp",
		},
		ctx,
	);
	await (await ctx.get(Store, {})).heard({ ...watch, pending: null }, ctx);
}

/** A watch's place in the store. */
export const whereOf = (session: Watch["session"], { host, repo, number }: Ref) => ({ session, host, repo, number });

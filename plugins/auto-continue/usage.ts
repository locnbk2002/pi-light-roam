// The one link to the plugin `locbt.usage` (its `contract.ts`). That plugin may be missing or switched off, and no plugin
// may import another one's code, so the part of its form that is read here is written down again. Without it, a reset that
// the provider does not tell is simply unknown.

import {
	arr,
	bool,
	type Ctx,
	EpochMs,
	method,
	nul,
	num,
	obj,
	oneOf,
	type PiRoamPrincipal,
	plugin,
	Server,
	SessionId,
	str,
	union,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import type { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import type { Model } from "./rules.ts";

const SessionUsage = plugin("locbt.usage").remote("session-usage", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		complete: bool(),
		accounts: arr(
			obj({
				provider: ProviderId,
				service: oneOf("claude", "chatgpt", "other"),
				state: oneOf("current", "out-of-date", "unknown", "no-usage"),
				why: union([oneOf("sign-in", "refused", "unreachable", "unreadable", "own-settings"), nul()]),
				windows: arr(
					obj({
						window: oneOf("five-hour", "week"),
						model: union([str({ max: 100 }), nul()]),
						usedPercent: num({ min: 0, max: 100 }),
						resetsAt: union([EpochMs, nul()]),
					}),
					{ max: 20 },
				),
				limitReached: bool(),
				readAt: union([EpochMs, nul()]),
			}),
		),
	},
	methods: { readAgain: method(obj({})) },
});

/** How long the numbers are waited for at most. */
const WAIT_MS = 5000;

/** When the used-up windows of `model`'s account end, by numbers read now; `undefined`: none is, or nobody knows. */
export async function usedUpUntil(
	session: SessionId,
	{ provider, model }: Model,
	host: WorkerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<number | undefined> {
	return host
		.root(
			async (limited) => {
				const usage = await limited.get(SessionUsage, { session });
				await until(usage.complete, (complete) => complete, limited);
				// A provider that refuses or is slow leaves the numbers there are.
				await usage.readAgain({}, limited).catch(() => undefined);
				const account = usage.accounts.value.find((each) => each.provider === provider && each.state === "current");
				const ends = (account?.windows ?? []).flatMap((window) =>
					window.usedPercent >= 100 && window.resetsAt !== null && window.resetsAt > Date.now() && isFor(window.model, model)
						? [window.resetsAt]
						: [],
				);
				return ends.length === 0 ? undefined : Math.max(...ends);
			},
			withAbortSignal(AbortSignal.timeout(WAIT_MS), ctx),
		)
		.catch(() => undefined);
}

/** Whether a window for `named` ("Fable") is for the model with the id `model` ("claude-fable-5-2"). */
function isFor(named: string | null, model: string): boolean {
	return named === null || model.toLowerCase().includes(named.trim().toLowerCase());
}

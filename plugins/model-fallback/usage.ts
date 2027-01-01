// The one link to the plugin `locbt.usage` (its `contract.ts`). That plugin may be missing or switched off, and no plugin
// may import another one's code, so the part of its form that is read here is written down again. Without it, usage is
// simply unknown.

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
import type { Host } from "./access.ts";
import type { Usage } from "./choose.ts";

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
const WAIT_MS = 3000;

/** The accounts whose numbers are current; `again`: read anew first. */
export async function currentUsage(
	session: SessionId,
	again: boolean,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly Usage[]> {
	return host.root(
		async (limited) => {
			const usage = await limited.get(SessionUsage, { session });
			await until(usage.complete, (complete) => complete, limited);
			// A provider that refuses or is slow leaves the numbers there are.
			if (again) await usage.readAgain({}, limited).catch(() => undefined);
			return usage.accounts.value
				.filter(({ state }) => state === "current")
				.map(({ provider, service, limitReached, windows }) => ({
					provider,
					chatgpt: service === "chatgpt",
					limitReached,
					windows,
				}));
		},
		withAbortSignal(AbortSignal.timeout(WAIT_MS), ctx),
	).catch(() => []);
}

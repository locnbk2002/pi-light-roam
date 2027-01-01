// The usage on the server: one reader for all sessions, and what of it each session shows.
//
// Who may see which models a session's agents can use may see how much of their accounts is used: the accounts are those
// of Pi Roam's own list for that session's agents, and the people are those let in on its agent. The reader acts as the
// server; its numbers reach others only through such a list.

import { setTimeout as sleep } from "node:timers/promises";
import {
	type Admission,
	type AdmitSelf,
	allow,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	constant,
	defineFacet,
	deny,
	type FacetHost,
	map,
	method,
	obj,
	type PiRoamPrincipal,
	SessionId,
	type Watchable,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { callerKey, ServerRuntime, SessionAccess, thingAs } from "@earendil-works/pi-roam/v1/server";
import { ask } from "./ask.ts";
import { SessionUsage } from "./contract.ts";
import { messages } from "./messages.ts";
import { usagePlugin } from "./plugin.ts";
import { afterReading, isDue, type Outcome, Reading, type Service, usageAt } from "./readings.ts";
import { accountOf } from "./sign-in.ts";

/** How often a session that somebody holds looks whether an account is due, in ms. */
const LOOK_MS = 60_000;

/** How long an account may be due before its numbers count as waiting for the next reading, in ms. */
const DUE_MS = 2 * LOOK_MS;

/** How long one reading takes at most, in ms. */
const READ_MS = 20_000;

/** The last reading of each account. Server code of this plugin only: it checks no caller. In memory alone. */
const Reader = usagePlugin.local("reader", {
	version: 1,
	params: {},
	members: {
		readings: map(Reading),
		/** Reads those of `providers`, which `session` may use, that are due, and returns when that is done. `person`: someone asked for it. */
		look: method(obj({ session: SessionId, providers: arr(ProviderId), person: bool() })),
	},
});

export default defineFacet((host) => {
	serveReader(host);
	host.serve(
		SessionUsage,
		({ session }, _principal, _admitted, self) => {
			const models = self.get(SessionModels, { workspace: session, agents: "own" });
			const reader = self.get(Reader, {});
			const clock = self.writable(Date.now());
			// At once, and when the list changes.
			self.on(models.providers, async ({ value: providers }, ctx) => {
				await reader.look({ session, providers, person: false }, ctx);
			});
			self.onLive(async (ctx) => {
				const stop = ctx.abortSignal;
				while (stop?.aborted !== true) {
					try {
						await sleep(LOOK_MS, undefined, stop === undefined ? {} : { signal: stop });
					} catch {
						return;
					}
					clock.set(Date.now());
					await reader.look({ session, providers: models.providers.value, person: false }, ctx);
				}
			});
			return {
				complete: self.derive(
					[models.complete, models.providers, reader.readings, clock],
					([complete, providers, readings, now]) =>
						complete && providers.every((id) => readings[id] !== undefined && !isDue(readings[id], now - DUE_MS, false)),
				),
				accounts: self.derive([models.providers, reader.readings, clock], ([providers, readings, now]) =>
					providers.flatMap((id) => (readings[id] === undefined ? [] : [usageAt(id, readings[id], now)])),
				),
				readAgain: async (_args, ctx) => {
					await reader.look({ session, providers: models.providers.value, person: true }, ctx);
					clock.set(Date.now());
					return null;
				},
			};
		},
		{ admit },
	);
});

function serveReader(host: FacetHost<PiRoamPrincipal>): void {
	// Outlives the reader, which is gone whenever nobody holds the usage: the next one must not ask at once again.
	let kept: Record<string, Reading> = {};
	host.serve(Reader, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const asProvider = thingAs(self, ModelProvider);
		const readings = self.writable(kept);
		// After an update of this plugin the object still has its readings, and this code none yet.
		kept = { ...readings.value, ...kept };
		const running = new Map<ProviderId, Promise<void>>();

		const readOne = async (provider: ProviderId, session: SessionId): Promise<void> => {
			// Not with the caller's context: others wait for the same reading.
			const late = AbortSignal.timeout(READ_MS);
			let service: Service = kept[provider]?.service ?? "other";
			let outcome: Outcome;
			try {
				outcome = await runtime.value.host.root(async (root) => {
					const found = await accountOf(provider, session, asProvider, root);
					service = found.service;
					return found.token === undefined ? found.outcome : ask(found.service, found.token, late);
				}, withAbortSignal(late, BACKGROUND_CONTEXT));
			} catch {
				outcome = { kind: "failed", why: "unreachable" };
			}
			const reading = afterReading(kept[provider], service, outcome, Date.now());
			kept = { ...kept, [provider]: reading };
			readings.set(kept);
		};

		return {
			readings: self.derive([readings], ([now]) => now),
			look: async ({ session, providers, person }) => {
				const now = Date.now();
				await Promise.all(
					providers.map((provider) => {
						const under = running.get(provider);
						if (under !== undefined) return under;
						if (!isDue(kept[provider], now, person)) return undefined;
						const started = readOne(provider, session).finally(() => running.delete(provider));
						running.set(provider, started);
						return started;
					}),
				);
				return null;
			},
		};
	});
}

const LET_IN = allow({});
const NOT_LET_IN = deny("usage: not let in on this session's agent", messages.message("notLetIn"));

/** Lets in the server, the session's own worker, and whoever is let in on the session's agent. */
function admit(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	if (principal.kind === "server") return constant(LET_IN);
	if (principal.kind === "worker" && principal.session === session) return constant(LET_IN);
	const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
	return self.derive([answer], ([now]) => (now === null ? NOT_LET_IN : LET_IN));
}

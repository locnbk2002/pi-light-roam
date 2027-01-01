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
	type Ctx,
	defineFacet,
	deny,
	type FacetHost,
	map,
	method,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	PluginError,
	type SessionId,
	type Watchable,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { callerKey, type InterfaceHolder, ServerRuntime, SessionAccess, thingAs } from "@earendil-works/pi-roam/v1/server";
import { ask } from "./ask.ts";
import { SessionUsage } from "./contract.ts";
import { messages } from "./messages.ts";
import { usagePlugin } from "./plugin.ts";
import { afterReading, isDue, type Outcome, Reading, type Service, usageAt } from "./readings.ts";

/** How often a session that somebody holds looks whether an account is due, in ms. */
const LOOK_MS = 60_000;

/** How long one reading takes at most, in ms. */
const READ_MS = 20_000;

/** The last reading of each account. Server code of this plugin only: it checks no caller. In memory alone. */
const Reader = usagePlugin.local("reader", {
	version: 1,
	params: {},
	members: {
		readings: map(Reading),
		/** Reads those of `providers` that are due, and returns when that is done. `person`: someone asked for it. */
		look: method(obj({ providers: arr(ProviderId), person: bool() })),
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
				await reader.look({ providers, person: false }, ctx);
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
					await reader.look({ providers: models.providers.value, person: false }, ctx);
				}
			});
			return {
				complete: self.derive(
					[models.complete, models.providers, reader.readings, clock],
					([complete, providers, readings, now]) =>
						complete && providers.every((id) => readings[id] !== undefined && !isDue(readings[id], now, false)),
				),
				accounts: self.derive([models.providers, reader.readings, clock], ([providers, readings, now]) =>
					providers.flatMap((id) => (readings[id] === undefined ? [] : [usageAt(id, readings[id], now)])),
				),
				readAgain: async (_args, ctx) => {
					await reader.look({ providers: models.providers.value, person: true }, ctx);
					clock.set(Date.now());
					return null;
				},
			};
		},
		{ admit },
	);
});

function serveReader(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Reader, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const asProvider = thingAs(self, ModelProvider);
		const readings = self.writable<Record<string, Reading>>({});
		const running = new Map<ProviderId, Promise<void>>();

		const readOne = async (provider: ProviderId): Promise<void> => {
			// Not with the caller's context: others wait for the same reading.
			const late = AbortSignal.timeout(READ_MS);
			let service: Service = readings.value[provider]?.service ?? "other";
			let outcome: Outcome;
			try {
				outcome = await runtime.value.host.root(async (root) => {
					const found = await accountOf(provider, asProvider, root);
					service = found.service;
					return found.token === undefined ? found.outcome : ask(found.service, found.token, late);
				}, withAbortSignal(late, BACKGROUND_CONTEXT));
			} catch {
				outcome = { kind: "failed", why: "unreachable" };
			}
			const reading = afterReading(readings.value[provider], service, outcome, Date.now());
			readings.set({ ...readings.value, [provider]: reading });
		};

		return {
			readings: self.derive([readings], ([now]) => now),
			look: async ({ providers, person }) => {
				const now = Date.now();
				await Promise.all(
					providers.map((provider) => {
						const under = running.get(provider);
						if (under !== undefined) return under;
						if (!isDue(readings.value[provider], now, person)) return undefined;
						const started = readOne(provider).finally(() => running.delete(provider));
						running.set(provider, started);
						return started;
					}),
				);
				return null;
			},
		};
	});
}

/** An account to ask for, with its sign-in for this one request; or what is known without asking. */
type Found =
	| { readonly service: "claude" | "chatgpt"; readonly token: string }
	| { readonly service: Service; readonly token?: undefined; readonly outcome: Outcome };

const SERVICES: Readonly<Record<string, "claude" | "chatgpt">> = { anthropic: "claude", "openai-codex": "chatgpt" };

async function accountOf(
	provider: ProviderId,
	asProvider: InterfaceHolder<typeof ModelProvider>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Found> {
	const ref = await asProvider({ workspace: PI_WORKSPACE, thing: provider }, ctx);
	const { providerType, method, status } = ref.info.value;
	const service = Object.hasOwn(SERVICES, providerType) ? SERVICES[providerType] : undefined;
	if (service === undefined) return { service: "other", outcome: { kind: "no-usage" } };
	// A key is paid by use and has no such limits.
	if (method !== "oauth") return { service, outcome: { kind: "no-usage" } };
	const failed = (why: "sign-in" | "own-settings"): Found => ({ service, outcome: { kind: "failed", why } });
	if (status === "signInAgain" || ref.authorize === undefined) return failed("sign-in");
	try {
		const token = (await ref.authorize({}, ctx)).auth.apiKey;
		return token === undefined || token === "" ? failed("sign-in") : { service, token };
	} catch (error) {
		// With an address, headers or models of its own it signs only for one model's requests, to that address.
		if (error instanceof PluginError && error.code === "pi.providers.needs-model") return failed("own-settings");
		if (ref.info.value.status === "signInAgain") return failed("sign-in");
		return { service, outcome: { kind: "failed", why: "unreachable" } };
	}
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

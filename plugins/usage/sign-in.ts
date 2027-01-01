// The sign-in of an account for one request to its own provider, as Pi Roam gives it to the server.
//
// A provider that someone configured in Pi Roam (an address, a header, a model of their own) signs only for one of its
// models, as that is defined now. Its sign-in is taken for a model that goes to the provider's own address, and is not
// used when Pi Roam names another one with it.

import {
	type Ctx,
	lit,
	method,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	plugin,
	PluginError,
	Server,
	type SessionId,
	str,
	union,
	unknown,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelId, ModelProvider, ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import type { InterfaceHolder } from "@earendil-works/pi-roam/v1/server";
import type { Outcome, Service } from "./readings.ts";

/**
 * A model as it is defined now, with the revision that a sign-in for it names. Pi Roam serves it to a session's worker
 * and the server, but exports no form of it, so that is written down here. When it is gone or changes, only the accounts
 * of configured providers can't be read any more.
 */
const Definitions = plugin("pi.providers").remote("worker-definitions", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		definition: method(
			obj({ provider: ProviderId, model: ModelId }),
			union([
				obj({ kind: lit("bound"), definition: unknown(), revision: str() }),
				obj({ kind: lit("plain"), definition: unknown() }),
			]),
		),
	},
	ticks: { worker: { gives: ["definition"] } },
});

/** An account to ask for, with its sign-in for this one request; or what is known without asking. */
export type Found =
	| { readonly service: "claude" | "chatgpt"; readonly token: string }
	| { readonly service: Service; readonly token?: undefined; readonly outcome: Outcome };

const SERVICES: Readonly<Record<string, { readonly service: "claude" | "chatgpt"; readonly address: string }>> = {
	anthropic: { service: "claude", address: "https://api.anthropic.com" },
	"openai-codex": { service: "chatgpt", address: "https://chatgpt.com/backend-api" },
};

/** How many of a configured provider's models are looked at for one that goes to the provider's own address. */
const MODELS_MAX = 10;

/** The account of `provider`, which `session` may use. */
export async function accountOf(
	provider: ProviderId,
	session: SessionId,
	asProvider: InterfaceHolder<typeof ModelProvider>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Found> {
	const ref = await asProvider({ workspace: PI_WORKSPACE, thing: provider }, ctx);
	const { providerType, method: signedInBy, status } = ref.info.value;
	const known = Object.hasOwn(SERVICES, providerType) ? SERVICES[providerType] : undefined;
	if (known === undefined) {
		// Pi Roam's other ChatGPT sign-in. It is made for another address, and how to read its usage is not known.
		if (providerType === "openai" && signedInBy === "oauth") {
			return { service: "chatgpt", outcome: { kind: "failed", why: "unreadable" } };
		}
		return { service: "other", outcome: { kind: "no-usage" } };
	}
	const { service, address } = known;
	const failed = (why: "sign-in" | "own-settings" | "unreachable"): Found => ({
		service,
		outcome: { kind: "failed", why },
	});
	const { authorize } = ref;
	// First: an account whose sign-in was removed looks like one with a key.
	if (status === "signInAgain") return failed("sign-in");
	// A key is paid by use and has no such limits.
	if (signedInBy !== "oauth") return { service, outcome: { kind: "no-usage" } };
	if (authorize === undefined) return failed("sign-in");

	const signIn = async () => {
		try {
			return await authorize({}, ctx);
		} catch (error) {
			if (!(error instanceof PluginError) || error.code !== "pi.providers.needs-model") throw error;
		}
		const { definition } = await ctx.get(Definitions, { workspace: session });
		const { list } = await ctx.get(SessionModels, { workspace: session, agents: "own" });
		if (definition === undefined || list === undefined) return undefined;
		const offered = (await list({}, ctx)).find((one) => one.provider === provider)?.models ?? [];
		for (const { model } of offered.slice(0, MODELS_MAX)) {
			const found = await definition({ provider, model }, ctx);
			if (found.kind === "bound" && addressIn(found.definition) === address) {
				return authorize({ model, revision: found.revision }, ctx);
			}
		}
		return undefined;
	};
	try {
		const auth = (await signIn())?.auth;
		if (auth === undefined || (auth.baseUrl !== undefined && auth.baseUrl !== address)) return failed("own-settings");
		return auth.apiKey === undefined || auth.apiKey === "" ? failed("sign-in") : { service, token: auth.apiKey };
	} catch {
		// Why is not told on: the error may hold more than others may read.
		return failed(ref.info.value.status === "signInAgain" ? "sign-in" : "unreachable");
	}
}

function addressIn(definition: unknown): unknown {
	return typeof definition === "object" && definition !== null && "baseUrl" in definition
		? definition.baseUrl
		: undefined;
}

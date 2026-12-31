// What the search needs of Pi Roam: which models the session's agents may use, and the way to one of them.
//
// Pi Roam gives a session's tools only the models that the session runs on. A session on another vendor's model still may
// use an OpenAI provider. That provider is then asked itself, with what it publishes for the agents who may use it: the
// model as it is defined now, and the sign-in for one request. The sign-in is kept nowhere.

import {
	arr,
	checkValue,
	type Context,
	map,
	obj,
	opt,
	type PiRoamPrincipal,
	PluginError,
	type Reference,
	type StoreSelf,
	str,
	until,
	withTicks,
	type WithTicks,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ModelId, ModelProvider, type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	chord,
	mergeHeaders,
	type Model,
	normalizeContext,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HeldThings,
	type InterfaceHeld,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import type { ModelList, ModelName, Offer } from "./model-choice.ts";
import { canSearch, type SearchModel, type Send } from "./request.ts";

const OPENAI: ReadonlySet<string> = new Set(["openai", "openai-codex"]);

/** The model lists of the plugin `locbt.models`. It may be missing, so its form is written down here and checked. */
const MODEL_LISTS = "locbt.models.list";
const Entry = obj({ provider: str(), account: opt(str()), model: str(), thinking: opt(str()) });
const List = obj({ models: arr(Entry), roles: map(Entry) });
type ListRef = {
	readonly state: Reference<typeof SessionModels>["state"];
	readonly granted: ReadonlySet<string>;
	readonly models?: { readonly value: unknown };
	readonly roles?: { readonly value: unknown };
};

type Given = WithTicks<typeof SessionModels, ["worker"]>;
type ToolApi = Pick<ToolExecutionApi, "agent" | "models">;
export type Way = { readonly model: SearchModel; readonly send: Send };
export type SearchAccess = {
	readonly offer: (api: ToolApi, context: Context) => Promise<Offer>;
	/** The way to a model of the offer, or why there is none. */
	readonly reach: (
		name: ModelName,
		api: ToolApi,
		context: Context,
	) => Promise<Way | "chosen_model" | "own_settings" | "not_connected">;
};

/** Follows, for as long as `self` lives, what the session's agents may use. */
export function searchAccess(self: StoreSelf<PiRoamPrincipal>): SearchAccess {
	const code = self.registry(ModelProviderCode);
	const held = self.registry(HeldThings);
	const settings = self.registry(SessionSettings);
	let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
	let workspace: WorkspaceId | undefined;
	thingHarness(self, ModelProvider, (things, { here }) => {
		providers = things.filter(({ granted }) => granted.has("use"));
		workspace = here.info.value.workspace;
		return {};
	});
	const sessionModels = <T>(context: Context, ask: (models: Given, context: Context) => Promise<T>): Promise<T> =>
		chord(async (ctx) => {
			if (workspace === undefined) throw new Error("the session is not there yet");
			const models = withTicks(await ctx.get(SessionModels, { workspace, agents: "own" }), "worker");
			if (models === undefined) throw new Error("the session's models are not given to its worker");
			return ask(models, ctx);
		}, context);

	/** The nearest model list of the place, once it is there. */
	const listNow = async (context: Context): Promise<ModelList | undefined> => {
		const ref = held.value?.things.get(MODEL_LISTS)?.at(-1)?.ref as ListRef | undefined;
		if (ref === undefined || !ref.granted.has("read")) return undefined;
		await until(ref.state, ({ kind }) => kind !== "loading", context);
		if (ref.state.value.kind !== "live") return undefined;
		const list = { models: ref.models?.value, roles: ref.roles?.value };
		return checkValue(List, list) === undefined ? (list as ModelList) : undefined;
	};

	return {
		offer: async (api, context) => {
			const [rows, list, agent] = await Promise.all([
				sessionModels(context, async (models, ctx) => {
					await until(models.complete, (complete) => complete, ctx);
					return models.list({}, ctx);
				}),
				listNow(context),
				api.agent(context),
			]);
			const session = settings.value?.known === true ? settings.value.model : null;
			return {
				rows,
				openai: new Set(
					providers.filter(({ ref }) => OPENAI.has(ref.info.value.providerType)).map(({ thing }) => thing),
				),
				running: [
					...(agent.model === undefined ? [] : [{ provider: agent.model.provider, model: agent.model.modelId }]),
					...(session === null ? [] : [session]),
				],
				list,
			};
		},

		reach: async ({ provider, model: id }, api, context) => {
			const thing = providers.find((one) => one.thing === provider);
			// Pi Roam may still have a model the session ran on before.
			if (thing?.ref.info.value.status === "signInAgain") return "not_connected";
			const known = api.models.getModel(provider, id);
			if (known !== undefined)
				return canSearch(known)
					? { model: known, send: (messages, options) => api.models.complete(known, messages, options) }
					: "chosen_model";
			const authorize = thing?.ref.authorize;
			const requests = thing === undefined ? undefined : code.value.get(thing.kind)?.value;
			if (authorize === undefined || requests === undefined) return "chosen_model";
			const defined = (await sessionModels(context, (models, ctx) =>
				models.definition({ provider: provider as ProviderId, model: id as ModelId }, ctx),
			)) as Model<Api>;
			if (!canSearch(defined)) return "chosen_model";
			// Loaded before the sign-in is asked for: nothing slow stands between that and the request.
			const requester = await requests.load();
			let sign;
			try {
				sign = await authorize({}, context);
			} catch (error) {
				// With an address, headers or models of its own it signs only for the models Pi Roam itself gives the session.
				if (error instanceof PluginError && error.code === "pi.providers.needs-model") return "own_settings";
				if (error instanceof PluginError && error.code === "pi.providers.sign-in-again") return "not_connected";
				throw error;
			}
			const { auth, env } = sign;
			const { headers, ...rest } = defined;
			const model = { ...rest, baseUrl: auth.baseUrl ?? defined.baseUrl, provider: requester.id } as SearchModel;
			return {
				model,
				send: async (messages, options) => {
					if (!providers.some((one) => one.thing === provider && one.granted.has("use")))
						throw new Error("no api key: the provider was taken away");
					return requester
						.stream(model, normalizeContext(messages), {
							...options,
							...(env === undefined ? {} : { env }),
							...(auth.apiKey === undefined ? {} : { apiKey: auth.apiKey }),
							headers: mergeHeaders(headers, auth.headers),
						})
						.result();
				},
			};
		},
	};
}

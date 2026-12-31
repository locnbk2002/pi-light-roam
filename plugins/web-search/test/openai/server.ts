import { constant, defineFacet, invalid, keyed, method, obj, PluginError, ThingId } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PROMPT_CACHE, type ModelsRefreshedAt } from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, modelInfo, ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { Input, MODELS, OPENAI, OpenaiKind, OTHER, TOKEN } from "./contract.ts";
import { openaiPlugin } from "./plugin.ts";

const Made = openaiPlugin.document("made", {
	schema: Input,
	version: 1,
	keyed: true,
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ address: "" }),
});

export const Store = openaiPlugin.local("store", {
	version: 1,
	params: {},
	members: { made: keyed(Input), put: method(obj({ thing: ThingId, input: Input })), rows: ModelRows },
});

export default defineFacet((host, self) => {
	host.serve(Store, (_params, object) => {
		const made = object.document(Made);
		return {
			made,
			rows: modelRows(object, constant(MODELS.map(modelInfo))),
			put: ({ thing, input }, ctx) =>
				object.tx(async (tx) => {
					Object.assign(await tx.draft(made, thing), input);
					return null;
				}, ctx),
		};
	});
	thingServer(host, OpenaiKind, {
		implement: ({ thing, self: object }) => {
			const store = object.get(Store, {});
			return {
				info: object.derive([store.made.at(thing)], ([input]) => ({
					providerType: input.other === true ? OTHER : OPENAI,
					providerName: "OpenAI",
					method: "api_key" as const,
					status: input.expired === true ? ("signInAgain" as const) : ("signedIn" as const),
					catalog: { kind: "listed" as const },
				})),
				models: object.list("models", store.rows).value,
				authorize: async (_args, ctx) => {
					const { address, configured, expired } = (await store.made.get(thing, ctx))!;
					if (configured === true) throw new PluginError("pi.providers.needs-model", "name a model");
					if (expired === true) throw new PluginError("pi.providers.sign-in-again", "sign in again");
					return { auth: { apiKey: TOKEN, baseUrl: address, headers: { "x-of-the-provider": "yes" } } };
				},
				signInAgain: async () => {
					throw invalid("args", "nothing to sign in to");
				},
				modelsRefreshedAt: constant<ModelsRefreshedAt>({ kind: "none" }),
				refreshModels: async () => {
					throw invalid("args", "nothing to refresh");
				},
				promptCache: constant(DEFAULT_PROMPT_CACHE),
				setPromptCache: async () => DEFAULT_PROMPT_CACHE,
			};
		},
		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(Store, {})).put({ thing, input }, ctx);
		},
	});
	self.contribute(ModelDefinitions, [
		{ kind: OpenaiKind.name, definition: async (_thing, id) => MODELS.find((one) => one.id === id) },
	]);
});

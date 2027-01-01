import { setTimeout as sleep } from "node:timers/promises";
import { constant, defineFacet, invalid, keyed, method, obj, ThingId } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelId,
	type ModelsRefreshedAt,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, modelInfo, ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { Input, ProviderKind } from "./contract.ts";
import { providerPlugin } from "./plugin.ts";

const TYPE = "stand-in" as ProviderTypeId;

/** Every model a test may offer; a provider offers those it was made with. */
const MODELS = ["claude-haiku-5-5", "gpt-5.6-luna", "judge-test"].map((id) => ({
	id: id as ModelId,
	name: id,
	api: "openai-completions",
	provider: TYPE,
	baseUrl: "http://127.0.0.1:1",
	reasoning: true,
	input: ["text" as const],
	cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 128_000,
	maxTokens: 16_384,
}));

const LATE_MS = 10_000;

const Made = providerPlugin.document("made", {
	schema: Input,
	version: 1,
	keyed: true,
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ address: "", models: [] }),
});

const Store = providerPlugin.local("store", {
	version: 1,
	params: {},
	members: { made: keyed(Input), put: method(obj({ thing: ThingId, input: Input })) },
});

const Offered = providerPlugin.local("offered", { version: 1, params: { thing: ThingId }, members: { rows: ModelRows } });

export default defineFacet((host, self) => {
	host.serve(Store, (_params, object) => {
		const made = object.document(Made);
		return {
			made,
			put: ({ thing, input }, ctx) =>
				object.tx(async (tx) => {
					Object.assign(await tx.draft(made, thing), input);
					return null;
				}, ctx),
		};
	});
	host.serve(Offered, ({ thing }, object) => {
		const made = object.get(Store, {}).made;
		const offered = object.derive([made.at(thing)], ([{ models }]) =>
			MODELS.filter(({ id }) => models.includes(id)).map(modelInfo),
		);
		// An account with the model "late" says only after a while what it offers, as one whose service is slow.
		const watch: typeof offered.watch = async (context) => {
			if ((await made.get(thing, context))?.models.includes("late")) await sleep(LATE_MS);
			return offered.watch(context);
		};
		return { rows: modelRows(object, { ...offered, watch }) };
	});
	thingServer(host, ProviderKind, {
		implement: ({ thing, self: object }) => {
			const store = object.get(Store, {});
			const offered = object.get(Offered, { thing });
			return {
				info: constant({
					providerType: TYPE,
					providerName: "Stand-in",
					method: "api_key" as const,
					status: "signedIn" as const,
					catalog: { kind: "listed" as const },
				}),
				models: object.list("models", offered.rows).value,
				authorize: async (_args, ctx) => {
					const made = await store.made.get(thing, ctx);
					return { auth: { apiKey: "none", baseUrl: made!.address, headers: {} } };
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
		{ kind: ProviderKind.name, definition: async (_thing, id) => MODELS.find((one) => one.id === id) },
	]);
});

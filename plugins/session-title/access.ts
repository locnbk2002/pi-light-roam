// The way to a small model: the model list of the place, the models the session's agents may use, and a request to one.
//
// Pi Roam gives a session only the models it runs on. Another provider is asked itself, with what it publishes for the
// agents who may use it: the model as it is defined now, and the sign-in for one request, which is kept nowhere. The
// plugins `effort-judge` and `web-search` go the same way; no plugin may import another one's code.

import {
	arr,
	checkValue,
	type Context,
	type Ctx,
	map,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	type StoreSelf,
	str,
	until,
	withAbortSignal,
	withTicks,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ModelId, ModelProvider, type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	type AssistantMessage,
	type HookApi,
	mergeHeaders,
	type Model,
	normalizeContext,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import { HeldThings, type InterfaceHeld, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { type Ask, type ListEntry, type ModelName, TITLE_ROLE, titleModels } from "./models.ts";

/** The model lists of the plugin `locbt.models`. It may be missing, so its form is written down here and checked. */
const MODEL_LISTS = "locbt.models.list";
const Roles = map(obj({ provider: str(), account: opt(str()), model: str(), thinking: opt(str()) }));
type ListRef = {
	readonly state: Reference<typeof SessionModels>["state"];
	readonly granted: ReadonlySet<string>;
	readonly roles?: { readonly value: unknown };
};

/** One short JSON object, with some room for its form. */
const MAX_TOKENS = 128;

/** How long the look at the models and the model list takes at most, in milliseconds. */
const LOOKUP_MS = 10_000;

/** Pi Roam's own models, which a hook of the session is given. */
export type OwnModels = HookApi["models"];
type WorkerCtx = Ctx<PiRoamPrincipal>;

export type TitleAccess = {
	/** The models to ask for a title, for a session that runs on provider `running`. */
	readonly models: (running: string | undefined, ctx: WorkerCtx) => Promise<readonly ModelName[]>;
	/** The way to them. `spent` is told what each answer cost. */
	readonly ask: (own: OwnModels, spent: (name: ModelName, usage: Usage) => Promise<void>, ctx: WorkerCtx) => Ask;
};

/** Follows, for as long as `self` lives, what the session's agents may use. */
export function titleAccess(self: StoreSelf<PiRoamPrincipal>): TitleAccess {
	const code = self.registry(ModelProviderCode);
	const held = self.registry(HeldThings);
	let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
	let workspace: WorkspaceId | undefined;
	thingHarness(self, ModelProvider, (things, { here }) => {
		providers = things.filter(({ granted }) => granted.has("use"));
		workspace = here.info.value.workspace;
		return {};
	});

	const sessionModels = async (ctx: WorkerCtx) => {
		if (workspace === undefined) throw new Error("the session is not there yet");
		const models = withTicks(await ctx.get(SessionModels, { workspace, agents: "own" }), "worker");
		if (models === undefined) throw new Error("the session's models are not given to its worker");
		return models;
	};

	/** The model a person chose for titles. Rejects when there is a list that can't be read: it may name one. */
	const chosen = async (context: Context): Promise<ListEntry | undefined> => {
		const ref = held.value?.things.get(MODEL_LISTS)?.at(-1)?.ref as ListRef | undefined;
		if (ref === undefined || !ref.granted.has("read")) return undefined;
		await until(ref.state, ({ kind }) => kind !== "loading", context);
		const roles = ref.roles?.value;
		if (ref.state.value.kind !== "live" || checkValue(Roles, roles) !== undefined) throw new Error("the model list can't be read");
		return Object.hasOwn(roles as object, TITLE_ROLE) ? (roles as Record<string, ListEntry>)[TITLE_ROLE] : undefined;
	};

	/** The way to a model: Pi Roam's own when the session runs on it, else its provider's. */
	const requestTo = async ({ provider, model: id }: ModelName, own: OwnModels, ctx: WorkerCtx) => {
		const known = own.getModel(provider, id);
		if (known !== undefined) return (messages: Messages, options: Options) => own.completeSimple(known, messages, options);
		const thing = providers.find((one) => one.thing === provider);
		const requests = thing === undefined ? undefined : code.value.get(thing.kind)?.value;
		if (thing?.ref.authorize === undefined || requests === undefined) throw new Error("the provider is not held");
		const authorize = thing.ref.authorize;
		const models = await sessionModels(ctx);
		const defined = (await models.definition({ provider: provider as ProviderId, model: id as ModelId }, ctx)) as Model<Api>;
		const requester = await requests.load();
		const { auth, env } = await authorize({}, ctx);
		const { headers, ...rest } = defined;
		const model = { ...rest, baseUrl: auth.baseUrl ?? defined.baseUrl, provider: requester.id };
		return (messages: Messages, options: Options): Promise<AssistantMessage> =>
			requester
				.streamSimple(model, normalizeContext(messages), {
					...options,
					...(env === undefined ? {} : { env }),
					...(auth.apiKey === undefined ? {} : { apiKey: auth.apiKey }),
					headers: mergeHeaders(headers, auth.headers),
				})
				.result();
	};

	return {
		models: async (running, ctx) => {
			const models = await sessionModels(ctx);
			// An account that never says what it offers must not keep every later title waiting.
			const limited = withAbortSignal(AbortSignal.timeout(LOOKUP_MS), ctx);
			await until(models.complete, (complete) => complete, limited);
			return titleModels(await chosen(limited), await models.list({}, ctx), running);
		},

		ask: (own, spent, ctx) => async (name, { systemPrompt, user }, stop) => {
			const request = await requestTo(name, own, ctx);
			stop.throwIfAborted();
			// No `reasoning`: the model must not think. That would use up its few tokens and the time.
			const answer = await request(
				{ systemPrompt, messages: [{ role: "user", content: user, timestamp: Date.now() }] },
				{ maxTokens: MAX_TOKENS, maxRetries: 0, cacheRetention: "none", signal: stop },
			);
			await spent(name, answer.usage);
			if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error("no answer");
			return answer.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
		},
	};
}

type Messages = Parameters<OwnModels["completeSimple"]>[1];
type Options = Pick<
	NonNullable<Parameters<OwnModels["completeSimple"]>[2]>,
	"maxTokens" | "maxRetries" | "cacheRetention" | "signal"
>;

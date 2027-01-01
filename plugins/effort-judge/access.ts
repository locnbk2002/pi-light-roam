// What the judge needs of Pi Roam: the models the session's agents may use, the place's model list, and the way to one
// of the models.
//
// Pi Roam gives a session's tools only the models that the session runs on. Another provider is asked itself, with what it
// publishes for the agents who may use it: the model as it is defined now, and the sign-in for one request, which is
// kept nowhere.

import {
	arr,
	BACKGROUND_CONTEXT,
	checkValue,
	type Context,
	map,
	obj,
	opt,
	type PiRoamPrincipal,
	PluginError,
	type Reference,
	reportError,
	type StoreSelf,
	str,
	until,
	withAbortSignal,
	withTicks,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { conversationKey, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { type ModelId, ModelProvider, type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	type AssistantMessage,
	chord,
	type ConversationId,
	getSupportedThinkingLevels,
	mergeHeaders,
	type Model,
	normalizeContext,
	recordUsage,
	type TaskId,
	type ToolExecutionApi,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import { HeldThings, type InterfaceHeld, SessionHarness, SessionSettings, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { type Candidate, failureOf } from "./judge.ts";
import type { ModelList, ModelName, Rows } from "./level.ts";

/** The model lists of the plugin `locbt.models`. It may be missing, so its form is written down here and checked. */
const MODEL_LISTS = "locbt.models.list";
const Entry = obj({ provider: str(), account: opt(str()), model: str(), thinking: opt(ThinkingLevel) });
const List = obj({ models: arr(Entry), roles: map(Entry) });
type ListRef = {
	readonly state: Reference<typeof SessionModels>["state"];
	readonly granted: ReadonlySet<string>;
	readonly models?: { readonly value: unknown };
	readonly roles?: { readonly value: unknown };
};

/** One short JSON object, with some room for its form. */
const MAX_TOKENS = 128;

/** What Pi Roam makes first for a subagent: its conversation, and the task that holds it. */
export type Made = { readonly conversation: ConversationId; readonly anchor: TaskId };

export type JudgeAccess = {
	/** The nearest model list; `undefined` when there is none. Rejects when there is one and it can't be read. */
	readonly list: (context: Context) => Promise<ModelList | undefined>;
	/** The models the session's agents may use, by provider. */
	readonly rows: (context: Context) => Promise<Rows>;
	/** The levels one of these models runs at, also while another account does not say what it offers. */
	readonly levels: (name: ModelName, api: Pick<ToolExecutionApi, "models">, context: Context) => Promise<readonly ThinkingLevel[]>;
	/** Whether Pi Roam registered what it made as a subagent, archived or not. What it did not is ended and never runs. */
	readonly registered: (made: Made, context: Context) => Promise<boolean>;
	/** A model as a judge for a call of `api`'s conversation, which its answers' cost is added to. */
	readonly candidate: (name: ModelName, api: Pick<ToolExecutionApi, "models" | "conversationId">, context: Context) => Candidate;
};

/** Follows, for as long as `self` lives, what the session's agents may use. */
export function judgeAccess(self: StoreSelf<PiRoamPrincipal>): JudgeAccess {
	const code = self.registry(ModelProviderCode);
	const held = self.registry(HeldThings);
	const harness = self.registry(SessionHarness);
	const settings = self.registry(SessionSettings);
	let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
	let workspace: WorkspaceId | undefined;
	thingHarness(self, ModelProvider, (things, { here }) => {
		providers = things.filter(({ granted }) => granted.has("use"));
		workspace = here.info.value.workspace;
		return {};
	});

	const sessionModels = async (ctx: Parameters<Parameters<typeof chord>[0]>[0]) => {
		if (workspace === undefined) throw new Error("the session is not there yet");
		const models = withTicks(await ctx.get(SessionModels, { workspace, agents: "own" }), "worker");
		if (models === undefined) throw new Error("the session's models are not given to its worker");
		return models;
	};

	/** A model as its provider defines it now, once Pi Roam lists that provider. */
	const definitionOf = async ({ provider, model }: ModelName, context: Context): Promise<Model<Api>> =>
		(await chord(async (ctx) => {
			const models = await sessionModels(ctx);
			await until(models.providers, (listed) => listed.some((id) => id === provider), ctx);
			return models.definition({ provider: provider as ProviderId, model: model as ModelId }, ctx);
		}, context)) as Model<Api>;

	/** The way to a model: Pi Roam's own when the session runs on it, else its provider's. */
	const requestTo = async (name: ModelName, api: Pick<ToolExecutionApi, "models">, context: Context) => {
		const known = api.models.getModel(name.provider, name.model);
		if (known !== undefined)
			return (messages: Messages, options: Options) => api.models.completeSimple(known, messages, options);
		const thing = providers.find((one) => one.thing === name.provider);
		const requests = thing === undefined ? undefined : code.value.get(thing.kind)?.value;
		if (thing?.ref.authorize === undefined || requests === undefined) throw new Error("the provider is not held");
		const authorize = thing.ref.authorize;
		const defined = await definitionOf(name, context);
		const requester = await requests.load();
		const { auth, env } = await authorize({}, context);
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

	/**
	 * Adds what an answer cost to the conversation at once, and not through the call: the money is spent, also when the
	 * call is stopped, waits for a person or never starts anything.
	 */
	const record = async (conversation: ConversationId, { provider, model }: ModelName, usage: Usage): Promise<void> => {
		const open = harness.value;
		if (usage.totalTokens === 0 || open === undefined || open.closing) return;
		try {
			await open.durable.commit(
				(tx) => recordUsage(tx, conversation, "models", `${provider}/${model}`, usage),
				BACKGROUND_CONTEXT,
			);
		} catch (error) {
			reportError("effort-judge: recording what the judge cost", error, BACKGROUND_CONTEXT);
		}
	};

	return {
		list: async (context) => {
			const ref = held.value?.things.get(MODEL_LISTS)?.at(-1)?.ref as ListRef | undefined;
			if (ref === undefined || !ref.granted.has("read")) return undefined;
			await until(ref.state, ({ kind }) => kind !== "loading", context);
			const list = { models: ref.models?.value, roles: ref.roles?.value };
			if (ref.state.value.kind !== "live" || checkValue(List, list) !== undefined) throw new Error("the model list can't be read");
			return list as ModelList;
		},

		rows: (context) =>
			chord(async (ctx) => {
				const models = await sessionModels(ctx);
				await until(models.complete, (complete) => complete, ctx);
				return models.list({}, ctx);
			}, context),

		levels: async (name, api, context) =>
			getSupportedThinkingLevels(api.models.getModel(name.provider, name.model) ?? (await definitionOf(name, context))),

		registered: async ({ conversation, anchor }, context) => {
			const now = await until(settings, (value) => value !== undefined, context);
			const open = harness.value;
			if (!now?.known || open === undefined) throw new Error("the session's subagents are not known");
			if (now.conversations.get(conversationKey(conversation))?.name !== undefined) return true;
			// As Pi Roam does itself with one it did not get to register: should that come late, still nothing runs.
			await open.durable.abortTask(anchor, context);
			return false;
		},

		candidate: (name, api, context) => ({
			...name,
			ask: async ({ systemPrompt, user }, stop) => {
				let request;
				try {
					request = await requestTo(name, api, withAbortSignal(stop, context));
				} catch (error) {
					// With an address, headers or models of its own a provider signs only for the models Pi Roam itself gives
					// the session.
					if (error instanceof PluginError && error.code === "pi.providers.needs-model") return { failed: "settings" };
					throw error;
				}
				stop.throwIfAborted();
				// No `reasoning`: the judge must not think. That would use up its few tokens and the time.
				const answer = await request(
					{ systemPrompt, messages: [{ role: "user", content: user, timestamp: Date.now() }] },
					{ maxTokens: MAX_TOKENS, maxRetries: 0, cacheRetention: "none", signal: stop },
				);
				await record(api.conversationId, name, answer.usage);
				if (answer.stopReason === "error" || answer.stopReason === "aborted") return failureOf(answer.errorMessage ?? "");
				return { text: answer.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("") };
			},
		}),
	};
}

type Messages = Parameters<ToolExecutionApi["models"]["completeSimple"]>[1];
type Options = Pick<
	NonNullable<Parameters<ToolExecutionApi["models"]["completeSimple"]>[2]>,
	"maxTokens" | "maxRetries" | "cacheRetention" | "signal"
>;

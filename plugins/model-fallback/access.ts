// What the plugin needs of Pi Roam: the place's model list, the models that the session's own agents may use, which are
// those of its place and never of another person's, and the change of a conversation's model.

import {
	arr,
	checkValue,
	type Ctx,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	str,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, type ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import type { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import type { Holding, OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Choice, ListEntry, Rows } from "./choose.ts";

type WorkerCtx = Ctx<PiRoamPrincipal>;

/** The worker's host: what is held through a context of its own ends with that context. */
export type Host = WorkerRuntime["host"];

/** The model lists of the plugin `locbt.models`. It may be missing, so its form is written down here and checked. */
const MODEL_LISTS = "locbt.models.list";
const Entries = arr(obj({ provider: str(), account: opt(str()), model: str(), thinking: opt(ThinkingLevel) }));
type ListRef = {
	readonly state: Reference<typeof SessionModels>["state"];
	readonly granted: ReadonlySet<string>;
	readonly models?: { readonly value: unknown };
};

/** How long the list and the models are waited for, in milliseconds. */
const LOOKUP_MS = 8000;

/** The order of the nearest model list; empty without one. Rejects when there is one that can't be read. */
export async function modelList(held: Holding | undefined | null, ctx: WorkerCtx): Promise<readonly ListEntry[]> {
	const ref = held?.things.get(MODEL_LISTS)?.at(-1)?.ref as ListRef | undefined;
	if (ref === undefined || !ref.granted.has("read")) return [];
	await until(ref.state, ({ kind }) => kind !== "loading", withAbortSignal(AbortSignal.timeout(LOOKUP_MS), ctx));
	const models = ref.models?.value;
	if (ref.state.value.kind !== "live" || checkValue(Entries, models) !== undefined) throw new Error("the model list can't be read");
	return models as readonly ListEntry[];
}

/** The models the session's agents may use now. An account that does not answer in time is left out. */
export async function modelsOnOffer(session: SessionId, host: Host, ctx: WorkerCtx): Promise<Rows> {
	return host.root(
		async (limited) => {
			const models = withTicks(await limited.get(SessionModels, { workspace: session, agents: "own" }), "worker");
			if (models === undefined) throw new Error("the session's models are not given to its worker");
			const some = withAbortSignal(AbortSignal.timeout(LOOKUP_MS / 2), limited);
			await until(models.complete, (complete) => complete, some).catch(() => undefined);
			return models.list({}, limited);
		},
		withAbortSignal(AbortSignal.timeout(LOOKUP_MS), ctx),
	);
}

/** Chooses `model` for `conversation`, as the session's agents may do themselves. */
export async function chooseModel(open: OpenHarness, conversation: ConversationKey, model: Choice, ctx: WorkerCtx): Promise<void> {
	const agent = open.objects === undefined ? undefined : withTicks(open.objects.agent, "configure");
	if (agent === undefined) throw new Error("the session's agents may not choose its model");
	await agent.setModel({ conversation, model: model as ModelChoice }, ctx);
}

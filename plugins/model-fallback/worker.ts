// The model change in a session's worker. It does one step at a time as `recovery.ts` says, and reads the facts anew
// before each, so that a person's message, choice or Stop in between always wins.
//
// Roam tells of a run's end only once and waits for nobody then. So the intent is stored before the failure is, in the
// hook that sees the answer, and the steps are found again from what is stored when the worker starts.

import {
	BACKGROUND_CONTEXT,
	contribute,
	type Context,
	type Ctx,
	defineFacet,
	type PiRoamPrincipal,
	reportError,
	type StoreSelf,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey, inputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	admitBySessionAccess,
	AgentDoc,
	AssistantEntry,
	type AssistantMessage,
	type ConversationId,
	type EntryId,
	defineDoc,
	defineExtension,
	GenerationTask,
	hook,
	type HookApi,
	LiveDoc,
	type Tx,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	HarnessPlugins,
	HeldThings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { StopsDoc } from "@earendil-works/pi-roam/v1/worker/sessions";
import { chooseModel, modelList, modelsOnOffer } from "./access.ts";
import { type Candidate, chainOf, type Choice, PAUSE_MS, pickNext, same, standingOf, withLimit } from "./choose.ts";
import { FallbackNote, type Note, Recovery } from "./contract.ts";
import { hasOutput, isLimit, resetIn } from "./limits.ts";
import { modelFallbackPlugin } from "./plugin.ts";
import { awayWith, type Facts, homeStep, nextStep, NOTHING, type State, triedIn, waitOf } from "./recovery.ts";
import { currentUsage } from "./usage.ts";

type WorkerCtx = Ctx<PiRoamPrincipal>;
type Failed = { readonly task: number; readonly detail: string | undefined };

const StateDoc = defineDoc<State>({
	kind: modelFallbackPlugin.id("state"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => structuredClone(NOTHING),
	checkpointWhen: () => true,
});

/** How Pi Roam begins the failure of a request whose summary failed. */
const COMPACTION = "Compaction failed: ";

/** How long Pi Roam may take to apply a chosen model. */
const APPLY_MS = 20_000;

/** More steps than a change of the model has. */
const STEPS_MAX = 12;

/** How long a message waits at most for the way home; it must not be slow because of that. */
const HOME_MS = 4000;

/** More failed attempts than a request has. */
const ATTEMPTS_MAX = 20;

/** The longest time a timer takes. */
const TIMER_MAX_MS = 2_000_000_000;

export default defineFacet((host) => {
	const name = modelFallbackPlugin.id("worker");
	let fallback: Fallback | undefined;
	contribute(host, name, (self) => {
		const mine = new Fallback(self);
		fallback = mine;
		self.contribute(HarnessPlugins, [defineExtension({ name, hooks: [mine.hooks] })]);
	});
	host.serve(
		Recovery,
		() => ({
			proceed: async ({ conversation, task }) => (await fallback?.proceed(conversationId(conversation), task)) ?? false,
		}),
		{ admit: admitBySessionAccess(Recovery) },
	);
});

class Fallback {
	readonly #harness;
	readonly #settings;
	readonly #held;
	readonly #runtime;
	readonly #busy;
	/** Counts up when the next turn may be the one to go home at. */
	readonly #turn;
	readonly #ended = new AbortController();
	/** What is under way, by conversation: one thing after another. */
	readonly #recovering = new Map<ConversationId, Promise<void>>();
	readonly #returning = new Map<ConversationId, Promise<void>>();
	/** Until when the way home is not looked for again. */
	readonly #notBefore = new Map<ConversationId, number>();
	/** The conversations whose work went on with another model and has no answer yet. */
	readonly #trying = new Set<ConversationId>();
	/** Whether the way home was not looked for because something ran. */
	#skipped = false;
	#timer: ReturnType<typeof setTimeout> | undefined;
	readonly hooks;

	constructor(self: StoreSelf<PiRoamPrincipal>) {
		this.#harness = self.registry(SessionHarness);
		this.#settings = self.registry(SessionSettings);
		this.#held = self.registry(HeldThings);
		this.#runtime = self.registry(WorkerRuntime);
		this.#busy = self.writable(0);
		this.#turn = self.writable(0);
		self.contribute(WorkerBusy, this.#busy);
		// Pi Roam waits for a part's `ready` before it places a message, and asks anew once the part was given again: the
		// one moment between two turns at which a model can change for the whole next turn.
		thingHarness(self, ModelProvider, () => ({
			ready: () => this.#beforeTurn(),
			again: againWhen([this.#turn], (turn) => turn),
		}));
		this.hooks = hook(GenerationTask, {
			afterResponse: (message, api) => this.#arm(message, api),
			onRunEnd: (end, api) => {
				const failed = end.kind === "unanswered" && end.reason === "model_error";
				void this.#recover(api.conversationId, failed ? { task: end.taskId, detail: end.detail } : undefined);
			},
		});
		self.onLive(async (ctx) => {
			try {
				for (let seen: OpenHarness | undefined; ; ) {
					const last = seen;
					seen = await until(this.#harness, (open) => open !== undefined && open !== last, ctx);
					await seen!.ready(ctx);
					// What a stopped worker left.
					for (const id of this.#conversations(true)) void this.#recover(id);
				}
			} finally {
				clearTimeout(this.#timer);
				this.#ended.abort();
			}
		});
	}

	/** Goes on with the model offered for `task`, for a person. */
	async proceed(id: ConversationId, task: number): Promise<boolean> {
		await this.#recovering.get(id);
		const open = this.#harness.value;
		if (open === undefined || open.closing) return false;
		const begun = await open.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const facts = await this.#factsIn(tx, id);
			const { plan, away } = plain(state);
			if (plan === null || !plan.offered || plan.task !== task || facts.running || facts.failure !== task) return false;
			if (facts.choice === undefined) return false;
			// The press is newer than any choice and any Stop before it.
			const until = same(facts.choice, plan.from) ? plan.until : 0;
			const set = same(facts.choice, plan.to);
			const pressed = { ...plan, from: { ...facts.choice }, stops: facts.stops, at: Date.now(), offered: false, set, until };
			state.plan = pressed;
			if (set) state.away = awayWith(away, pressed);
			state.tried = { first: facts.first, models: [] };
			return true;
		}, BACKGROUND_CONTEXT);
		if (begun) await this.#recover(id);
		return begun;
	}

	/** Keeps that a request failed, and whether because of a limit, before its run ends. */
	async #arm(message: AssistantMessage, api: HookApi): Promise<void> {
		const open = this.#harness.value;
		const error = message.errorMessage;
		if (open === undefined) return;
		if (message.stopReason !== "error" && message.stopReason !== "aborted") return this.#answered(open, api.conversationId);
		if (message.stopReason !== "error" || error === undefined) return;
		const { model, thinkingLevel } = await api.agent(BACKGROUND_CONTEXT);
		// A person's choice came while it was asked.
		if (model === undefined || model.modelId !== message.model) return;
		const shown = hasOutput(message.content) || (await shownBefore(api));
		const at = Date.now();
		const from: Choice = { provider: model.provider, model: model.modelId, thinking: thinkingLevel ?? "off" };
		await open.durable.commit(async (tx) => {
			const { count: stops } = await tx.doc(StopsDoc, api.conversationId);
			const state = await tx.doc(StateDoc, api.conversationId);
			const task = api.taskId;
			const output = shown || (state.armed?.task === task && state.armed.output);
			state.armed = { task, from, limit: isLimit(error), output, unsure: false, reset: resetIn(error, at) ?? null, stops, at };
		}, BACKGROUND_CONTEXT);
	}

	/** A model answered: from here on each one may be tried again. */
	async #answered(open: OpenHarness, id: ConversationId): Promise<void> {
		if (!this.#trying.delete(id)) return;
		await open.durable.commit(async (tx) => {
			(await tx.doc(StateDoc, id)).tried = { first: null, models: [] };
		}, BACKGROUND_CONTEXT);
	}

	/** Does the steps that are due in a conversation, after those under way. */
	#recover(id: ConversationId, failed?: Failed): Promise<void> {
		const before = Promise.all([this.#recovering.get(id), this.#returning.get(id)]);
		const now: Promise<void> = before
			.then(() => this.#root((ctx) => this.#steps(id, failed, ctx)))
			.catch((error: unknown) => this.#report("changing the model", error))
			.finally(() => {
				if (this.#recovering.get(id) === now) this.#recovering.delete(id);
				this.#count();
			});
		this.#recovering.set(id, now);
		this.#count();
		return now;
	}

	async #steps(id: ConversationId, failed: Failed | undefined, ctx: WorkerCtx): Promise<void> {
		const open = this.#harness.value;
		if (open === undefined || open.closing) return;
		if (failed?.detail?.startsWith(COMPACTION) && isLimit(failed.detail)) await this.#armFromEnd(open, id, failed.task, failed.detail, ctx);
		for (let count = 0; count < STEPS_MAX; count++) {
			const { state, facts } = await this.#read(open, id, ctx);
			const { plan } = state;
			if (state.tried.models.length > 0) this.#trying.add(id);
			switch (nextStep(state, facts, Date.now())) {
				case "none":
					if (state.away !== null || this.#skipped) {
						this.#skipped = false;
						this.#turn.set(this.#turn.value + 1);
					}
					return;
				case "over":
					await this.#drop(open, id, ctx);
					break;
				case "decide":
					await this.#decide(open, id, state, ctx);
					break;
				case "model":
					if (!(await this.#setting(open, id, ctx))) break;
					await chooseModel(open, conversationKey(id), plan!.to, ctx);
					await this.#chosen(id, plan!.from, ctx);
					break;
				case "apply":
					await open.ready(withAbortSignal(AbortSignal.timeout(APPLY_MS), ctx));
					break;
				case "late":
					await this.#offer(open, id, ctx);
					break;
				case "continue":
					await this.#goOn(open, id, ctx);
					break;
			}
		}
		throw new Error("the chosen model was not applied in time");
	}

	/** Keeps that the plan's model is set from here now; `false`: something else is due. */
	#setting(open: OpenHarness, id: ConversationId, ctx: WorkerCtx): Promise<boolean> {
		return open.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const { plan, away } = plain(state);
			if (plan === null || nextStep(state, await this.#factsIn(tx, id), Date.now()) !== "model") return false;
			state.plan = { ...plan, set: true };
			if (!plan.set) state.away = awayWith(away, plan);
			return true;
		}, ctx);
	}

	/** The failure of a summary that the request needed: no answer tells of it. */
	async #armFromEnd(open: OpenHarness, id: ConversationId, task: number, detail: string, ctx: WorkerCtx): Promise<void> {
		const at = Date.now();
		await open.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const { failure, stops, choice } = await this.#factsIn(tx, id);
			if (state.armed?.task === task || state.plan?.task === task || failure !== task || choice === undefined) return;
			state.armed = { task, from: { ...choice }, limit: true, output: false, unsure: true, reset: resetIn(detail, at) ?? null, stops, at };
		}, ctx);
	}

	/** Finds the next model for the armed failure and stores what happens with it. */
	async #decide(open: OpenHarness, id: ConversationId, before: State, ctx: WorkerCtx): Promise<void> {
		const { armed, away, limits } = before;
		const { task, from, reset, unsure, at } = armed!;
		const now = Date.now();
		const settings = this.#settings.value;
		const known = settings?.known === true ? settings : undefined;
		const name = known?.conversations.get(conversationKey(id))?.name;
		const main = known === undefined ? undefined : conversationId(known.main);
		// A subagent's report does not name a model that its main agent found used up.
		const others = name === undefined || main === undefined ? [] : (await this.#read(open, main, ctx)).state.limits;
		const { facts: failure } = await this.#read(open, id, ctx);
		const tried = [...triedIn(before, failure), { provider: from.provider, model: from.model }];
		const { session, host } = this.#runtime.value;
		const [usage, found] = await Promise.all([
			currentUsage(session, true, host, ctx),
			Promise.all([modelList(this.#held.value, ctx), modelsOnOffer(session, host, ctx)]).catch((error: unknown) => {
				this.#report("reading the models", error);
				return undefined;
			}),
		]);
		const [list, rows] = found ?? [[], []];
		const home = away !== null && same(away.model, from) ? away.home : from;
		const chain = chainOf(home, list, rows);
		const standing = standingOf(from, [], usage, now);
		const resetsAt = reset ?? (standing.kind === "limited" ? (standing.until ?? null) : null);
		const used = withLimit(limits, from, resetsAt ?? undefined, now);
		// The way home is closed until then, also when it is not certain that its account is at a limit.
		const closed = away === null ? [] : [{ ...away.home, until: away.until, exact: false }];
		const picked = pickNext(chain, [...used, ...others, ...closed], usage, now, tried);
		const [failed] = chainOf(from, [], rows);
		const fromName = failed === undefined ? from.model : titleOf(failed, chain);

		if (name !== undefined) {
			// Whoever sent it its work, as with Pi Roam's own report. What a person wrote to it has no one to report to.
			const first = { minEntryId: (failure.first ?? 0) as EntryId, order: "ascending" } as const;
			const asked = await (await open.durable.conversation(id, ctx))?.entries(first, 1, undefined, ctx);
			const author = failure.first === null ? undefined : inputAuthor(asked?.items[0]);
			const sender = author?.kind !== "conversation" ? undefined : author.main ? main : conversationId(author.conversation);
			const text = reportOf(name, fromName, resetsAt, picked, sender === main);
			const parent = sender === undefined ? undefined : await open.durable.conversation(sender, ctx);
			await open.durable.commit(async (tx) => {
				const state = await tx.doc(StateDoc, id);
				if (state.armed?.task !== task) return;
				const plugin = { kind: "plugin", plugin: modelFallbackPlugin.name, name: "Model fallback" } as const;
				const requestId = `${modelFallbackPlugin.name}:${id}:${task}`;
				// An archived one is done, maybe only just: a message would start it again.
				if (parent !== undefined && !this.#isArchived(parent.id)) await parent.admit(tx, { ...inputDraft(plugin, text, []), whenBusy: "steer", requestId });
				state.armed = null;
				if (!unsure) state.limits = used;
			}, ctx);
			return;
		}

		await open.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const facts = await this.#factsIn(tx, id);
			if (state.armed?.task !== task || nextStep(state, facts, Date.now()) !== "decide") return;
			const why = waitOf(state.armed, now);
			state.armed = null;
			state.plan = null;
			if (!unsure) state.limits = used;
			if (picked.next === undefined) {
				await note(tx, id, { kind: "none", from: fromName, reset: picked.earliest ?? null });
				return;
			}
			const to = picked.next.choice;
			const names = { from: fromName, to: titleOf(picked.next, chain) };
			const until = used.find((each) => same(each, from))!.until;
			state.plan = { task, from, to, names, reset: resetsAt, stops: facts.stops, at, offered: why !== undefined, set: false, until };
			state.tried = { first: facts.first, models: tried };
			if (why !== undefined) await note(tx, id, { kind: "offer", ...names, reset: resetsAt, task, why });
		}, ctx);
	}

	/** Lets a person decide about a change that a stopped worker left unfinished for long. */
	async #offer(open: OpenHarness, id: ConversationId, ctx: WorkerCtx): Promise<void> {
		await open.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const { plan } = plain(state);
			if (plan === null || nextStep(state, await this.#factsIn(tx, id), Date.now()) !== "late") return;
			state.plan = { ...plan, offered: true };
			await note(tx, id, { kind: "offer", ...plan.names, reset: plan.reset, task: plan.task, why: "late" });
		}, ctx);
	}

	/** Starts the run again, if nothing came in between up to this very commit. */
	async #goOn(open: OpenHarness, id: ConversationId, ctx: WorkerCtx): Promise<void> {
		const conversation = await open.durable.conversation(id, ctx);
		await open.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const { plan } = plain(state);
			if (conversation === undefined || plan === null || nextStep(state, await this.#factsIn(tx, id), Date.now()) !== "continue") return;
			const { names, reset, task } = plan;
			// First: a submission reads, which no commit may do after it wrote an entry.
			await conversation.admit(tx, { type: "continue", requestId: `${modelFallbackPlugin.name}:${task}` });
			state.plan = null;
			await note(tx, id, { kind: "switched", ...names, reset, continued: true });
		}, ctx);
	}

	/** Forgets what a person's message, choice or Stop overtook, and says so if the model is another one now. */
	async #drop(open: OpenHarness, id: ConversationId, ctx: WorkerCtx): Promise<void> {
		await open.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const facts = await this.#factsIn(tx, id);
			if (nextStep(state, facts, Date.now()) !== "over") return;
			const { plan } = plain(state);
			state.armed = null;
			state.plan = null;
			if (plan?.set && same(facts.choice, plan.to))
				await note(tx, id, { kind: "switched", ...plan.names, reset: plan.reset, continued: false });
		}, ctx);
	}

	/** Before a message starts a turn: back to the model a person chose, where its limit is over. */
	async #beforeTurn(): Promise<void> {
		const open = this.#harness.value;
		if (open === undefined || open.closing) return;
		// A change under way waits for Pi Roam to be ready itself, and a Stop of what runs must not wait for this.
		const ids = this.#conversations(false).filter((id) => !this.#recovering.has(id));
		const now = await Promise.all(ids.map((id) => this.#read(open, id, BACKGROUND_CONTEXT)));
		this.#skipped = now.some(({ facts }) => facts.running);
		if (!this.#skipped) await Promise.all(ids.map((id) => this.#goHome(id)));
	}

	#goHome(id: ConversationId): Promise<void> {
		const under = this.#returning.get(id);
		if (under !== undefined) return under;
		const now = this.#root((ctx) => this.#home(id, ctx), AbortSignal.timeout(HOME_MS))
			.catch((error: unknown) => this.#report("returning to the first model", error))
			.finally(() => this.#returning.delete(id));
		this.#returning.set(id, now);
		return now;
	}

	async #home(id: ConversationId, ctx: WorkerCtx): Promise<void> {
		const open = this.#harness.value;
		if (open === undefined || open.closing) return;
		const { state, facts } = await this.#read(open, id, ctx);
		const now = Date.now();
		const step = homeStep(state, facts, now);
		if (step === "none") return;
		if (step === "forget") {
			await open.durable.commit(async (tx) => {
				const fresh = await tx.doc(StateDoc, id);
				if (homeStep(fresh, await this.#factsIn(tx, id), now) === "forget") fresh.away = null;
			}, ctx);
			return;
		}
		if (step !== "look") return this.#lookAgain(id, step.until);
		const notBefore = this.#notBefore.get(id);
		if (notBefore !== undefined && notBefore > now) return;
		const { home, model } = state.away!;
		const { session, host } = this.#runtime.value;
		const [usage, rows] = await Promise.all([currentUsage(session, false, host, ctx), modelsOnOffer(session, host, ctx)]);
		const [candidate] = chainOf(home, [], rows);
		const standing = standingOf(home, state.limits, usage, now);
		if (candidate === undefined || standing.kind !== "free")
			return this.#lookAgain(id, (standing.kind === "free" ? undefined : standing.until) ?? now + PAUSE_MS);
		// Looked at again: a turn may have started meanwhile, and none changes its model.
		const again = await this.#read(open, id, ctx);
		if (homeStep(again.state, again.facts, now) !== "look") return;
		await chooseModel(open, conversationKey(id), home, ctx);
		await this.#chosen(id, model, ctx);
		await open.durable.commit(async (tx) => {
			const fresh = await tx.doc(StateDoc, id);
			if (fresh.away === null) return;
			fresh.away = null;
			await note(tx, id, { kind: "returned", to: candidate.name, model: { provider: home.provider, model: home.model } });
		}, ctx);
	}

	/** Lets a turn after `at` look for the way home. */
	#lookAgain(id: ConversationId, at: number): void {
		this.#notBefore.set(id, at);
		this.#schedule();
	}

	/** Waits for the first of the times in `#notBefore`. */
	#schedule(): void {
		clearTimeout(this.#timer);
		if (this.#notBefore.size === 0) return;
		const first = Math.min(...this.#notBefore.values());
		const wait = Math.min(Math.max(first - Date.now(), 0) + 1000, TIMER_MAX_MS);
		this.#timer = setTimeout(() => {
			const now = Date.now();
			for (const [each, time] of this.#notBefore) if (time <= now) this.#notBefore.delete(each);
			this.#schedule();
			this.#turn.set(this.#turn.value + 1);
		}, wait);
		this.#timer.unref();
	}

	/** Waits until the conversation's choice is no longer `old`. */
	async #chosen(id: ConversationId, old: Choice, ctx: WorkerCtx): Promise<void> {
		await until(this.#settings, () => !same(this.#choiceOf(id), old), withAbortSignal(AbortSignal.timeout(APPLY_MS), ctx));
	}

	/** The model chosen for a conversation, by itself or, for the main one, with the session. */
	#choiceOf(id: ConversationId): Choice | undefined {
		const settings = this.#settings.value;
		if (!settings?.known) return undefined;
		const key = conversationKey(id);
		return settings.conversations.get(key)?.model ?? (key === settings.main ? settings.model : undefined) ?? undefined;
	}

	#isArchived(id: ConversationId): boolean {
		const settings = this.#settings.value;
		return settings?.known === true && settings.conversations.get(conversationKey(id))?.archived === true;
	}

	/** The session's conversations, with its subagents or without. */
	#conversations(subagents: boolean): ConversationId[] {
		const settings = this.#settings.value;
		if (!settings?.known) return [];
		const keys = new Set<ConversationKey>([settings.main]);
		for (const [key, { name, archived }] of settings.conversations)
			if (name === undefined || (subagents && !archived)) keys.add(key);
		return [...keys].map(conversationId);
	}

	#read(open: OpenHarness, id: ConversationId, ctx: Context): Promise<{ state: State; facts: Facts }> {
		return open.durable.commit(
			async (tx) => ({ state: plain(await tx.doc(StateDoc, id)), facts: await this.#factsIn(tx, id) }),
			ctx,
		);
	}

	async #factsIn(tx: Tx, id: ConversationId): Promise<Facts> {
		const live = await tx.doc(LiveDoc, id);
		const { model, thinkingLevel } = await tx.doc(AgentDoc, id);
		const agent: Choice | undefined =
			model === undefined ? undefined : { provider: model.provider, model: model.modelId, thinking: thinkingLevel ?? "off" };
		return {
			running: live.run !== undefined,
			failure: live.runFailure?.taskId,
			first: live.runFailure?.first ?? null,
			limited: live.runFailure?.reason === "model_error" && isLimit(live.runFailure.detail),
			stops: (await tx.doc(StopsDoc, id)).count,
			choice: this.#choiceOf(id) ?? agent,
			agent,
		};
	}

	#root(work: (ctx: WorkerCtx) => Promise<void>, limit = this.#ended.signal): Promise<void> {
		return this.#runtime.value.host.root(work, withAbortSignal(AbortSignal.any([this.#ended.signal, limit]), BACKGROUND_CONTEXT));
	}

	/** The worker stays while it changes a model. */
	#count(): void {
		if (!this.#ended.signal.aborted) this.#busy.set(this.#recovering.size);
	}

	#report(what: string, error: unknown): void {
		// A session that closes refuses its reads: no failure.
		if (this.#ended.signal.aborted || this.#harness.value?.closing !== false) return;
		reportError(`model-fallback: ${what}`, error, BACKGROUND_CONTEXT);
	}
}

/** A copy of what is kept. A document read in a commit is a proxy, and so is each part of it: neither leaves the commit. */
function plain(state: State): State {
	return { ...structuredClone(NOTHING), ...(JSON.parse(JSON.stringify(state)) as State) };
}

/** Whether an earlier attempt at the same request showed something, also one that a stopped worker left half done. */
async function shownBefore(api: HookApi): Promise<boolean> {
	const { items } = await api.entries({}, ATTEMPTS_MAX, undefined, BACKGROUND_CONTEXT);
	for (const entry of items) {
		// What people only see says nothing about the request, except the note after which another model began.
		if (entry.kind !== FallbackNote.kind && (entry.model === undefined || entry.model[0]?.role === "system")) continue;
		const message = entry.kind === AssistantEntry.kind ? entry.model?.[0] : undefined;
		if (message?.role !== "assistant" || (message.stopReason !== "error" && message.stopReason !== "aborted")) return false;
		if (hasOutput(message.content)) return true;
	}
	return false;
}

function note(tx: Tx, id: ConversationId, data: Note) {
	return tx.appendEntry(FallbackNote, id, { data });
}

/** A model's name, with its account where the same model is there from several. */
function titleOf({ choice, name, account }: Candidate, chain: readonly Candidate[]): string {
	const twins = chain.filter((each) => each.choice.model === choice.model).length > 1;
	return twins ? `${name} (${account})` : name;
}

/**
 * What the main agent is told of a subagent that reached a limit, beside Pi Roam's own report of the failure, which can't
 * be added to. Nothing starts the subagent again but the main agent.
 */
function reportOf(name: string, from: string, reset: number | null, picked: ReturnType<typeof pickNext>, main: boolean): string {
	const time = (ms: number) => new Date(ms).toISOString();
	const resets = reset === null ? "" : `, which resets at ${time(reset)}`;
	const first = `About the failure of subagent "${name}": ${from} has reached its usage limit${resets}. The subagent was not started again.`;
	if (picked.next === undefined) {
		const earliest = picked.earliest === undefined ? "" : `; the earliest reset is at ${time(picked.earliest)}`;
		return `${first} No other model of the model list can be used now${earliest}.`;
	}
	const next = `${first} The next model to use is ${JSON.stringify(picked.next.choice)}.`;
	if (!main) return `${next} Only the main agent can give the subagent another model.`;
	return `${next} To let the subagent go on, give it this model with pi__subagents__tools__update, then send it a message: what it finished is in its conversation. If it is archived, start a new one with this model.`;
}

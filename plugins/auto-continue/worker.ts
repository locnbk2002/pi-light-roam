// The waiting in a session's worker. A durable task of Pi Roam's own sleeps until the reset: it outlives a restart, and the
// server starts the worker again for it. The message that lets the work go on and the end of the task are one commit, which
// also checks that nobody did anything since, so the session goes on once or not at all.

import {
	BACKGROUND_CONTEXT,
	contribute,
	type Context,
	defineFacet,
	epochOf,
	obj,
	type PiRoamPrincipal,
	type RequestId,
	reportError,
	SessionRequestWrites,
	type StoreSelf,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	type ConversationKey,
	conversationKey,
	inputAuthor,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	AgentDoc,
	AssistantEntry,
	chord,
	type ConversationId,
	defineDoc,
	defineExtension,
	defineSignal,
	defineTask,
	type EntryId,
	type EntryRecord,
	type GenerationCheckpoint,
	GenerationTask,
	hook,
	LiveDoc,
	raiseAsAgents,
	RequestSettled,
	type TaskId,
	type TaskRuntime,
	type Tx,
	withRequestInvocation,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { StopsDoc } from "@earendil-works/pi-roam/v1/worker/sessions";
import { GaveUp, type Note, WaitNote, type Waiting, Waits } from "./contract.ts";
import { fallbackIn } from "./fallback.ts";
import { isResetLimit, resetIn } from "./limits.ts";
import { autoContinuePlugin } from "./plugin.ts";
import { attemptsIn, type Facts, hasOutput, type Model, resumeAt, same, type Seen, stands, TRIES_MAX, type Wait } from "./rules.ts";
import { usedUpUntil } from "./usage.ts";

type State = {
	wait: Wait | null;
	/** The last failure that was looked at: each one is waited for once. */
	seen: number;
	/** The task whose request reached a limit last, and the model it was sent to. */
	limited: (Model & { readonly task: number; readonly error: string }) | null;
	/** How often the session went on since a model last answered. */
	tries: number;
};

const StateDoc = defineDoc<State>({
	kind: autoContinuePlugin.id("state"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ wait: null, seen: -1, limited: null, tries: 0 }),
	checkpointWhen: () => true,
});

type Input = { readonly failed: number; readonly reset: number | null; readonly tries: number };
/** `alone`: the time of another model passed and no change came of it, so only the own model's reset counts. */
type Plan = { tries: number; reset: number | null; noted: boolean; alone?: boolean };
type Phase =
	| ({ phase: "settle" } & Plan)
	| ({ phase: "plan" } & Plan)
	/** `early`: the model that is still at its limit then, while the model change may have another one. */
	| ({ phase: "due"; early: Model | null } & Plan)
	| { phase: "ask" }
	| { phase: "answered"; request: RequestId };
type Runtime = TaskRuntime<Input, Phase, null, object>;

/** "Continue now". */
const Now = defineSignal({ name: autoContinuePlugin.id("now"), version: 1, schema: obj({}) });

/** How long the model change of `locbt.model-fallback` has the floor before this plugin looks. */
const SETTLE_MS = 20_000;

/** How long after a new choice of the model it is looked who made it: a note of the model change follows its choice. */
const CHOICE_MS = 5000;

/** How old a failure may be that a stopped worker had not looked at. An older one was there before this plugin. */
const FRESH_MS = 15 * 60_000;

/** How many entries are read back. */
const ENTRIES = 50;

/** The conversations that wait, for the page. */
const Published = autoContinuePlugin.registry<readonly Waiting[], readonly Waiting[]>("waiting", { version: 1 });

const ASKING = autoContinuePlugin.id("asking");

const AUTHOR = { kind: "plugin", plugin: autoContinuePlugin.name, name: "Auto-continue" } as const;

const GO_ON =
	"A usage limit of the model stopped your last run before it was done. The limit should be over now. " +
	"Go on with that work; if a person's message was waiting too, that one comes first. " +
	"First look at what is done already: the results of finished tool calls are in this conversation, so do not " +
	"make those calls again, and check the effect of a call that has no result before you repeat it. " +
	"What waits for a person's answer or approval still waits for it.";

export default defineFacet((host) => {
	const name = autoContinuePlugin.id("worker");
	let waiter: Waiter | undefined;
	host.serve(Published, { compose: (table) => table[0]?.value ?? [] });
	contribute(host, name, (self) => {
		const mine = new Waiter(self);
		waiter = mine;
		self.contribute(HarnessPlugins, [defineExtension({ name, hooks: [mine.hooks], tasks: [mine.task] })]);
	});
	host.serve(
		Waits,
		(_params, _principal, _admitted, self) => {
			const published = self.registry(Published);
			return {
				waits: () => self.derive([published], ([waits]) => [...waits]),
				proceed: async ({ conversation, task }, ctx) =>
					(await waiter?.proceed(conversationId(conversation), task, ctx)) ?? false,
				cancel: async ({ conversation, task }) => (await waiter?.cancel(conversationId(conversation), task)) ?? false,
			};
		},
		{ admit: admitBySessionAccess(Waits) },
	);
});

class Waiter {
	readonly #harness;
	readonly #settings;
	readonly #runtime;
	readonly #published;
	readonly #waits = new Map<ConversationId, Wait>();
	/** The conversations whose Stops are heard, each until its session closes. */
	readonly #watched = new Map<ConversationId, OpenHarness>();
	#timer: ReturnType<typeof setTimeout> | undefined;
	#ended = false;
	readonly task;
	readonly hooks;

	constructor(self: StoreSelf<PiRoamPrincipal>) {
		this.#harness = self.registry(SessionHarness);
		this.#settings = self.registry(SessionSettings);
		this.#runtime = self.registry(WorkerRuntime);
		this.#published = self.writable<readonly Waiting[]>([]);
		self.contribute(Published, this.#published);
		this.task = defineTask<Input, Phase, null>({
			name: autoContinuePlugin.id("wait"),
			version: 1,
			initial: ({ reset, tries }) => ({ phase: "settle", reset, tries, noted: false }),
			phases: {
				settle: ({ state: { checkpoint } }, runtime, context) =>
					runtime.sleepUntil(runtime.now() + SETTLE_MS, { ...checkpoint, phase: "plan" }, context),
				plan: ({ input, state: { checkpoint } }, runtime, context) => this.#plan(input, checkpoint, runtime, context),
				due: ({ input, state: { checkpoint, wake } }, runtime, context) =>
					this.#due(input, checkpoint, wake?.reason === "signal", runtime, context),
				ask: ({ input }, runtime, context) => this.#ask(input, runtime, context),
				answered: async ({ input, state: { checkpoint } }, runtime, context) => {
					const settled = await runtime.readSignal(RequestSettled, checkpoint.request, context);
					const answer = settled?.kind === "value" && settled.value.status === "resolved" ? settled.value.result : undefined;
					const yes = typeof answer === "object" && answer !== null && "proceed" in answer && answer.proceed === true;
					await (yes ? this.#goOn(input, 0, runtime, context) : this.#end(input, runtime, context));
				},
			},
			abort: async (_task, runtime, context) => {
				const model = await runtime.memo<string>(ASKING, context);
				if (model !== undefined) await this.#withdraw(model, runtime, context);
				await runtime.commit(async (tx) => {
					await forget(tx, runtime.conversationId, runtime.taskId);
					return { status: "terminal", outcome: { status: "aborted" } };
				}, context);
				await this.#publish(runtime.conversationId);
			},
		});
		this.hooks = hook(GenerationTask, {
			// A run that somebody else started ends the waiting.
			beforeRequest: (_request, api) => {
				if (this.#waits.has(api.conversationId)) void this.#check(api.conversationId);
				return undefined;
			},
			afterResponse: async (message, api, context) => {
				const error = message.errorMessage;
				if (message.stopReason === "error" && error !== undefined && isResetLimit(error))
					await this.#limited(api.conversationId, api.taskId, error, context);
			},
			onRunEnd: (end, api) => {
				if (end.kind === "unanswered" && end.reason === "model_error" && isResetLimit(end.detail))
					void this.#begin(api.conversationId, false);
				// A run can also end before it asked a model.
				else if (this.#waits.has(api.conversationId)) void this.#check(api.conversationId);
			},
		});
		self.on(this.#settings, () => {
			clearTimeout(this.#timer);
			if (this.#waits.size === 0 || this.#ended) return;
			this.#timer = setTimeout(() => {
				for (const id of this.#waits.keys()) void this.#check(id);
			}, CHOICE_MS);
			this.#timer.unref();
		});
		self.onLive(async (ctx) => {
			try {
				for (let seen: OpenHarness | undefined; ; ) {
					const last = seen;
					seen = await until(this.#harness, (open) => open !== undefined && open !== last, ctx);
					await seen!.ready(ctx);
					// What a stopped worker left.
					for (const id of this.#conversations()) void this.#takeUp(id);
				}
			} finally {
				this.#ended = true;
				clearTimeout(this.#timer);
			}
		});
	}

	/** "Continue now": `false` when it does not wait for that any more. */
	async proceed(id: ConversationId, failed: number, context: Context): Promise<boolean> {
		const open = this.#open();
		const wait = this.#waits.get(id);
		if (open === undefined || wait === undefined || wait.failed !== failed || wait.at === null) return false;
		return (await open.durable.signal(wait.waiter as TaskId, Now, String(wait.round), {}, context)) === "delivered";
	}

	/** "Do not continue". */
	async cancel(id: ConversationId, failed: number): Promise<boolean> {
		return (await this.#drop(id, (wait) => wait.failed === failed)) === true;
	}

	/** Goes on in a new worker with what a stopped one left. */
	async #takeUp(id: ConversationId): Promise<void> {
		const open = this.#open();
		const wait = (await open?.durable.snapshot(StateDoc, id, BACKGROUND_CONTEXT))?.wait ?? undefined;
		const waiter = wait && (await open?.durable.getTask(wait.waiter as TaskId, BACKGROUND_CONTEXT));
		// A task that broke waits for nothing any more.
		if (wait !== undefined && (waiter === undefined || waiter.state.status === "terminal")) await this.cancel(id, wait.failed);
		else await this.#check(id);
		await this.#begin(id, true);
	}

	/**
	 * Keeps which model a request that reached a limit was sent to. Only the task itself knows: a person may have chosen
	 * another one meanwhile, and the answer names no account.
	 */
	async #limited(id: ConversationId, task: TaskId, error: string, context: Context): Promise<void> {
		await this.#tried("keeping whose limit it is", async () => {
			await this.#open()?.durable.commit(async (tx) => {
				const checkpoint = (await tx.task(task))?.state.checkpoint as GenerationCheckpoint | undefined;
				const model = checkpoint !== undefined && "model" in checkpoint ? checkpoint.model : undefined;
				const state = await tx.doc(StateDoc, id);
				state.limited = model === undefined ? null : { task, error, provider: model.provider, model: model.modelId };
			}, context);
		});
	}

	/** Starts to wait for the failure the conversation stands at, if it is a limit and was not looked at before. */
	async #begin(id: ConversationId, late: boolean): Promise<void> {
		const open = this.#open();
		if (open === undefined) return;
		await this.#tried("starting to wait", async () => {
			const before = await open.durable.commit(async (tx) => {
				const { run, runFailure: failure } = await tx.doc(LiveDoc, id);
				const state = await tx.doc(StateDoc, id);
				if (run !== undefined || failure?.reason !== "model_error" || !isResetLimit(failure.detail)) return undefined;
				const { taskId: failed, first } = failure;
				// A subagent's parent hears of the failure and decides.
				if (state.seen === failed || this.#isSubagent(id) || (await tx.conversation(id))?.owner !== undefined) return undefined;
				const { items } = await tx.scanEntries({ conversationId: id, order: "descending" }, ENTRIES);
				const { output, progress } = attemptsIn(items.map(seenOf), first);
				const at = (await tx.task(failed))?.endedAt;
				if (late && (at === undefined || Date.now() - at > FRESH_MS)) return undefined;
				const { run: stopped } = await tx.doc(StopsDoc, id);
				const { choice, stops } = await this.#facts(tx, id);
				const author = first === undefined ? undefined : inputAuthor(await tx.entry(first));
				const mine = author?.kind === "plugin" && author.plugin === autoContinuePlugin.name;
				const tries = mine && !progress ? state.tries : 0;
				const old = state.wait?.waiter;
				state.seen = failed;
				state.wait = null;
				// Once an answer had begun, or after a Stop in the moment since, a person decides.
				const wasStopped = stopped !== undefined && stopped.id === (stopped.kind === "task" ? failed : failure.inputs[0]);
				if (output || choice === undefined || wasStopped) return old;
				// Another model was chosen in that moment, or it is not known whose limit it is: the task of a request that was
				// tried again can also fail at a summary, which has its own words.
				const { limited } = plainOf(state);
				if (limited?.task !== failed || limited.error !== failure.detail || !same(limited, choice)) return old;
				const input = { failed, reset: resetIn(failure.detail!, at ?? Date.now()) ?? null, tries };
				const ownership = { kind: "conversation" } as const;
				const waiter = await tx.createTask(this.task, input, { ownership, conversationId: id, background: true });
				const from = { provider: choice.provider, model: choice.model };
				state.wait = { failed, from, stops, last: items[0]?.id ?? 0, waiter, round: 0, at: null };
				return old;
			}, BACKGROUND_CONTEXT);
			if (before !== undefined) await open.durable.abortTask(before as TaskId, BACKGROUND_CONTEXT);
			await this.#publish(id);
		});
	}

	/** Decides when to go on, and says so once. */
	async #plan(input: Input, plan: Plan, runtime: Runtime, context: Context): Promise<void> {
		const id = runtime.conversationId;
		const { failed } = input;
		const { tries } = plan;
		const before = await this.#read(id, failed, context);
		if (before === undefined) return this.#end(input, runtime, context);
		const { choice, earliest } = before;
		const own = plan.reset ?? (await this.#usedUp(choice, context));
		const giveUp = tries >= TRIES_MAX;
		// Another model may be free first, and the model change may go back to it then.
		const others = plan.alone !== true && earliest !== undefined && (own === undefined || earliest < own);
		const at = resumeAt(others ? earliest : own, tries, runtime.now(), `${this.#runtime.value.session} ${id}`);
		const model = this.#nameOf(choice, runtime);
		await runtime.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			if (!stands(plainOf(state).wait, failed, await this.#facts(tx, id))) return over(state, failed);
			const round = state.wait!.round + 1;
			Object.assign(state.wait!, { at: giveUp ? null : at, round });
			if (giveUp) {
				await note(tx, id, { kind: "gave-up", model });
				return { status: "running", checkpoint: { phase: "ask" } };
			}
			if (!plan.noted) await note(tx, id, { kind: "waits", model, reset: own ?? null, task: failed });
			const due = others ? { early: choice, reset: own ?? null } : { early: null, reset: null };
			const checkpoint = { phase: "due", ...due, tries, noted: true } as const;
			return { status: "sleeping", until: at, signals: [Now.key(String(round))], checkpoint };
		}, context);
		await this.#publish(id);
	}

	/** The time has come, or a person pressed. */
	async #due(input: Input, plan: Plan & { early: Model | null }, pressed: boolean, runtime: Runtime, context: Context): Promise<void> {
		// The model change returns to the first model here, where that one is free again.
		await this.#open()?.ready(context);
		const now = await this.#read(runtime.conversationId, input.failed, context);
		if (now === undefined) return this.#end(input, runtime, context);
		if (!pressed && plan.early !== null && same(now.choice, plan.early)) {
			// Nothing changed the model, so the session waits for its own.
			const checkpoint = { phase: "plan", tries: plan.tries, reset: plan.reset, noted: true, alone: true } as const;
			return void (await runtime.commit(() => ({ status: "running", checkpoint }), context));
		}
		const reset = pressed ? undefined : await this.#usedUp(now.choice, context);
		if (reset === undefined) return this.#goOn(input, pressed ? 0 : plan.tries + 1, runtime, context);
		const checkpoint = { phase: "plan", tries: plan.tries + 1, reset, noted: true } as const;
		await runtime.commit(() => ({ status: "running", checkpoint }), context);
	}

	/** Lets the work go on, if nothing came in between up to this very commit. */
	async #goOn({ failed }: Input, tries: number, runtime: Runtime, context: Context): Promise<void> {
		const id = runtime.conversationId;
		await this.#open()?.ready(context);
		const conversation = (await runtime.conversation(id, context))!;
		await runtime.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			if (!stands(plainOf(state).wait, failed, await this.#facts(tx, id))) return over(state, failed);
			await conversation.admit(tx, { ...inputDraft(AUTHOR, GO_ON, []), requestId: `${autoContinuePlugin.name}:${failed}` });
			state.tries = tries;
			return over(state, failed);
		}, context);
		await this.#publish(id);
	}

	/** Asks a person, in the chat and in the Inbox, whether to go on after all. */
	async #ask(input: Input, runtime: Runtime, context: Context): Promise<void> {
		const id = runtime.conversationId;
		const now = await this.#read(id, input.failed, context);
		if (now === undefined) return this.#end(input, runtime, context);
		let request: RequestId;
		try {
			// Kept first: who ends this task finds the question, also one whose receipt never came.
			request = await this.#raise(await runtime.memo(ASKING, this.#nameOf(now.choice, runtime), context), runtime, context);
		} catch (error) {
			if (context.abortSignal?.aborted) throw error;
			this.#report("asking in the Inbox", error);
			return this.#end(input, runtime, context);
		}
		const checkpoint = { phase: "answered", request } as const;
		await runtime.commit(() => ({ status: "sleeping", signals: [RequestSettled.key(request)], checkpoint }), context);
	}

	async #end({ failed }: Input, runtime: Runtime, context: Context): Promise<void> {
		const id = runtime.conversationId;
		await runtime.commit(async (tx) => over(await tx.doc(StateDoc, id), failed), context);
		await this.#publish(id);
	}

	/** Ends the waiting where a person's message, Stop or choice overtook it. */
	async #check(id: ConversationId): Promise<void> {
		await this.#drop(id, (wait, facts) => !stands(wait, wait.failed, facts));
	}

	async #drop(id: ConversationId, when: (wait: Wait, facts: Facts) => boolean): Promise<boolean | undefined> {
		const open = this.#open();
		if (open === undefined) return undefined;
		return this.#tried("ending the wait", async () => {
			const waiter = await open.durable.commit(async (tx) => {
				const state = await tx.doc(StateDoc, id);
				const { wait } = plainOf(state);
				if (wait === null) return undefined;
				const facts = await this.#facts(tx, id);
				if (when(wait, facts)) return wait.waiter;
				await adopt(tx, id, state, facts);
				return undefined;
			}, BACKGROUND_CONTEXT);
			if (waiter === undefined) return false;
			// The task first: a worker that stops in between still finds the wait, and with it the task and its question.
			const ended = await open.durable.abortTask(waiter as TaskId, BACKGROUND_CONTEXT);
			await open.durable.commit((tx) => forget(tx, id, waiter), BACKGROUND_CONTEXT);
			await this.#publish(id);
			// "terminal": the work went on a moment before.
			return ended === "marked";
		});
	}

	/** The model the conversation waits with and what the model change said; `undefined`: it waits no more. */
	async #read(
		id: ConversationId,
		failed: number,
		context: Context,
	): Promise<{ readonly choice: Model; readonly earliest: number | undefined } | undefined> {
		return this.#open()?.durable.commit(async (tx) => {
			const state = await tx.doc(StateDoc, id);
			const { wait } = plainOf(state);
			const facts = await this.#facts(tx, id);
			if (!stands(wait, failed, facts) || facts.choice === undefined) return undefined;
			const { earliest } = fallbackIn(await since(tx, id, wait.last));
			await adopt(tx, id, state, facts);
			return { choice: { provider: facts.choice.provider, model: facts.choice.model }, earliest };
		}, context);
	}

	async #facts(tx: Tx, id: ConversationId): Promise<Facts> {
		const { run, runFailure } = await tx.doc(LiveDoc, id);
		const { model } = await tx.doc(AgentDoc, id);
		const { count: stops } = await tx.doc(StopsDoc, id);
		const { wait } = await tx.doc(StateDoc, id);
		const agent = model === undefined ? undefined : { provider: model.provider, model: model.modelId };
		const returned = wait === null ? undefined : fallbackIn(await since(tx, id, wait.last)).returned;
		return { running: run !== undefined, failure: runFailure?.taskId, stops, choice: this.#choiceOf(id) ?? agent, returned };
	}

	/** The model chosen for a conversation, by itself or, for the main one, with the session. */
	#choiceOf(id: ConversationId): Model | undefined {
		const settings = this.#settings.value;
		if (!settings?.known) return undefined;
		const key = conversationKey(id);
		return settings.conversations.get(key)?.model ?? (key === settings.main ? settings.model : undefined) ?? undefined;
	}

	#nameOf({ provider, model }: Model, runtime: Runtime): string {
		return runtime.models.getModel(provider, model)?.name ?? model;
	}

	#isSubagent(id: ConversationId): boolean {
		const settings = this.#settings.value;
		return settings?.known === true && settings.conversations.get(conversationKey(id))?.name !== undefined;
	}

	#conversations(): ConversationId[] {
		const settings = this.#settings.value;
		if (!settings?.known) return [];
		const keys = new Set<ConversationKey>([settings.main]);
		for (const [key, { name }] of settings.conversations) if (name === undefined) keys.add(key);
		return [...keys].map(conversationId);
	}

	#usedUp(model: Model, context: Context): Promise<number | undefined> {
		const { session, host } = this.#runtime.value;
		return chord((ctx) => usedUpUntil(session, model, host, ctx), context);
	}

	/** Raises the question of a task. The same task always gets the same one. */
	async #raise(model: string, { conversationId, taskId }: Runtime, context: Context): Promise<RequestId> {
		const why = "The session went on several times after a usage limit and was stopped again each time.";
		const origin = { conversationId, callId: autoContinuePlugin.name, taskId };
		return (await raiseAsAgents(GaveUp, { input: { model }, why }, withRequestInvocation(origin, context))).request;
	}

	async #withdraw(model: string, runtime: Runtime, context: Context): Promise<void> {
		const { session } = this.#runtime.value;
		try {
			const request = await this.#raise(model, runtime, context);
			await chord(async (ctx) => (await ctx.get(SessionRequestWrites, { session })).withdraw({ request }, ctx), context);
		} catch (error) {
			this.#report("taking the question back", error);
		}
	}

	/** A Stop while it waits starts no run, so nothing else would tell of it. */
	async #watchStops(id: ConversationId): Promise<void> {
		const open = this.#open();
		if (open === undefined || this.#watched.get(id) === open) return;
		this.#watched.set(id, open);
		// An observer may not call the session itself.
		const advance = () => void setImmediate(() => this.#waits.has(id) && void this.#check(id));
		const end = () => void this.#watched.delete(id);
		if ((await open.durable.observeDoc(StopsDoc, id, { advance, end }, BACKGROUND_CONTEXT)) === undefined) end();
		// A Stop may have come just before.
		advance();
	}

	/** Shows the page what is stored now. */
	async #publish(id: ConversationId): Promise<void> {
		const wait = (await this.#open()?.durable.snapshot(StateDoc, id, BACKGROUND_CONTEXT))?.wait ?? null;
		if (wait === null) this.#waits.delete(id);
		else {
			this.#waits.set(id, wait);
			await this.#watchStops(id);
		}
		if (this.#ended) return;
		this.#published.set(
			[...this.#waits].flatMap(([each, { failed, at }]) =>
				at === null ? [] : [{ conversation: conversationKey(each), task: failed, at: epochOf(at) }],
			),
		);
	}

	#open(): OpenHarness | undefined {
		const open = this.#harness.value;
		return open === undefined || open.closing ? undefined : open;
	}

	async #tried<T>(what: string, work: () => Promise<T>): Promise<T | undefined> {
		try {
			return await work();
		} catch (error) {
			this.#report(what, error);
			return undefined;
		}
	}

	#report(what: string, error: unknown): void {
		// A session that closes refuses its reads: no failure.
		if (this.#ended || this.#open() === undefined) return;
		reportError(`auto-continue: ${what}`, error, BACKGROUND_CONTEXT);
	}
}

/** Forgets the wait for `failed`, and ends its task. */
function over(state: State, failed: number) {
	if (state.wait?.failed === failed) state.wait = null;
	return { status: "terminal", outcome: { status: "completed", result: null } } as const;
}

/** Forgets the wait of the task `waiter`. */
async function forget(tx: Tx, id: ConversationId, waiter: number): Promise<void> {
	const state = await tx.doc(StateDoc, id);
	if (state.wait?.waiter === waiter) state.wait = null;
}

/** Waits with the model that the model change went back to, so that a person's later choice is told apart from it. */
async function adopt(tx: Tx, id: ConversationId, state: State, { returned, choice }: Facts): Promise<void> {
	if (returned === undefined || state.wait === null || !same(choice, returned)) return;
	const last = await tx.latestEntryId(id);
	state.wait.from = { provider: returned.provider, model: returned.model };
	if (last !== undefined) state.wait.last = last;
}

/** A copy of what is kept. A document read in a commit is a proxy, and so is each part of it: neither leaves the commit. */
function plainOf(state: State): State {
	return JSON.parse(JSON.stringify(state)) as State;
}

/** The entries after `last`, oldest first. */
async function since(tx: Tx, id: ConversationId, last: number): Promise<readonly EntryRecord[]> {
	const query = { conversationId: id, minEntryId: last as EntryId, order: "ascending" } as const;
	return (await tx.scanEntries(query, ENTRIES)).items.filter((entry) => entry.id > last);
}

function note(tx: Tx, id: ConversationId, data: Note) {
	return tx.appendEntry(WaitNote, id, { data });
}

function seenOf(entry: EntryRecord): Seen {
	const first = entry.model?.[0];
	const read = first !== undefined && first.role !== "system";
	if (entry.kind !== AssistantEntry.kind || first?.role !== "assistant") return { id: entry.id, read };
	const ok = first.stopReason !== "error" && first.stopReason !== "aborted";
	return { id: entry.id, read, answer: { ok, output: hasOutput(first.content) } };
}

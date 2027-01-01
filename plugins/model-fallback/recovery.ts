// The steps from a limit to the work going on, each one safe to repeat after a crash. Pure: the worker reads the facts,
// asks here for the next step, does that one step, and asks again.
//
// What is kept is one document per conversation. `armed` is written before Pi Roam commits the failure, so the intent is
// never lost between the two. The last step, the continuation, is stored in one commit with the plan's removal: it
// happens once or not at all.

import { type Choice, type Limit, same } from "./choose.ts";

/** A request failed. Its run may still try again under the same task, or end. */
export type Armed = {
	/** The task of the request, which the run's failure names. */
	task: number;
	from: Choice;
	/** Whether the last failure was a limit. */
	limit: boolean;
	/** Whether any failed answer of this task showed text or asked for a tool. */
	output: boolean;
	/** Whether the request never went out, because the summary it needed failed: which model that was is not certain. */
	unsure: boolean;
	/** When the limit ends, if the provider said so. */
	reset: number | null;
	/** How often the conversation had been stopped by then. */
	stops: number;
	at: number;
};

/** The change to another model for the failure of `task`. `offered`: it waits for a person's press. */
export type Plan = {
	task: number;
	from: Choice;
	to: Choice;
	names: { from: string; to: string };
	reset: number | null;
	stops: number;
	/** When the request failed, or a person pressed. */
	at: number;
	offered: boolean;
	/** Whether the model is being set from here; before that, a session on `to` is a person's doing. */
	set: boolean;
	/** Until when `from` is left alone; 0: it is not the model that failed. */
	until: number;
};

export type State = {
	armed: Armed | null;
	plan: Plan | null;
	/** The model a person chose, while the session is on another one because of a limit; not returned to before `until`. */
	away: { home: Choice; model: Choice; until: number } | null;
	limits: Limit[];
	/** The models that failed one after another since the last answer, in the run that began with the entry `first`. */
	tried: { first: number | null; models: { provider: string; model: string }[] };
};

export const NOTHING: State = { armed: null, plan: null, away: null, limits: [], tried: { first: null, models: [] } };

/** What is so now. */
export type Facts = {
	readonly running: boolean;
	/** The task of the run that failed last, until the next run starts. */
	readonly failure: number | undefined;
	/** Whether that failure, as Pi Roam recorded it, is a limit. */
	readonly limited: boolean;
	/** The first entry of the failed run; a continuation keeps it. */
	readonly first: number | null;
	readonly stops: number;
	/** The model chosen for the conversation. */
	readonly choice: Choice | undefined;
	/** The model its next request goes to: the choice, once Pi Roam applied it. */
	readonly agent: Pick<Choice, "provider" | "model"> | undefined;
};

export type Step =
	/** Nothing to do, or not yet. */
	| "none"
	/** Find the next model and store the plan. */
	| "decide"
	/** Choose the plan's model. */
	| "model"
	/** Wait until Pi Roam applied it. */
	| "apply"
	/** It took too long to go on without asking: offer it. */
	| "late"
	/** Start the run again and remove the plan, in one commit. */
	| "continue"
	/** A person's message, choice or Stop came first: forget it. */
	| "over";

export function nextStep({ armed, plan }: Pick<State, "armed" | "plan">, facts: Facts, now: number): Step {
	if (armed?.limit && facts.limited && facts.failure === armed.task && !facts.running)
		return facts.stops === armed.stops && same(facts.choice, armed.from) ? "decide" : "over";
	if (plan === null) return "none";
	if (facts.running || facts.failure !== plan.task) return "over";
	if (plan.offered) return "none";
	if (facts.stops !== plan.stops) return "over";
	if (!isFresh(plan.at, now)) return "late";
	if (same(facts.choice, plan.to) && !plan.set) return "over";
	if (same(facts.choice, plan.to)) return same(facts.agent, plan.to) ? "continue" : "apply";
	return same(facts.choice, plan.from) ? "model" : "over";
}

/** How old a failure may be for the work to go on by itself: a session opened a day later waits for a press. */
const FRESH_MS = 15 * 60_000;

/** Why the work waits for a person: `begun`, after output, which the same request would bring a second time. */
export type Wait = "begun" | "late" | "unsure";

/** Why the work does not go on by itself; `undefined`: it does. */
export function waitOf({ output, unsure, at }: Pick<Armed, "output" | "unsure" | "at">, now: number): Wait | undefined {
	if (output) return "begun";
	if (unsure) return "unsure";
	return isFresh(at, now) ? undefined : "late";
}

function isFresh(at: number, now: number): boolean {
	return now - at < FRESH_MS;
}

/** Where the session is away from once it runs on `to`; `null`: it is at home. */
export function awayWith(away: State["away"], { from, to, until }: Pick<Plan, "from" | "to" | "until">): State["away"] {
	const before = away !== null && same(away.model, from) ? away : { home: from, until };
	return same(before.home, to) ? null : { home: before.home, model: to, until: before.until };
}

/**
 * Whether the session may look for its way home now, at the start of a turn; `forget`: a person chose another model since.
 */
export function homeStep({ plan, away, limits }: State, facts: Facts, now: number): "none" | "forget" | "look" | { readonly until: number } {
	if (away === null || facts.running || (plan !== null && !plan.offered)) return "none";
	if (!same(facts.choice, away.model)) return "forget";
	const limit = limits.find((each) => same(each, away.home) && each.until > now);
	const until = Math.max(limit?.until ?? 0, away.until);
	return until > now ? { until } : "look";
}

/** The models the failed run has tried without an answer. Without this, short limits could take turns for ever. */
export function triedIn({ tried }: Pick<State, "tried">, { first }: Pick<Facts, "first">): State["tried"]["models"] {
	return tried.first === first ? tried.models : [];
}

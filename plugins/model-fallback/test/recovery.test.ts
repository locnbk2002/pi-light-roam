// The steps run here against a small stand-in of what Pi Roam keeps. After every step the worker may be gone: the loop
// reads everything anew each time, as a started worker does.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Choice } from "../choose.ts";
import { type Armed, awayWith, type Facts, homeStep, nextStep, NOTHING, type State, type Step, triedIn, waitOf } from "../recovery.ts";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const opus: Choice = { provider: "a", model: "opus", thinking: "high" };
const sol: Choice = { provider: "b", model: "sol", thinking: "high" };
const fable: Choice = { provider: "a", model: "fable", thinking: "high" };

type World = { state: State; facts: { -readonly [K in keyof Facts]: Facts[K] }; continued: number; now?: number };

const armed: Armed = { task: 7, from: opus, limit: true, output: false, unsure: false, reset: null, stops: 0, at: NOW };
const failed = (change: Partial<Armed> = {}): World => ({
	state: { ...NOTHING, armed: { ...armed, ...change } },
	facts: { running: false, failure: 7, limited: true, first: 1, stops: 0, choice: opus, agent: opus },
	continued: 0,
});

/** What the worker does for one step, as one commit. */
function take(world: World, step: Step): void {
	const { state, facts } = world;
	if (step === "decide") {
		const { task, from, reset, stops, at } = state.armed!;
		const offered = waitOf(state.armed!, NOW) !== undefined;
		state.plan = { task, from, to: sol, names: { from: "Opus", to: "Sol" }, reset, stops, at, offered, set: false, until: NOW + MINUTE };
		state.armed = null;
	} else if (step === "model") {
		state.away = awayWith(state.away, state.plan!);
		state.plan!.set = true;
		facts.choice = state.plan!.to;
	}
	else if (step === "apply") facts.agent = facts.choice;
	else if (step === "over") Object.assign(state, { armed: null, plan: null });
	else if (step === "late") state.plan!.offered = true;
	else if (step === "continue") {
		state.plan = null;
		world.continued++;
		Object.assign(facts, { running: true, failure: undefined });
	}
}

/** Runs to the end; `meanwhile` happens before the step with that number. */
function run(world: World, meanwhile?: { readonly before: number; readonly happens: (world: World) => void }): Step[] {
	const steps: Step[] = [];
	for (let count = 0; count < 10; count++) {
		if (count === meanwhile?.before) meanwhile.happens(world);
		const step = nextStep(structuredClone(world.state), world.facts, world.now ?? NOW);
		if (step === "none") return steps;
		steps.push(step);
		take(world, step);
	}
	throw new Error("the steps do not end");
}

test("a limit changes the model and goes on once", () => {
	const world = failed();
	assert.deepEqual(run(world), ["decide", "model", "apply", "continue"]);
	assert.equal(world.continued, 1);
	assert.deepEqual(run(world), [], "a worker that starts now finds nothing to do");
	assert.deepEqual(world.state.away, { home: opus, model: sol, until: NOW + MINUTE });
});

test("nothing happens before the run ended, or when it went on after all", () => {
	const world = failed();
	Object.assign(world.facts, { running: true, failure: undefined });
	assert.deepEqual(run(world), []);
	world.facts.running = false;
	assert.deepEqual(run(world), []);
});

test("a later choice, a Stop and a new message win between any two steps", () => {
	const interruptions: Record<string, (world: World) => void> = {
		choice: ({ facts }) => Object.assign(facts, { choice: fable }),
		stop: ({ facts }) => facts.stops++,
		message: ({ facts }) => Object.assign(facts, { running: true, failure: undefined }),
	};
	for (const [name, happens] of Object.entries(interruptions))
		for (const before of [0, 1, 2, 3]) {
			const world = failed();
			run(world, { before, happens });
			assert.equal(world.continued, 0, `${name} before step ${before}`);
			if (name === "choice") assert.equal(world.facts.choice, fable);
			assert.equal(world.state.plan, null, `${name} before step ${before}`);
		}
});

test("a person who picks the planned model first keeps it, and nothing returns later", () => {
	const world = failed();
	run(world, { before: 1, happens: ({ facts }) => Object.assign(facts, { choice: sol }) });
	assert.equal(world.continued, 0);
	assert.equal(world.state.away, null);
});

test("the models tried count for the work they failed in only", () => {
	const tried = { first: 1, models: [opus] };
	assert.deepEqual(triedIn({ tried }, { first: 1 }), [opus]);
	assert.deepEqual(triedIn({ tried }, { first: 2 }), []);
});

test("after output, or long after, the work waits for a person", () => {
	for (const change of [{ output: true }, { unsure: true }, { at: NOW - 16 * MINUTE }]) {
		const world = failed(change);
		assert.deepEqual(run(world), ["decide"]);
		assert.equal(world.facts.choice, opus);
		// The press.
		Object.assign(world.state.plan!, { offered: false, at: NOW });
		assert.deepEqual(run(world), ["model", "apply", "continue"]);
		assert.equal(world.continued, 1);
	}
});

test("a change left half done for long waits for a person too", () => {
	for (const before of [1, 2, 3]) {
		const world = failed();
		run(world, { before, happens: (left) => (left.now = NOW + 16 * MINUTE) });
		assert.equal(world.continued, 0);
		assert.equal(world.state.plan?.offered, true);
	}
});

test("a limit that was followed by another failure changes nothing", () => {
	assert.deepEqual(run(failed({ limit: false })), []);
	const world = failed();
	world.facts.limited = false;
	assert.deepEqual(run(world), [], "the run ended for another reason after the limit");
});

test("home stays the person's choice over several limits", () => {
	const away = awayWith(null, { from: opus, to: sol, until: 1 });
	assert.deepEqual(awayWith(away, { from: sol, to: fable, until: 2 }), { home: opus, model: fable, until: 1 });
	assert.equal(awayWith(away, { from: sol, to: opus, until: 2 }), null);
	assert.deepEqual(awayWith(away, { from: fable, to: sol, until: 0 }), { home: fable, model: sol, until: 0 }, "a person had chosen Fable since");
});

test("the way home opens after the reset and never in a turn", () => {
	const until = NOW + MINUTE;
	const limits = [{ provider: "a", model: "opus", until, exact: true }];
	const state: State = { ...NOTHING, away: { home: opus, model: sol, until: 0 }, limits };
	const facts: Facts = { running: false, failure: undefined, limited: false, first: null, stops: 0, choice: sol, agent: sol };
	assert.deepEqual(homeStep(state, facts, NOW), { until });
	assert.equal(homeStep(state, facts, until), "look");
	assert.equal(homeStep(state, { ...facts, running: true }, until), "none");
	assert.equal(homeStep(state, { ...facts, choice: fable }, until), "forget");
	assert.deepEqual(homeStep({ ...state, limits: [], away: { home: opus, model: sol, until } }, facts, NOW), { until });
	assert.equal(homeStep({ ...state, away: null }, facts, until), "none");
});

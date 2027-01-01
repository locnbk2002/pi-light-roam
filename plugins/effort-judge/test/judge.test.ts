import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Candidate, COOLDOWN_MS, type Cooldowns, failureOf, judge, type Reply } from "../judge.ts";

const candidate = (model: string, ask: Candidate["ask"]): Candidate => ({ provider: "p", model, ask });
const says = (model: string, text: string) => candidate(model, async () => ({ text }));
const never = () => new Promise<never>(() => {});

describe("the judge", () => {
	it("takes the first readable answer", async () => {
		const asked: string[] = [];
		const watched = (model: string, reply: Reply | Error) =>
			candidate(model, async () => {
				asked.push(model);
				if (reply instanceof Error) throw reply;
				return reply;
			});
		const candidates = [
			watched("a", new Error("socket hang up")),
			watched("b", { text: "high" }),
			watched("c", { text: '{"level":"high"}' }),
			watched("d", { text: '{"level":"low"}' }),
		];
		assert.deepEqual(await judge("x", candidates, new Map()), { level: "high", model: "c" });
		assert.deepEqual(asked, ["a", "b", "c"]);
	});

	it("falls back to medium with every reason, but not the provider's words", async () => {
		const candidates = [
			candidate("a", async () => ({ failed: "limit" })),
			candidate("b", async () => Promise.reject(new Error("the account anna@example.com"))),
			says("c", "no idea"),
		];
		assert.deepEqual(await judge("x", candidates, new Map()), {
			level: "medium",
			failed: "a is at its limit, b failed, c gave no readable answer",
		});
	});

	it("gives a slow model its share of the time, tells it to stop, and asks the next one", async () => {
		let stopped = false;
		const slow = candidate("slow", (_prompt, stop) => {
			stop.addEventListener("abort", () => {
				stopped = true;
			});
			return never();
		});
		const start = performance.now();
		assert.deepEqual(await judge("x", [slow, says("next", '{"level":"low"}')], new Map(), { ms: 300 }), { level: "low", model: "next" });
		assert.ok(stopped);
		assert.ok(performance.now() - start < 290);
	});

	it("ends in time when no model ever answers", async () => {
		const start = performance.now();
		const { level } = await judge("x", [candidate("a", never), candidate("b", never)], new Map(), { ms: 200 });
		assert.equal(level, "medium");
		assert.ok(performance.now() - start < 1000);
		assert.deepEqual(await judge("x", [says("a", '{"level":"low"}')], new Map(), { ms: 0 }), { level: "medium", failed: "no time was left" });
	});

	it("leaves a model at its limit out for a while, and tries it again when there is no other", async () => {
		const cooldowns: Cooldowns = new Map();
		let asked = 0;
		const limited = candidate("a", async () => {
			asked += 1;
			return { failed: "limit" };
		});
		const other = says("b", '{"level":"low"}');
		for (const _ of [1, 2]) assert.equal((await judge("x", [limited, other], cooldowns)).level, "low");
		assert.equal(asked, 1);
		assert.ok([...cooldowns.values()].every((until) => until > Date.now() && until <= Date.now() + COOLDOWN_MS));
		await judge("x", [limited], cooldowns);
		assert.equal(asked, 2);
	});

	it("ends when whoever starts the subagent is stopped", async () => {
		const stop = new AbortController();
		const judging = judge("x", [candidate("a", never)], new Map(), { stop: stop.signal });
		stop.abort(new Error("stopped"));
		await assert.rejects(judging, /stopped/);
	});

	it("knows a limit by the provider's words", () => {
		for (const words of ["429 Too Many Requests", "overloaded_error", "You exceeded your current quota"])
			assert.deepEqual(failureOf(words), { failed: "limit" }, words);
		assert.deepEqual(failureOf("request 14290 failed"), { failed: "other" });
	});
});

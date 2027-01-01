import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { afterReading, chatgptSaid, claudeSaid, FRESH_MS, failureOf, isDue, OLD_MS, usageAt } from "../readings.ts";
import { chipOf } from "../shown.ts";

const NOW = Date.UTC(2027, 0, 2, 12);
const ME = "provider" as ProviderId;
const MINUTE = 60_000;
const RESET = NOW + 60 * MINUTE;
const chatgpt = (fiveHour: unknown, week: unknown, more: object = {}) => ({
	rate_limit: {
		allowed: true,
		limit_reached: false,
		primary_window: { used_percent: fiveHour, limit_window_seconds: 18_000, reset_at: RESET / 1000 },
		secondary_window: { used_percent: week, limit_window_seconds: 604_800, reset_at: RESET / 1000 },
		...more,
	},
});
const good = (body: unknown) => ({ kind: "read", said: claudeSaid(body)! }) as const;
const LIMITS = { five_hour: { utilization: 35, resets_at: new Date(RESET).toISOString() }, seven_day: { utilization: 12 } };

describe("what the providers say", () => {
	it("reads Claude's limits, also those of one model, and makes no 0 % of a missing number", () => {
		const said = claudeSaid({
			seven_day_opus: { utilization: 7, resets_at: null },
			...LIMITS,
			seven_day_sonnet: null,
			seven_day_oauth_apps: { utilization: 1 },
			seven_day_cowork: { utilization: 1 },
			limits: [
				{ kind: "weekly_scoped", percent: 61, resets_at: null, scope: { model: { display_name: "Fable" } } },
				{ kind: "weekly_scoped", percent: 9, resets_at: null, scope: { model: { display_name: "Opus" } } },
			],
		});
		assert.deepEqual(said?.windows, [
			{ window: "five-hour", model: null, usedPercent: 35, resetsAt: RESET },
			{ window: "week", model: null, usedPercent: 12, resetsAt: null },
			{ window: "week", model: "Opus", usedPercent: 7, resetsAt: null },
			{ window: "week", model: "Fable", usedPercent: 61, resetsAt: null },
		]);
		assert.deepEqual(claudeSaid({ five_hour: { utilization: null }, seven_day: null })?.windows, []);
		assert.equal(claudeSaid({ error: "no" }), undefined);
	});

	it("reads ChatGPT's limits by their length, and that none is left", () => {
		assert.deepEqual(chatgptSaid(chatgpt(81, 130)), {
			windows: [
				{ window: "five-hour", model: null, usedPercent: 81, resetsAt: RESET },
				{ window: "week", model: null, usedPercent: 100, resetsAt: RESET },
			],
			limitReached: false,
		});
		const month = { used_percent: 5, limit_window_seconds: 2_592_000 };
		assert.deepEqual(chatgptSaid(chatgpt(undefined, 1, { primary_window: month, secondary_window: null }))?.windows, []);
		assert.equal(chatgptSaid(chatgpt(1, 1, { allowed: false }))?.limitReached, true);
		assert.equal(chatgptSaid({}), undefined);
	});
});

describe("when an account is read again", () => {
	it("is a few minutes after a good reading, and later after each failure", () => {
		const first = afterReading(undefined, "claude", good(LIMITS), NOW);
		assert.equal(isDue(undefined, NOW, false), true);
		assert.equal(isDue(first, NOW + FRESH_MS - 1, false), false);
		assert.equal(isDue(first, NOW + FRESH_MS, false), true);
		const failed = { kind: "failed", why: "unreachable" } as const;
		const once = afterReading(first, "claude", failed, NOW);
		const twice = afterReading(once, "claude", failed, NOW);
		assert.deepEqual([once.nextAt - NOW, twice.nextAt - NOW], [10 * MINUTE, 20 * MINUTE]);
		assert.equal(isDue(twice, NOW + MINUTE, true), true, "a person need not wait for a network error");
		assert.equal(isDue(twice, NOW + 1000, true), false, "but not twice in a moment");
	});

	it("waits as long as the provider asked, also when a person asks", () => {
		const refused = afterReading(undefined, "claude", failureOf(429, "7200", NOW), NOW);
		assert.equal(refused.nextAt, NOW + 120 * MINUTE);
		assert.equal(isDue(refused, NOW + 119 * MINUTE, true), false);
		const dated = afterReading(undefined, "claude", failureOf(429, new Date(NOW + 90 * MINUTE).toUTCString(), NOW), NOW);
		assert.equal(dated.nextAt, NOW + 90 * MINUTE);
		assert.equal(afterReading(undefined, "claude", failureOf(403, null, NOW), NOW).nextAt, NOW + 10 * MINUTE);
		assert.deepEqual(failureOf(503, "60", NOW), { kind: "failed", why: "refused", waitMs: MINUTE });
		assert.deepEqual(failureOf(503, null, NOW), { kind: "failed", why: "unreachable" });
		assert.deepEqual(failureOf(401, null, NOW), { kind: "failed", why: "sign-in" });
	});
});

describe("what others are told", () => {
	const read = afterReading(undefined, "claude", good(LIMITS), NOW);
	const failed = (why: "sign-in" | "refused") => ({ kind: "failed", why }) as const;

	it("keeps old numbers with their time, and says that they are out of date", () => {
		const later = NOW + OLD_MS;
		const usage = usageAt(ME, afterReading(read, "claude", failed("refused"), later), later);
		assert.deepEqual([usage.state, usage.why, usage.readAt, usage.windows.length], ["out-of-date", "refused", NOW, 2]);
		assert.equal(usageAt(ME, read, later - 1).state, "current");
	});

	it("has no numbers for what was never read, and for an account without usage", () => {
		const never = usageAt(ME, afterReading(undefined, "claude", failed("sign-in"), NOW), NOW);
		assert.deepEqual([never.state, never.why, never.windows, never.readAt], ["unknown", "sign-in", [], null]);
		const none = afterReading(undefined, "claude", { kind: "no-usage" }, NOW);
		assert.equal(usageAt(ME, none, NOW).state, "no-usage");
		assert.equal(usageAt(ME, afterReading(none, "claude", failed("sign-in"), NOW), NOW).state, "unknown");
	});

	it("shows on the chip what limits the model in use, and nothing from before a reset", () => {
		const body = { ...LIMITS, seven_day_opus: { utilization: 90 } };
		const usage = usageAt(ME, afterReading(undefined, "claude", good(body), NOW), NOW);
		assert.deepEqual(chipOf(usage, "claude-opus-5-6", NOW), { kind: "percents", fiveHour: 35, week: 90, nearly: true });
		assert.deepEqual(chipOf({ ...usage, readAt: RESET as typeof usage.readAt }, "claude-sonnet-5", RESET), { kind: "percents", week: 12, nearly: false });
		assert.deepEqual(chipOf(usageAt(ME, read, NOW + OLD_MS), "claude-sonnet-5", NOW), { kind: "old" });
		assert.deepEqual(chipOf(usage, "claude-sonnet-5", NOW + OLD_MS), { kind: "old" }, "a page without a connection");
		const full = { ...usage, limitReached: true, readAt: RESET as typeof usage.readAt };
		assert.deepEqual(chipOf(full, "claude-sonnet-5", RESET - 1), { kind: "limit" });
		assert.equal(chipOf(full, "claude-sonnet-5", RESET)?.kind, "percents", "the limit started again");
		const week = { window: "week", model: null, usedPercent: 100, resetsAt: null } as const;
		const both = { ...full, windows: [full.windows[0]!, week] };
		assert.deepEqual(chipOf(both, "claude-sonnet-5", RESET), { kind: "limit" }, "the weekly one still holds");
	});
});

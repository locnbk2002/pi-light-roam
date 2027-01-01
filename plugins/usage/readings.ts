// The rules of a reading: what the providers' answers say, when an account is read again, and how old numbers count.
// Pure. The answers are the ones that Claude Code's and the Codex CLI's own usage views read, and are not documented: what
// is not understood is left out, and never becomes 0 %.

import { arr, bool, type EpochMs, nul, num, obj, oneOf, type Static, union } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { type AccountUsage, UsageFailure, UsageWindow } from "./contract.ts";

export type Service = AccountUsage["service"];

/** What a provider said. */
const Said = obj({ windows: arr(UsageWindow), limitReached: bool() });
export type Said = Static<typeof Said>;

/** What came of one reading: `no-usage` when the account reports none. `waitMs`: how long the provider asked to wait. */
export type Outcome =
	| { readonly kind: "read"; readonly said: Said }
	| { readonly kind: "no-usage" }
	| { readonly kind: "failed"; readonly why: UsageFailure; readonly waitMs?: number };

/** What is kept of an account between readings. Times are in ms. */
export const Reading = obj({
	service: oneOf("claude", "chatgpt", "other"),
	noUsage: bool(),
	said: Said,
	readAt: union([num(), nul()]),
	why: union([UsageFailure, nul()]),
	failures: num(),
	askedAt: num(),
	/** When it is read again by itself. */
	nextAt: num(),
});
export type Reading = Static<typeof Reading>;

const MINUTE = 60_000;

/** How long after a good reading the next one is made. */
export const FRESH_MS = 5 * MINUTE;

/** From what age on numbers are out of date: one reading may be late or fail. */
export const OLD_MS = 12 * MINUTE;

/** The longest pause after failures, and the longest that a provider can ask for. */
const PAUSE_MAX_MS = 60 * MINUTE;
const WAIT_MAX_MS = 24 * 60 * MINUTE;

/** How soon after a reading a person can have another one. */
const AGAIN_MS = 20_000;

const NOTHING: Said = { windows: [], limitReached: false };

const WINDOWS_MAX = 20;
const HOUR_S = 3600;

/** What Claude's answer says; `undefined` when it is not understood. */
export function claudeSaid(body: unknown): Said | undefined {
	const answer = record(body);
	if (answer === undefined) return undefined;
	const windows: UsageWindow[] = [];
	let known = false;
	for (const [key, value] of Object.entries(answer)) {
		// Other keys of this form are no models, but other products and things without a public name.
		const family = /^seven_day_(opus|sonnet)$/.exec(key)?.[1];
		if (key !== "five_hour" && key !== "seven_day" && family === undefined) continue;
		known = true;
		const limit = record(value);
		const model = family === undefined ? null : family[0]!.toUpperCase() + family.slice(1);
		add(windows, key === "five_hour" ? "five-hour" : "week", model, limit?.utilization, isoTime(limit?.resets_at));
	}
	// Limits of one model that have no key of their own.
	for (const each of Array.isArray(answer.limits) ? answer.limits : []) {
		const limit = record(each);
		const model = record(record(limit?.scope)?.model)?.display_name;
		if (limit?.kind !== "weekly_scoped" || typeof model !== "string" || model === "") continue;
		if (windows.some((window) => window.model?.toLowerCase() === model.toLowerCase())) continue;
		add(windows, "week", model, limit.percent, isoTime(limit.resets_at));
	}
	return known ? said(windows, false) : undefined;
}

/** What ChatGPT's answer says; `undefined` when it is not understood. */
export function chatgptSaid(body: unknown): Said | undefined {
	const answer = record(body);
	const limit = record(answer?.rate_limit);
	if (limit === undefined) return undefined;
	const windows: UsageWindow[] = [];
	addChatgpt(windows, limit, null);
	for (const each of Array.isArray(answer?.additional_rate_limits) ? answer.additional_rate_limits : []) {
		const extra = record(each);
		const own = record(extra?.rate_limit);
		if (own !== undefined && typeof extra?.limit_name === "string") addChatgpt(windows, own, extra.limit_name);
	}
	return said(windows, limit.limit_reached === true || limit.allowed === false);
}

function addChatgpt(windows: UsageWindow[], limit: Readonly<Record<string, unknown>>, model: string | null): void {
	for (const key of ["primary_window", "secondary_window"]) {
		const window = record(limit[key]);
		if (window === undefined) continue;
		const seconds = window.limit_window_seconds ?? (key === "primary_window" ? 5 * HOUR_S : 7 * 24 * HOUR_S);
		// Another length is neither of the two, and is not passed off as one.
		const length = seconds === 5 * HOUR_S ? "five-hour" : seconds === 7 * 24 * HOUR_S ? "week" : undefined;
		const resetsAt = typeof window.reset_at === "number" && window.reset_at > 0 ? window.reset_at * 1000 : null;
		if (length !== undefined) add(windows, length, model, window.used_percent, resetsAt);
	}
}

function add(
	windows: UsageWindow[],
	window: UsageWindow["window"],
	model: string | null,
	percent: unknown,
	resetsAt: number | null,
): void {
	if (typeof percent !== "number" || !Number.isFinite(percent)) return;
	windows.push({
		window,
		model: model === null ? null : model.slice(0, 100),
		usedPercent: Math.min(100, Math.max(0, percent)),
		resetsAt: resetsAt === null ? null : (Math.round(resetsAt) as EpochMs),
	});
}

function said(windows: readonly UsageWindow[], limitReached: boolean): Said {
	const whole = windows.filter(({ model }) => model === null);
	const rest = windows.filter(({ model }) => model !== null);
	return { windows: [...whole, ...rest].slice(0, WINDOWS_MAX), limitReached };
}

/** The ChatGPT account that a sign-in is for, which the request must name; `undefined` when it says none. */
export function chatgptAccountOf(token: string): string | undefined {
	try {
		const claims = record(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")));
		const id = record(claims?.["https://api.openai.com/auth"])?.chatgpt_account_id;
		return typeof id === "string" && id !== "" ? id : undefined;
	} catch {
		return undefined;
	}
}

/** What a refusal with `status` means. `retryAfter` is its header: seconds, or a date. */
export function failureOf(status: number, retryAfter: string | null, now: number): Outcome {
	if (status === 401) return { kind: "failed", why: "sign-in" };
	const asked = retryAfter === null ? Number.NaN : Number(retryAfter) * 1000 || Date.parse(retryAfter) - now;
	if (status >= 500 && !(asked > 0)) return { kind: "failed", why: "unreachable" };
	return { kind: "failed", why: "refused", ...(asked > 0 ? { waitMs: asked } : {}) };
}

/** What is kept after `outcome`, which came at `now`. */
export function afterReading(before: Reading | undefined, service: Service, outcome: Outcome, now: number): Reading {
	if (outcome.kind !== "failed") {
		return {
			service,
			noUsage: outcome.kind === "no-usage",
			said: outcome.kind === "read" ? outcome.said : NOTHING,
			readAt: now,
			why: null,
			failures: 0,
			askedAt: now,
			nextAt: now + FRESH_MS,
		};
	}
	const failures = (before?.failures ?? 0) + 1;
	const pause = Math.min(PAUSE_MAX_MS, FRESH_MS * 2 ** Math.min(failures, 10));
	return {
		service,
		noUsage: false,
		said: before?.said ?? NOTHING,
		readAt: before?.noUsage === true ? null : (before?.readAt ?? null),
		why: outcome.why,
		failures,
		askedAt: now,
		nextAt: now + Math.max(pause, Math.min(WAIT_MAX_MS, outcome.waitMs ?? 0)),
	};
}

/** Whether an account is read at `now`. A person gets it at once, but not in a provider's pause. */
export function isDue(reading: Reading | undefined, now: number, person: boolean): boolean {
	if (reading === undefined || now >= reading.nextAt) return true;
	return person && reading.why !== "refused" && now >= reading.askedAt + AGAIN_MS;
}

/** What others are told of `provider` at `now`. */
export function usageAt(provider: ProviderId, reading: Reading, now: number): AccountUsage {
	const { service, noUsage, said, readAt, why } = reading;
	if (noUsage || readAt === null) {
		const state = noUsage ? "no-usage" : "unknown";
		return { provider, service, state, why, windows: [], limitReached: false, readAt: null };
	}
	const state = now - readAt < OLD_MS ? "current" : "out-of-date";
	return { provider, service, state, why, ...said, readAt: readAt as EpochMs };
}

function isoTime(value: unknown): number | null {
	const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isNaN(at) ? null : at;
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Readonly<Record<string, unknown>>)
		: undefined;
}

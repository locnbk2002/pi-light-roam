// Which model comes next, and when a session may return to the one it left. Pure.

import { THINKING_LEVELS, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";

export type Choice = { readonly provider: string; readonly model: string; readonly thinking: ThinkingLevel };

/** An entry of the model list. With `account` it was picked in Settings, and `provider` is an id and never a name. */
export type ListEntry = {
	readonly provider: string;
	readonly account?: string;
	readonly model: string;
	readonly thinking?: ThinkingLevel;
};

/** What is read of Pi Roam's list of the models on offer. */
export type Rows = readonly Pick<ProviderRows, "provider" | "name" | "models">[];

/** A model with the names people know it by. */
export type Candidate = { readonly choice: Choice; readonly name: string; readonly account: string };

/** A model that reached its limit, and until when it is left alone. `exact`: the provider named that time. */
export type Limit = { provider: string; model: string; until: number; exact: boolean };

/** What is known of an account's usage; only a reading that is current gets here. */
export type Usage = {
	readonly provider: string;
	readonly chatgpt: boolean;
	readonly limitReached: boolean;
	readonly windows: readonly {
		/** The model it is for, as its provider calls it; `null`: every model of the account. */
		readonly model: string | null;
		readonly usedPercent: number;
		readonly resetsAt: number | null;
	}[];
};

/** From here on a ChatGPT account is kept for a person's own choice, as in the CLI. */
const RESERVE_PERCENT = 80;

/** How long a model is left alone when nobody says when its limit ends, as in the CLI. */
export const PAUSE_MS = 10 * 60_000;

/** A limit that ends sooner is not worth a second try at once. */
const SHORTEST_MS = 60_000;

/** Whether two choices name one model of one account, whatever their thinking levels. */
export function same(a: Pick<Choice, "provider" | "model"> | undefined, b: Pick<Choice, "provider" | "model"> | undefined) {
	return a !== undefined && b !== undefined && a.provider === b.provider && a.model === b.model;
}

/**
 * The models to use, in order: `home`, which the session runs on by a person's choice, then the list's. One that is not on
 * offer here is left out; an entry without a level keeps that of `home`.
 */
export function chainOf(home: Choice, list: readonly ListEntry[], rows: Rows): Candidate[] {
	const chain: Candidate[] = [];
	for (const entry of [{ ...home, account: "" }, ...list]) {
		const row = rowOf(entry, rows);
		const info = row?.models.find(({ model }) => model === entry.model);
		if (row === undefined || info === undefined) continue;
		const thinking = runsAt(entry.thinking ?? home.thinking, info.thinkingLevels);
		const choice = { provider: row.provider, model: info.model, thinking };
		if (!chain.some((each) => same(each.choice, choice))) chain.push({ choice, name: info.name, account: row.name });
	}
	return chain;
}

/** The account an entry names: by its id, or for one from the file by a name that only one account has. */
function rowOf({ provider, account }: ListEntry, rows: Rows): Rows[number] | undefined {
	const byId = rows.find((row) => row.provider === provider);
	if (byId !== undefined || account !== undefined) return byId;
	const folded = (name: string) => name.trim().toLowerCase();
	const [row, ...others] = rows.filter(({ name }) => folded(name) === folded(provider));
	return others.length === 0 ? row : undefined;
}

/** The level a choice of `level` runs at among `levels`, by Pi Roam's rule: the next higher one, else the highest. */
function runsAt(level: ThinkingLevel, levels: readonly ThinkingLevel[]): ThinkingLevel {
	const asked = THINKING_LEVELS.indexOf(level);
	return levels.find((each) => THINKING_LEVELS.indexOf(each) >= asked) ?? levels.at(-1) ?? "off";
}

/** How a model stands. `until` is missing when nobody said when that ends. */
export type Standing =
	| { readonly kind: "free" }
	| { readonly kind: "reserve" | "limited"; readonly until: number | undefined };

/**
 * How `choice` stands now. A limit that its provider reports counts, by a failed request or by its usage. Usage that is not
 * known blocks nothing, and a window whose reset is over says nothing any more.
 */
export function standingOf(
	choice: Pick<Choice, "provider" | "model">,
	limits: readonly Limit[],
	usage: readonly Usage[],
	now: number,
): Standing {
	const limit = limits.find((each) => same(each, choice) && each.until > now);
	const account = usage.find(({ provider }) => provider === choice.provider);
	const windows = (account?.windows ?? []).filter(
		({ model, resetsAt }) => isFor(model, choice.model) && (resetsAt === null || resetsAt > now),
	);
	const full = windows.filter(({ usedPercent }) => usedPercent >= 100);
	if (limit !== undefined || full.length > 0 || account?.limitReached === true) {
		const until = latest([...full.map(({ resetsAt }) => resetsAt), ...(limit?.exact ? [limit.until] : [])]);
		return { kind: "limited", until };
	}
	const reserved = account?.chatgpt ? windows.filter(({ usedPercent }) => usedPercent >= RESERVE_PERCENT) : [];
	if (reserved.length > 0) return { kind: "reserve", until: latest(reserved.map(({ resetsAt }) => resetsAt)) };
	return { kind: "free" };
}

/** Whether a window for `named` ("Fable") is for the model with the id `model` ("claude-fable-5-2"). */
function isFor(named: string | null, model: string): boolean {
	return named === null || model.toLowerCase().includes(named.trim().toLowerCase());
}

/** The last of `times`: a model is free once all its windows are. Missing when one of them is not known. */
function latest(times: readonly (number | null)[]): number | undefined {
	return times.length === 0 || times.includes(null) ? undefined : Math.max(...(times as number[]));
}

/**
 * The first model of `chain` that is free. One in its reserve comes after all others, and is used when nothing else is
 * left, as in the CLI. Without one, `earliest` is the first reset that is known. One in `tried` is not taken again, also
 * when its limit is over by now.
 */
export function pickNext(
	chain: readonly Candidate[],
	limits: readonly Limit[],
	usage: readonly Usage[],
	now: number,
	tried: readonly Pick<Choice, "provider" | "model">[] = [],
): { readonly next: Candidate } | { readonly next: undefined; readonly earliest: number | undefined } {
	const standings = chain.map((candidate) => ({ candidate, standing: standingOf(candidate.choice, limits, usage, now) }));
	const next = ["free", "reserve"]
		.flatMap((kind) => standings.filter(({ standing }) => standing.kind === kind))
		.filter(({ candidate }) => !tried.some((each) => same(each, candidate.choice)))
		.at(0)?.candidate;
	if (next !== undefined) return { next };
	const resets = standings.flatMap(({ standing }) =>
		standing.kind === "free" || standing.until === undefined ? [] : [standing.until],
	);
	return { next: undefined, earliest: resets.length === 0 ? undefined : Math.min(...resets) };
}

/** `limits` with the model of `choice` in it until `reset`, or for a while when that is not known; those over are left out. */
export function withLimit(
	limits: readonly Limit[],
	{ provider, model }: Pick<Choice, "provider" | "model">,
	reset: number | undefined,
	now: number,
): Limit[] {
	const until = reset === undefined ? now + PAUSE_MS : Math.max(reset, now + SHORTEST_MS);
	return [
		...limits.filter((each) => each.until > now && !same(each, { provider, model })),
		{ provider, model, until, exact: reset !== undefined },
	];
}

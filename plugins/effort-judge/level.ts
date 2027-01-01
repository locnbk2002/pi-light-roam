// Whose level counts for a subagent before any model is asked: one a person set in the model list, else one asked for in
// the call. And which models may judge. Pure.

import { THINKING_LEVELS, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";

/** The role in the model list that names the judge's model. */
export const JUDGE_ROLE = "effort-judge";

/** The small models that judge when a person chose none, the first one first: the same as in the Pi CLI's pi-light. */
const JUDGE_MODELS = ["claude-haiku-5-5", "gpt-5.6-luna"];

/** How many accounts of each small model are asked, so that every one gets a fair part of the time. */
const ACCOUNTS = 2;

export type ModelName = { readonly provider: string; readonly model: string };

/** An entry of the model list. With `account` it was picked in Settings, and `provider` is an id and never a name. */
export type ListEntry = ModelName & { readonly account?: string; readonly thinking?: ThinkingLevel };
export type ModelList = { readonly models: readonly ListEntry[]; readonly roles: Readonly<Record<string, ListEntry>> };

/** What is read of Pi Roam's list of the models on offer. */
export type Rows = readonly Pick<ProviderRows, "provider" | "name" | "models">[];

/** What a task says about its own start: the subagent's role, and a level that was asked for. */
export type Header = { readonly role?: string; readonly level?: ThinkingLevel };

/** The levels that a judge or a task's text can lead to. Only a person's choice in the model list goes higher. */
const UP_TO_XHIGH = THINKING_LEVELS.slice(0, THINKING_LEVELS.indexOf("xhigh") + 1);

/** Those of `levels` that a judge or a task's text can lead to. */
export const withoutMax = (levels: readonly ThinkingLevel[]) => levels.filter((level) => UP_TO_XHIGH.includes(level));

/**
 * The lines `role:` and `requestedLevel:` at the task's very start, in any order beside its `solutionSpace:` line.
 * Further down a line is part of the task, such as a quoted text, and does not count.
 */
export function headerOf(task: string): Header {
	let role: string | undefined;
	let level: ThinkingLevel | undefined;
	for (const line of task.split(/\r?\n/).filter((each) => each.trim() !== "")) {
		const key = /^\s*(role|requestedLevel|solutionSpace)\s*:/i.exec(line);
		if (key === null) break;
		const value = folded(line.slice(key[0].length));
		const name = folded(key[1]!);
		if (name === "role" && value !== "") role ??= value;
		if (name === "requestedlevel") {
			const asked = THINKING_LEVELS.find((each) => each === value);
			if (asked !== undefined) level ??= runsAt(asked, UP_TO_XHIGH);
		}
	}
	return { ...(role === undefined ? {} : { role }), ...(level === undefined ? {} : { level }) };
}

/**
 * What the model list says about a start:
 * - `set`: a person set this level for the entry that applies.
 * - `perhaps`: the call names no role, and it has the level that a person set for `role`.
 * - `unknown`: a person may have set a level, but whose model that entry names can't be told without the models on offer.
 * - `none`: the level is automatic, or the model is not in the list.
 */
export type Saved =
	| { readonly kind: "set"; readonly level: ThinkingLevel }
	| { readonly kind: "perhaps"; readonly level: ThinkingLevel; readonly role: string }
	| { readonly kind: "unknown" | "none" };

/**
 * What `list` says about a start of model `name` at the level `asked` for the role `role`.
 *
 * The role's own entry applies, else the model's entry among the preferred model and its fallbacks. A call that names no
 * role may be for any role with that model. Then the level a person set for one of them stays when the call has it, or when
 * they all agree: a missing judgement is better than one in place of a person's choice.
 */
export function savedLevel(
	list: ModelList,
	name: ModelName,
	{ asked, role }: { readonly asked?: ThinkingLevel | undefined; readonly role?: string | undefined },
	rows: Rows | undefined,
): Saved {
	const levels = levelsOf(name, rows);
	const applies = (entry: ListEntry) => entry.model === name.model && providerOf(entry, rows) === name.provider;
	// Without the models on offer, an entry from the file may name this provider by its name.
	const mayApply = ({ provider, account, model }: ListEntry) =>
		rows === undefined && account === undefined && model === name.model && provider !== name.provider;
	// The list's text gives a level as the model runs at it, so the call has it in that form.
	const isAsked = (level: ThinkingLevel) => asked !== undefined && runsAt(level, levels) === runsAt(asked, levels);

	// The judge's own entry is for no subagent.
	const roles = Object.entries(list.roles).filter(([key]) => key !== JUDGE_ROLE);
	const own = roles.find(([key]) => folded(key) === role)?.[1];
	if (own !== undefined && applies(own)) return own.thinking === undefined ? { kind: "none" } : { kind: "set", level: own.thinking };
	if (own !== undefined && mayApply(own)) return { kind: "unknown" };

	const general = list.models.find(applies);
	const set = general?.thinking;
	const possible = role === undefined ? roles : [];
	if (set === undefined || !isAsked(set)) {
		for (const [key, entry] of possible)
			if (entry.thinking !== undefined && isAsked(entry.thinking) && (applies(entry) || mayApply(entry)))
				return { kind: "perhaps", level: entry.thinking, role: key };
	}
	if (set !== undefined) return { kind: "set", level: set };
	const others = possible.flatMap(([, entry]) => (applies(entry) ? [entry.thinking] : []));
	const [agreed] = others;
	if (general === undefined && agreed !== undefined && others.every((level) => level === agreed)) return { kind: "set", level: agreed };

	const hidden = [...list.models, ...possible.map(([, entry]) => entry)].some((entry) => entry.thinking !== undefined && mayApply(entry));
	return { kind: hidden ? "unknown" : "none" };
}

/**
 * The models that may judge, in order; none when the one a person chose is not on offer: they meant that one.
 *
 * Without a choice, each small model is there twice when it can be: from the account the agent runs on and from the
 * nearest other one, because an account can offer a model that only its own sessions may use.
 */
export function judgeModels(list: ModelList | undefined, rows: Rows, running: ModelName | undefined): readonly ModelName[] {
	const offers = (row: Rows[number], id: string) => row.models.some(({ model }) => model === id);
	const chosen = list !== undefined && Object.hasOwn(list.roles, JUDGE_ROLE) ? list.roles[JUDGE_ROLE] : undefined;
	if (chosen !== undefined) {
		const row = rows.find(({ provider }) => provider === providerOf(chosen, rows));
		return row !== undefined && offers(row, chosen.model) ? [{ provider: row.provider, model: chosen.model }] : [];
	}
	return JUDGE_MODELS.flatMap((model) => {
		// Pi Roam lists the nearest one last.
		const having = rows.filter((row) => offers(row, model)).toReversed();
		const inUse = having.filter(({ provider }) => provider === running?.provider);
		const others = having.filter(({ provider }) => provider !== running?.provider);
		return [...inUse, ...others].slice(0, ACCOUNTS).map(({ provider }) => ({ provider, model }));
	});
}

/**
 * The provider that `entry` names, by the rule of the plugin with the model lists: the one with that id, else, for an
 * entry from the file, the only one with that name. Two of one name are not guessed between: Settings says that such an
 * entry is skipped. Without `rows` only an id can be told.
 */
function providerOf({ provider, account }: ListEntry, rows: Rows | undefined): string | undefined {
	if (rows === undefined || account !== undefined || rows.some((row) => row.provider === provider)) return provider;
	const [row, ...others] = rows.filter(({ name }) => folded(name) === folded(provider));
	return others.length === 0 ? row?.provider : undefined;
}

const folded = (name: string) => name.trim().toLowerCase();

/** The levels of model `name`; `undefined` when they are not known. */
export function levelsOf(name: ModelName, rows: Rows | undefined): readonly ThinkingLevel[] | undefined {
	const row = rows?.find(({ provider }) => provider === name.provider);
	return row?.models.find(({ model }) => model === name.model)?.thinkingLevels;
}

/** The level a choice of `level` runs at among `levels`, by Pi Roam's rule: the next higher one, else the highest. */
export function runsAt(level: ThinkingLevel, levels: readonly ThinkingLevel[] | undefined): ThinkingLevel {
	const asked = THINKING_LEVELS.indexOf(level);
	return levels?.find((each) => THINKING_LEVELS.indexOf(each) >= asked) ?? levels?.at(-1) ?? level;
}

// Whose level counts for a subagent, before any model is asked: one a person set on purpose, in words or in the model
// list. And which models may judge. Pure.

import { THINKING_LEVELS, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";

/** The role in the model list that names the judge's model. */
export const JUDGE_ROLE = "effort-judge";

/** The small models that judge when a person chose none, the first one first: the same as in the Pi CLI's pi-light. */
const JUDGE_MODELS = ["claude-haiku-5-5", "gpt-5.6-luna"];

export type ModelName = { readonly provider: string; readonly model: string };

/** An entry of the model list. With `account` it was picked in Settings, and `provider` is an id and never a name. */
export type ListEntry = ModelName & { readonly account?: string; readonly thinking?: ThinkingLevel };
export type ModelList = { readonly models: readonly ListEntry[]; readonly roles: Readonly<Record<string, ListEntry>> };

/** What is read of Pi Roam's list of the models on offer. */
export type Rows = readonly Pick<ProviderRows, "provider" | "name" | "models">[];

/**
 * The level the person asked for in words, as the agent hands it on: a line at the task's start, before or after its
 * `solutionSpace:` line. Further down it is part of the task, such as a quoted text, and does not count.
 */
export function requestedLevel(task: string): ThinkingLevel | undefined {
	const lines = task.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
	for (const line of lines.slice(0, 2)) {
		const word = /^requestedLevel\s*:\s*([a-z]+)$/i.exec(line)?.[1]?.toLowerCase();
		const level = THINKING_LEVELS.find((each) => each === word);
		if (level !== undefined) return level;
	}
	return undefined;
}

/**
 * The level a person set for model `name` in the model list; `undefined` when it is automatic there or not in it.
 *
 * A call does not say for which role it is. So `asked`, the level in the call, counts as the role's when some entry of
 * that model has it. Any other level is the agent's own idea, and the model's entry in the list decides; without one, the
 * roles do when they agree.
 */
export function listedLevel(
	list: ModelList,
	name: ModelName,
	asked: ThinkingLevel | undefined,
	rows: Rows | undefined,
): ThinkingLevel | undefined {
	const row = rows?.find(({ provider }) => provider === name.provider);
	const levels = row?.models.find(({ model }) => model === name.model)?.thinkingLevels;
	const same = (entry: ListEntry) => entry.model === name.model && namesProvider(entry, name.provider, row?.name);
	const general = list.models.find(same);
	const roles = Object.values(list.roles).filter(same);
	const set = [general, ...roles].flatMap((entry) => entry?.thinking ?? []);
	// The list's text gives a level as the model runs at it, so that is what comes back.
	if (asked !== undefined && set.some((level) => runsAt(level, levels) === runsAt(asked, levels))) return asked;
	if (general !== undefined) return general.thinking;
	return new Set(set).size === 1 && set.length === roles.length ? set[0] : undefined;
}

/** The models that may judge, in order; none when the one a person chose is not on offer: they meant that one. */
export function judgeModels(list: ModelList | undefined, rows: Rows, running: ModelName | undefined): readonly ModelName[] {
	const offers = (row: Rows[number], id: string) => row.models.some(({ model }) => model === id);
	const chosen = list !== undefined && Object.hasOwn(list.roles, JUDGE_ROLE) ? list.roles[JUDGE_ROLE] : undefined;
	if (chosen !== undefined) {
		const byId = rows.filter(({ provider }) => provider === chosen.provider);
		const [row, ...others] = byId.length > 0 ? byId : rows.filter((row) => namesProvider(chosen, row.provider, row.name));
		// Two accounts of one name are not guessed between.
		return row !== undefined && others.length === 0 && offers(row, chosen.model)
			? [{ provider: row.provider, model: chosen.model }]
			: [];
	}
	return JUDGE_MODELS.flatMap((model) => {
		const having = rows.filter((row) => offers(row, model));
		// The account the agent runs on, else the nearest one: Pi Roam lists that last.
		const row = having.find(({ provider }) => provider === running?.provider) ?? having.at(-1);
		return row === undefined ? [] : [{ provider: row.provider, model }];
	});
}

/** Whether `entry` names the provider `id`, called `name`: by its id, or by its name when it comes from a file. */
function namesProvider(entry: ListEntry, id: string, name: string | undefined): boolean {
	if (entry.provider === id) return true;
	return entry.account === undefined && name !== undefined && folded(name) === folded(entry.provider);
}

const folded = (name: string) => name.trim().toLowerCase();

/** The level a choice of `level` runs at among `levels`, by Pi Roam's rule: the next higher one, else the highest. */
function runsAt(level: ThinkingLevel, levels: readonly ThinkingLevel[] | undefined): ThinkingLevel {
	const asked = THINKING_LEVELS.indexOf(level);
	return levels?.find((each) => THINKING_LEVELS.indexOf(each) >= asked) ?? levels?.at(-1) ?? level;
}

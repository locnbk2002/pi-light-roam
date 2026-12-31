// Which model searches: always one of an OpenAI provider that the session's agents may use, never a name from here.
//
// 1. The model a person chose for searches: the role `web-search` in the place's model list (the plugin `locbt.models`).
// 2. The model the agent runs on, or else the session's.
// 3. The first model of the place's model list that can.
//
// A chosen model that cannot search is told and not replaced: the person meant that one.

import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";

/** The role in the model list that names the model for searches. */
export const ROLE = "web-search";

export type ModelName = { readonly provider: string; readonly model: string };
/** An entry of the model list. With `account` it was picked in Settings, and `provider` is an id and never a name. */
export type ListEntry = ModelName & { readonly account?: string };
export type ModelList = { readonly models: readonly ListEntry[]; readonly roles: Readonly<Record<string, ListEntry>> };

export type Offer = {
	/** What the session's agents may use, by provider. */
	readonly rows: readonly Pick<ProviderRows, "provider" | "name" | "models">[];
	/** The ids of the providers among them that are OpenAI's. */
	readonly openai: ReadonlySet<string>;
	/** The model the agent runs on, then the session's. */
	readonly running: readonly ModelName[];
	readonly list: ModelList | undefined;
};

/** OpenAI's name for whatever ChatGPT uses at the moment. A sign-in with ChatGPT refuses it. */
const NO_REAL_MODEL = /chat-latest/i;

export function chooseModel({ rows, openai, running, list }: Offer): ModelName | "chosen_model" | "no_model" {
	const usable = ({ provider, model }: ModelName) =>
		openai.has(provider) &&
		!NO_REAL_MODEL.test(model) &&
		rows.some((row) => row.provider === provider && row.models.some((one) => one.model === model));
	const named = ({ provider, account, model }: ListEntry): ModelName => {
		if (account !== undefined || rows.some((row) => row.provider === provider)) return { provider, model };
		// An entry from a file may give the account's name instead. Two of that name are not guessed between.
		const [row, ...others] = rows.filter(({ name }) => fold(name) === fold(provider));
		return { provider: row === undefined || others.length > 0 ? "" : row.provider, model };
	};
	const chosen = list !== undefined && Object.hasOwn(list.roles, ROLE) ? named(list.roles[ROLE]!) : undefined;
	if (chosen !== undefined) return usable(chosen) ? chosen : "chosen_model";
	return [...running, ...(list?.models ?? []).map(named)].find(usable) ?? "no_model";
}

const fold = (name: string) => name.trim().toLowerCase();

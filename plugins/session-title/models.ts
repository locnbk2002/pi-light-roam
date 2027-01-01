// Which small models name a session, and the question to one after another. Pure but for the calls it is given.

import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { TitlePrompt } from "./rules.ts";

/** The role in the model list that names the model for titles. */
export const TITLE_ROLE = "session-title";

/** The small models when a person chose none, the first one first: the same as in the Pi CLI's pi-light. */
const TITLE_MODELS = ["claude-haiku-5-5", "gpt-5.6-luna"];

/** How many accounts of each small model are asked, so that every one gets a fair part of the time. */
const ACCOUNTS = 2;

/** The time for all models together, in milliseconds. */
const TITLE_MS = 15_000;

export type ModelName = { readonly provider: string; readonly model: string };
/** An entry of the model list. With `account` it was picked in Settings, and `provider` is an id and never a name. */
export type ListEntry = ModelName & { readonly account?: string };
/** What is read of Pi Roam's list of the models on offer. */
export type Rows = readonly Pick<ProviderRows, "provider" | "name" | "models">[];

/**
 * The models to ask, in order; none when the one a person chose is not on offer: they meant that one. Without a choice,
 * each small model is there from the account the session runs on and from the nearest other one, because an account can
 * offer a model that only its own sessions may use.
 */
export function titleModels(chosen: ListEntry | undefined, rows: Rows, running: string | undefined): readonly ModelName[] {
	const offers = (row: Rows[number], id: string) => row.models.some(({ model }) => model === id);
	if (chosen !== undefined) {
		const row = rows.find(({ provider }) => provider === providerOf(chosen, rows));
		return row !== undefined && offers(row, chosen.model) ? [{ provider: row.provider, model: chosen.model }] : [];
	}
	return TITLE_MODELS.flatMap((model) => {
		// Pi Roam lists the nearest one last.
		const having = rows.filter((row) => offers(row, model)).toReversed();
		const inUse = having.filter(({ provider }) => provider === running);
		const others = having.filter(({ provider }) => provider !== running);
		return [...inUse, ...others].slice(0, ACCOUNTS).map(({ provider }) => ({ provider, model }));
	});
}

/** The provider with the entry's id, else, for an entry from the file, the only one with that name. */
function providerOf({ provider, account }: ListEntry, rows: Rows): string | undefined {
	if (account !== undefined || rows.some((row) => row.provider === provider)) return provider;
	const folded = (name: string) => name.trim().toLowerCase();
	const [row, ...others] = rows.filter(({ name }) => folded(name) === folded(provider));
	return others.length === 0 ? row?.provider : undefined;
}

/** One question to a model, ended by `stop`. Rejects when it gives no answer. */
export type Ask = (name: ModelName, prompt: TitlePrompt, stop: AbortSignal) => Promise<string>;

/**
 * What `read` makes of the first answer it can read; `undefined` when no model gives one. Each model but the last gets an
 * even share of the time left, so a slow first one leaves time for the next.
 */
export async function firstAnswer(
	models: readonly ModelName[],
	prompt: TitlePrompt,
	read: (reply: string) => string | undefined,
	ask: Ask,
	ms = TITLE_MS,
): Promise<string | undefined> {
	const end = performance.now() + ms;
	for (const [at, name] of models.entries()) {
		const left = end - performance.now();
		if (left <= 0) break;
		const over = new AbortController();
		const late = Promise.withResolvers<undefined>();
		const timer = setTimeout(() => late.resolve(undefined), left / (models.length - at));
		try {
			// A model that fails only leaves the turn to the next: a title is no work anyone waits for.
			const reply = await Promise.race([ask(name, prompt, over.signal).catch(() => undefined), late.promise]);
			const answer = reply === undefined ? undefined : read(reply);
			if (answer !== undefined) return answer;
		} finally {
			clearTimeout(timer);
			over.abort();
		}
	}
	return undefined;
}

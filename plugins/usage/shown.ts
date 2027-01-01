// What the chip says of an account. Pure.

import type { AccountUsage, UsageWindow } from "./contract.ts";

/** Whether `window` started again since it was read: its percentage is then no longer true. */
export function startedAgain({ resetsAt }: UsageWindow, now: number): boolean {
	return resetsAt !== null && resetsAt <= now;
}

/** From how much on a limit is shown as nearly used up, in percent. */
export const NEARLY = 80;

/** The chip's text, as what it consists of. `percents`: the 5-hour and the weekly limit, where they are known. */
export type Chip =
	| { readonly kind: "unknown" | "old" | "limit" }
	| { readonly kind: "percents"; readonly fiveHour?: number; readonly week?: number; readonly nearly: boolean };

/** The chip of `account` for a session on `model`; `undefined` when there is nothing to say. */
export function chipOf(account: AccountUsage | undefined, model: string, now: number): Chip | undefined {
	if (account === undefined || account.state === "no-usage") return undefined;
	if (account.state === "unknown") return { kind: "unknown" };
	if (account.state === "out-of-date") return { kind: "old" };
	if (account.limitReached) return { kind: "limit" };
	const most = (length: UsageWindow["window"]) => {
		const percents = account.windows
			.filter((window) => window.window === length && !startedAgain(window, now) && limits(window, model))
			.map(({ usedPercent }) => Math.round(usedPercent));
		return percents.length === 0 ? undefined : Math.max(...percents);
	};
	const fiveHour = most("five-hour");
	const week = most("week");
	if (fiveHour === undefined && week === undefined) return { kind: "unknown" };
	return {
		kind: "percents",
		...(fiveHour === undefined ? {} : { fiveHour }),
		...(week === undefined ? {} : { week }),
		nearly: Math.max(fiveHour ?? 0, week ?? 0) >= NEARLY,
	};
}

/** Whether `window` limits `model`: the account's own do, and those of a model whose name is in its id. */
function limits({ model: only }: UsageWindow, model: string): boolean {
	return only === null || plain(model).includes(plain(only));
}

function plain(name: string): string {
	return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

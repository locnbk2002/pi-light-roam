// What the chip says of an account. Pure.

import type { AccountUsage, UsageWindow } from "./contract.ts";
import { OLD_MS } from "./readings.ts";

/** Whether `window` started again since it was read: its percentage is then no longer true. */
export function startedAgain({ resetsAt }: UsageWindow, now: number): boolean {
	return resetsAt !== null && resetsAt <= now;
}

/**
 * `account` as it is at `now`: a page that lost its connection keeps the last state it was told, which gets old, too.
 */
export function asOf(account: AccountUsage, now: number): AccountUsage {
	const old = account.state === "current" && account.readAt !== null && now - account.readAt >= OLD_MS;
	return old ? { ...account, state: "out-of-date" } : account;
}

/**
 * Whether the provider still takes no requests, as far as `account` says. Once a limit of the whole account started again,
 * only while another one is used up.
 */
export function limitHolds({ limitReached, state, windows }: AccountUsage, now: number): boolean {
	if (!limitReached || state !== "current") return false;
	const whole = windows.filter(({ model }) => model === null);
	const running = whole.filter((window) => !startedAgain(window, now));
	return running.length === whole.length || running.some(({ usedPercent }) => usedPercent >= 100);
}

/** From how much on a limit is shown as nearly used up, in percent. */
export const NEARLY = 80;

/** The chip's text, as what it consists of. `percents`: the 5-hour and the weekly limit, where they are known. */
export type Chip =
	| { readonly kind: "unknown" | "old" | "limit" }
	| { readonly kind: "percents"; readonly fiveHour?: number; readonly week?: number; readonly nearly: boolean };

/** The chip of the account `known` for a session on `model`; `undefined` when there is nothing to say. */
export function chipOf(known: AccountUsage | undefined, model: string, now: number): Chip | undefined {
	if (known === undefined || known.state === "no-usage") return undefined;
	const account = asOf(known, now);
	if (account.state === "unknown") return { kind: "unknown" };
	if (account.state === "out-of-date") return { kind: "old" };
	if (limitHolds(account, now)) return { kind: "limit" };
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

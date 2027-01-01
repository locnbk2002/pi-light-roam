// Which failures of a model are a usage limit that resets by itself, and when it does. Pure. Like `limits.ts` of
// `locbt.model-fallback`, without what waiting can't cure: used-up credit, and a provider that is only overloaded.

/** A context that is too long can be refused in words that also speak of limits. */
const NO_LIMIT = /context.?(?:length|window|overflow)|prompt is too long|maximum context|overloaded/i;

const LIMIT = new RegExp(
	[
		"rate.?limit",
		"too many requests",
		"(?<![a-z0-9])429(?![a-z0-9])",
		"quota",
		"usage.?limit",
		"resource.?exhausted",
		"(?:hit|reached|exceeded) (?:your|today's) (?:[\\w-]+ ){0,4}(?:limit|allowance)",
	].join("|"),
	"i",
);

/** What money or an admin ends and time does not. Some providers also speak of billing at a limit that resets, and then say when. */
const PAID = /individual.?usage.?limit|credit|billing|insufficient.?(?:quota|funds|balance)|out of budget|usage_not_included|payment/i;

/** Whether a model that failed with `message` reached a limit that ends by itself. */
export function isResetLimit(message: string | undefined): boolean {
	if (message === undefined || NO_LIMIT.test(message) || !LIMIT.test(message)) return false;
	return !PAID.test(message) || resetIn(message, 0) !== undefined;
}

const UNITS: Readonly<Record<string, number>> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 };
const SPAN = "(\\d+(?:\\.\\d+)?)\\s*(d(?:ays?)?|h(?:(?:ou)?rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)(?![a-z])";
/** "Try again in ~90 min", "retry after 30s", "resets in 1h 30m". */
const IN = new RegExp(`(?:again|retry|resets?)\\s+(?:in|after)\\s+~?((?:${SPAN}[\\s,]*)+)`, "i");
/** pi-ai's words when a provider asks to wait longer than a request does. */
const ASKED = /requested (\d+)s retry delay/i;
/** ChatGPT's own field, in seconds since 1970. */
const AT = /"resets_at"\s*:\s*(\d{10})(?!\d)/;

/** When the limit that `message` tells of ends, as far as it says so. */
export function resetIn(message: string, now: number): number | undefined {
	const at = AT.exec(message);
	if (at !== null) return Number(at[1]) * 1000;
	const asked = ASKED.exec(message);
	if (asked !== null) return now + Number(asked[1]) * 1000;
	const spans = IN.exec(message)?.[1];
	if (spans === undefined) return undefined;
	let wait = 0;
	for (const [, count, unit] of spans.matchAll(new RegExp(SPAN, "gi"))) wait += Number(count) * UNITS[unit![0]!.toLowerCase()]!;
	return now + wait;
}

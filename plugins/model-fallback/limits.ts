// Which failures of a model are a limit of its account, when that limit ends, and whether the failed answer may be asked
// for again. Pure. It follows `isLimitOrCapacityError` and `safeToReplay` of the Pi CLI's pi-light with one difference:
// an overloaded or unreachable provider is no limit here, because nothing of the account is used up.

/** A context that is too long can be refused in words that also speak of limits. */
const TOO_LONG = /context.?(?:length|window|overflow)|prompt is too long|maximum context/i;

const LIMIT = new RegExp(
	[
		"rate.?limit",
		"too many requests",
		"(?<![a-z0-9])429(?![a-z0-9])",
		"quota",
		"usage.?limit",
		"usage_not_included",
		"credit balance",
		"out of budget",
		"resource.?exhausted",
		"(?:hit|reached|exceeded) (?:your|today's) (?:[\\w-]+ ){0,4}(?:limit|allowance)",
	].join("|"),
	"i",
);

/** Whether a model that failed with `message` has reached a limit of its account. */
export function isLimit(message: string | undefined): boolean {
	return message !== undefined && !TOO_LONG.test(message) && LIMIT.test(message);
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

/** Whether a failed answer showed a person text or asked for a tool. Thinking alone is neither. */
export function hasOutput(content: readonly { readonly type: string; readonly text?: string }[]): boolean {
	return content.some(({ type, text }) => type !== "thinking" && (type !== "text" || (text ?? "").trim() !== ""));
}

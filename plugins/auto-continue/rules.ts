// When a stopped session goes on, whether it still may, and when to give up. Pure.

export type Model = { readonly provider: string; readonly model: string };

/** What a conversation waits for. Kept until it goes on, somebody else makes it go on, or nobody wants it to. */
export type Wait = {
	/** The task of the run that failed. */
	failed: number;
	from: { provider: string; model: string };
	/** How often the conversation had been stopped by then. */
	stops: number;
	/** The newest entry when `from` was noted. */
	last: number;
	/** The durable task that waits. */
	waiter: number;
	/** Counts its sleeps: "Continue now" wakes exactly the one it was shown for. */
	round: number;
	/** When it goes on; `null`: that is not decided yet, or it gave up and asks a person. */
	at: number | null;
};

/** What is so now. */
export type Facts = {
	readonly running: boolean;
	/** The task of the run that failed last, until the next run starts. */
	readonly failure: number | undefined;
	readonly stops: number;
	/** The model chosen for the conversation. */
	readonly choice: Model | undefined;
	/** The model that `locbt.model-fallback`, and no person, went back to since `Wait.last`. */
	readonly returned: Model | undefined;
};

/** Whether the conversation still stands where the limit left it: no message, no Stop and no other choice came since. */
export function stands(wait: Wait | null, failed: number, { running, failure, stops, choice, returned }: Facts): wait is Wait {
	if (wait === null || wait.failed !== failed || running || failure !== failed || stops !== wait.stops) return false;
	return same(choice, returned ?? wait.from);
}

/** Whether both name one model of one account. */
export function same(a: Model | undefined, b: Model | undefined): boolean {
	return a !== undefined && b !== undefined && a.provider === b.provider && a.model === b.model;
}

/** How often a session goes on, or looks again, without one answer of a model in between. */
export const TRIES_MAX = 4;

const MINUTE = 60_000;

/** The pauses when nobody says when a limit ends. Together they outlast a window of five hours. */
const PAUSES = [30 * MINUTE, 60 * MINUTE, 120 * MINUTE, 240 * MINUTE] as const;

/** How long after the reset the first session goes on, and over how long the others follow. */
const AFTER_MS = MINUTE;
const SPREAD_MS = 2 * MINUTE;

/**
 * When to go on after a limit that ends at `reset`. `tries`: how often that was done already without an answer; then the
 * reset that was told is not trusted to be the whole truth, and a pause is kept as well.
 */
export function resumeAt(reset: number | undefined, tries: number, now: number, key: string): number {
	const pause = (index: number) => PAUSES[Math.min(index, PAUSES.length - 1)]!;
	const over = reset === undefined ? now + pause(tries) : Math.max(reset, now, tries === 0 ? 0 : now + pause(tries - 1));
	return over + AFTER_MS + spreadOf(key);
}

/** A delay that is always the same for `key` and differs between keys, so that sessions of one account don't start at once. */
function spreadOf(key: string): number {
	let hash = 0;
	for (const char of key) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
	// Neighbouring ids end up far apart.
	return (Math.imul(hash, 2_654_435_761) >>> 0) % SPREAD_MS;
}

/** What is read of an entry of the transcript. */
export type Seen = {
	readonly id: number;
	/** How a model's answer ended, and whether it showed text or asked for a tool; missing for every other entry. */
	readonly answer?: { readonly ok: boolean; readonly output: boolean; readonly model: string };
	/** Whether the model reads it. What only people see says nothing about a request. */
	readonly read: boolean;
};

/**
 * The attempts at the last request: whether one of them had already shown something, and the
 * id of the `model` of the newest one, if a model was asked at all.
 * `progress`: whether a model answered since the entry `first`, at which the run began.
 */
export function attemptsIn(newestFirst: readonly Seen[], first: number | undefined) {
	let output = false;
	let model: string | undefined;
	for (const { answer, read } of newestFirst) {
		if (answer === undefined && !read) continue;
		if (answer === undefined || answer.ok) break;
		output ||= answer.output;
		model ??= answer.model;
	}
	const progress = newestFirst.some(({ id, answer }) => answer?.ok === true && first !== undefined && id >= first);
	return { output, progress, model };
}

/** Whether a failed answer showed a person text or asked for a tool. Thinking alone is neither. */
export function hasOutput(content: readonly { readonly type: string; readonly text?: string }[]): boolean {
	return content.some(({ type, text }) => type !== "thinking" && (type !== "text" || (text ?? "").trim() !== ""));
}

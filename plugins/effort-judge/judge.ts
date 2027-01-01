// Asks one small model after another within one time limit. Whatever goes wrong, there is a level at the end: the
// fallback, with the reason. Pure but for the calls it is given.

import { type JudgeLevel, type JudgePrompt, judgeInput, judgePrompt, levelIn } from "./rules.ts";

/** The level when no judge gives one. */
export const FALLBACK: JudgeLevel = "medium";

/** The time for all models together, in milliseconds. */
export const JUDGE_MS = 8000;

/** How long a model at its limit is left out, in milliseconds. */
export const COOLDOWN_MS = 10 * 60_000;

/** Why a model did not answer, in the words people read. */
const FAILED = {
	limit: "is at its limit",
	settings: "belongs to a provider with settings of its own, which only a session on that model may use",
	other: "failed",
} as const;

/** What a model answered: its text, or why it did not. */
export type Reply = { readonly text: string } | { readonly failed: keyof typeof FAILED };

/** A model that can judge: its provider and id, and one question to it, ended by `stop`. */
export type Candidate = {
	readonly provider: string;
	readonly model: string;
	readonly ask: (prompt: JudgePrompt, stop: AbortSignal) => Promise<Reply>;
};

/** The level, and the model that chose it or why none did. */
export type Judgement =
	| { readonly level: JudgeLevel; readonly model: string }
	| { readonly level: JudgeLevel; readonly failed: string };

/** Until when each model at its limit is left out, in this session. */
export type Cooldowns = Map<string, number>;

/**
 * The level for `task` by the first of `candidates` that answers. Each but the last gets an even share of the time left,
 * so a slow first one leaves time for the next. A model at its limit is left out for a while; when all are, the one free
 * soonest is tried. Rejects only when `stop` is aborted: whoever starts the subagent was stopped.
 */
export async function judge(
	task: string,
	candidates: readonly Candidate[],
	cooldowns: Cooldowns,
	{ ms = JUDGE_MS, stop }: { readonly ms?: number; readonly stop?: AbortSignal | undefined } = {},
): Promise<Judgement> {
	stop?.throwIfAborted();
	const end = performance.now() + ms;
	const prompt = judgePrompt(judgeInput(task));
	const order = inOrder(candidates, cooldowns);
	const reasons: string[] = [];
	for (const [at, candidate] of order.entries()) {
		const left = end - performance.now();
		if (left <= 0) break;
		const reply = await answerWithin(left / (order.length - at), candidate, prompt, stop);
		if (reply === "late") {
			reasons.push(`${candidate.model} did not answer in time`);
			continue;
		}
		if ("failed" in reply) {
			if (reply.failed === "limit") cooldowns.set(keyOf(candidate), Date.now() + COOLDOWN_MS);
			reasons.push(`${candidate.model} ${FAILED[reply.failed]}`);
			continue;
		}
		const level = levelIn(reply.text);
		if (level !== undefined) return { level, model: candidate.model };
		reasons.push(`${candidate.model} gave no readable answer`);
	}
	return { level: FALLBACK, failed: reasons.join(", ") || "no time was left" };
}

/** What `candidate` answers within `ms`. Its call is told to stop at the end, and not waited for. */
async function answerWithin(
	ms: number,
	candidate: Candidate,
	prompt: JudgePrompt,
	stop: AbortSignal | undefined,
): Promise<Reply | "late"> {
	const over = new AbortController();
	const late = Promise.withResolvers<"late">();
	const timer = setTimeout(() => late.resolve("late"), ms);
	const stopped = () => late.reject(stop?.reason);
	stop?.addEventListener("abort", stopped, { once: true });
	try {
		const asked = candidate.ask(prompt, over.signal).catch((): Reply => ({ failed: "other" }));
		return await Promise.race([asked, late.promise]);
	} finally {
		clearTimeout(timer);
		stop?.removeEventListener("abort", stopped);
		over.abort();
	}
}

/** The candidates that are not left out now; when all are, the one free soonest. */
function inOrder(candidates: readonly Candidate[], cooldowns: Cooldowns): readonly Candidate[] {
	const until = (candidate: Candidate) => cooldowns.get(keyOf(candidate)) ?? 0;
	const free = candidates.filter((candidate) => until(candidate) <= Date.now());
	return free.length > 0 ? free : candidates.toSorted((a, b) => until(a) - until(b)).slice(0, 1);
}

const keyOf = ({ provider, model }: Candidate) => JSON.stringify([provider, model]);

// Words that name a limit, also inside a general error.
const LIMIT =
	/rate.?limit|too many requests|(?<![a-z0-9])(?:429|529)(?![a-z0-9])|quota|usage.?limit|usage_not_included|credit balance|overloaded|resource.?exhausted|exhausted|server_busy|high demand|at capacity|subscription_sharing_usage/i;

/** The kind of failure a provider's words show. The words may name an account and go no further. */
export const failureOf = (words: string): Reply => ({ failed: LIMIT.test(words) ? "limit" : "other" });

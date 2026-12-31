// The agents' text about the judge. It never changes, so the provider's prompt cache keeps it. Pure.

/** The section's key, and its tag in the prompt. The kit's tool map and the model list's text refer to it by this name. */
export const SECTION = "effort-judge";

export const JUDGE_TEXT = `A small model picks the thinking level of each subagent just before it starts, by how open its task is. Do not judge the level yourself.
- Start each subagent's task with one line \`solutionSpace: ...\` (at most 2,000 characters) that says how open-ended the problem is (fix given vs. open cause), not how much work it is. The small model reads that line, or without it the start of the task, so keep secrets out of both.
- Pass \`thinking\` as the model list gives it, else "medium". A level that a person set in the model list stays.
- Only when the person asked in words for a certain level for this subagent, add a line \`requestedLevel: high\` (or another level) at the very start of the task. Then that level is used.
- The script's result says which level each subagent got and who chose it.`;

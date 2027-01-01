// From what a person picked and wrote to the words the agent reads.

/** What stands in the form for one question. `own`: "Something else" is picked. */
export type Draft = { readonly picked: readonly number[]; readonly own: boolean; readonly text: string };

export const NOTHING: Draft = { picked: [], own: false, text: "" };

type Question = {
	readonly question: string;
	readonly header?: string | undefined;
	readonly options?: readonly { readonly label: string }[] | undefined;
};

const HEAD_MAX = 80;

/** The short name of a question. */
export function headOf({ question, header }: Question): string {
	if (header !== undefined) return header;
	const line = question.trim().replace(/\s+/g, " ");
	return line.length <= HEAD_MAX ? line : `${line.slice(0, HEAD_MAX - 1)}…`;
}

/** What was answered to one question; nothing while it has no answer, also when "Something else" is picked and empty. */
function partsOf({ options }: Question, { picked, own, text }: Draft): readonly string[] {
	const typed = text.trim();
	if (options === undefined) return typed === "" ? [] : [typed];
	if (own && typed === "") return [];
	// In the order of the options, not of the clicks.
	const labels = options.filter((_option, index) => picked.includes(index)).map(({ label }) => label);
	return own ? [...labels, typed] : labels;
}

/** Further lines of a text stand indented, so that none can pass for another pick or the next question's answer. */
const indented = (text: string) => text.replace(/\r\n?|\n/g, "\n  ");
const listed = (parts: readonly string[]) => parts.map((part) => `- ${indented(part)}`).join("\n");

/**
 * The whole answer: the words alone for one question, `head: words` for each of several, and several picks as a list. None
 * until all are answered.
 */
export function answerText(questions: readonly Question[], drafts: readonly Draft[]): string | undefined {
	const answers = questions.map((question, index) => partsOf(question, drafts[index] ?? NOTHING));
	if (answers.some((parts) => parts.length === 0)) return undefined;
	if (questions.length === 1) return answers[0]!.length === 1 ? answers[0]![0] : listed(answers[0]!);
	return questions
		.map((question, index) => {
			const parts = answers[index]!;
			return `${headOf(question)}: ${indented(parts.length === 1 ? parts[0]! : `\n${listed(parts)}`)}`;
		})
		.join("\n");
}

// The form: each question with its options and room for other words, one button for all of them.

import {
	Button,
	Checkbox,
	Fieldset,
	Form,
	Notice,
	Radio,
	SelectionControlAndLabel,
	Stack,
	Text,
	TextArea,
} from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useState } from "react";
import { answerText, type Draft, NOTHING } from "./answer.ts";
import styles from "./ask-user.module.css";
import type { Asked, AskUser } from "./contract.ts";
import { keepDraft, useDraft } from "./drafts.ts";
import { messages } from "./messages.ts";

type Props = RequestFormProps<Static<typeof AskUser.input>, Static<typeof AskUser.answer>>;

/** As Pi Roam takes it (`Question.answer`). */
const ANSWER_MAX = 4000;
const OWN = "own";

export function QuestionsForm({
	request,
	input: { questions },
	compact,
	status,
	mine,
	canAnswer,
	refreshing,
	pending,
	failed,
	answer,
	decline,
}: Props) {
	const { t } = useMessages(messages);
	const errorId = useId();
	const drafts = useDraft(request);
	const [tried, setTried] = useState(false);
	const over = status !== "open";
	useEffect(() => {
		if (over) keepDraft(request, undefined);
	}, [over, request]);
	if (!canAnswer && !(refreshing && !over)) {
		// One question alone is the card's own title.
		return (
			<Stack align="stretch" gap="small">
				{questions.length > 1 && questions.map(({ question }, index) => <Text className={styles.words} key={index}>{question}</Text>)}
				{!compact && mine ? <Text className={styles.words}>{mine.text}</Text> : null}
			</Stack>
		);
	}
	const change = (index: number, draft: Draft) => {
		keepDraft(request, questions.map((_question, at) => (at === index ? draft : (drafts[at] ?? NOTHING))));
		setTried(false);
	};
	const text = answerText(questions, drafts);
	const error =
		text !== undefined && text.length > ANSWER_MAX
			? t("tooLong", ANSWER_MAX)
			: tried && text === undefined
				? t("unanswered", questions.length)
				: failed
					? t("failed")
					: undefined;
	const send = async () => {
		if (!canAnswer || pending) return;
		if (text === undefined) setTried(true);
		else if (text.length <= ANSWER_MAX) await answer({ text });
	};
	return (
		<Form aria-describedby={error === undefined ? undefined : errorId} data-ask-user="" onFormSubmit={() => void send()}>
			<Stack align="stretch" gap={questions.length > 1 ? "large" : "medium"}>
				{questions.map((question, index) => (
					<QuestionFields
						asked={question}
						compact={compact}
						disabled={pending}
						draft={drafts[index] ?? NOTHING}
						key={index}
						onChange={(draft) => change(index, draft)}
						refreshing={refreshing}
						titled={questions.length > 1}
					/>
				))}
				{error === undefined ? null : (
					<Notice.Root live={false} semantic="negative">
						<Notice.Icon />
						<Notice.Title id={errorId} role="alert">
							{error}
						</Notice.Title>
					</Notice.Root>
				)}
				<Stack align="end">
					<Stack align="center" direction="row" gap="small" wrap="wrap">
						<Button disabled={pending || !canAnswer} hierarchy="tertiary" onClick={() => void decline()} type="button">
							{t("decline")}
						</Button>
						<Button disabled={!canAnswer} pending={pending} type="submit">
							{t("submit")}
						</Button>
					</Stack>
				</Stack>
			</Stack>
		</Form>
	);
}

function QuestionFields({
	asked: { question, options, multiSelect = false },
	titled,
	draft,
	onChange,
	compact,
	disabled,
	refreshing,
}: {
	readonly asked: Asked;
	/** Whether the question itself is shown here. */
	readonly titled: boolean;
	readonly draft: Draft;
	readonly onChange: (draft: Draft) => void;
	readonly compact: boolean;
	readonly disabled: boolean;
	/**
	 * While Pi Roam checks whether the person may still see this, only their own words show. The rest keeps its room, so that
	 * nothing jumps and a field keeps its caret.
	 */
	readonly refreshing: boolean;
}) {
	const { t } = useMessages(messages);
	const words = (
		<TextArea
			aria-label={refreshing ? t("answer") : `${t("answer")}: ${question}`}
			// Picking it is asking to write.
			autoFocus={options !== undefined && draft.text === ""}
			disabled={disabled}
			onValueChange={(text) => onChange({ ...draft, text })}
			placeholder={t(options === undefined ? "answer" : "ownHint")}
			rows={compact ? 2 : 4}
			value={draft.text}
		/>
	);
	const veil = refreshing ? styles.veiled : undefined;
	const title = titled ? <Text className={`${styles.question} ${veil ?? ""}`}>{question}</Text> : null;
	if (options === undefined) {
		return (
			<Stack align="stretch" gap="small">
				{title}
				{words}
			</Stack>
		);
	}
	const rows = [
		...options.map(({ label, description }, index) => ({ value: String(index), label, description })),
		{ value: OWN, label: t("own"), description: undefined },
	];
	const isPicked = (value: string) => (value === OWN ? draft.own : draft.picked.includes(Number(value)));
	const toggle = (value: string, on: boolean) => {
		if (value === OWN) return onChange({ ...draft, own: on });
		const others = draft.picked.filter((index) => index !== Number(value));
		onChange({ ...draft, picked: on ? [...others, Number(value)] : others });
	};
	const pick = (value: string) =>
		onChange({ ...draft, own: value === OWN, picked: value === OWN ? [] : [Number(value)] });
	const list = (
		<Stack align="stretch" gap={compact ? "xSmall" : "small"}>
			{rows.map(({ value, label, description }) => (
				<SelectionControlAndLabel
					control={
						multiSelect ? (
							<Checkbox.Root checked={isPicked(value)} disabled={disabled} onCheckedChange={(on) => toggle(value, on)}>
								<Checkbox.Indicator />
							</Checkbox.Root>
						) : (
							<Radio.Root value={value}>
								<Radio.Indicator />
							</Radio.Root>
						)
					}
					key={value}
				>
					<span className={styles.option}>
						<span>{label}</span>
						{description === undefined ? null : <span className={styles.description}>{description}</span>}
					</span>
				</SelectionControlAndLabel>
			))}
		</Stack>
	);
	return (
		<Stack align="stretch" gap="small">
			{title}
			<div className={veil}>
				{multiSelect ? <Text className={styles.description}>{t("several")}</Text> : null}
				{multiSelect ? (
				<Fieldset.Root aria-label={question} disabled={disabled}>
					{list}
				</Fieldset.Root>
			) : (
				<Fieldset.Root
					disabled={disabled}
					render={
						<Radio.Group
							aria-label={question}
							onValueChange={(value) => pick(String(value))}
							value={draft.own ? OWN : String(draft.picked[0] ?? "")}
						/>
					}
				>
					{list}
				</Fieldset.Root>
			)}
			</div>
			{draft.own ? words : null}
		</Stack>
	);
}

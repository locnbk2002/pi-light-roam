// The plugin on the page: its lines in the chat, and the button to go on.

import { Button, Text } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { FallbackNote, type Note, Recovery } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./model-fallback.module.css";

export default defineFacet((_host, self) => {
	entryRenderer(self, FallbackNote, ({ entry, session, conversation }) => (
		<NoteView conversation={conversation} note={entry.data} session={session} />
	));
	self.contribute(Translations, messages.translations);
});

type Props = { readonly note: Note; readonly session: SessionId; readonly conversation: ConversationKey };

function NoteView({ note, session, conversation }: Props) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.note} data-model-fallback={note.kind}>
			<Text>{useWords(note)}</Text>
			{note.kind === "offer" ? <Proceed conversation={conversation} session={session} task={note.task} text={t("proceed", note.to)} /> : null}
		</div>
	);
}

function useWords(note: Note): string {
	const { t } = useMessages(messages);
	const at = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
	if (note.kind === "returned") return t("returned", note.to);
	const words = [t("limit", note.from)];
	if (note.kind === "none") {
		words.push(t("none"), note.reset === null ? t("resetUnknown") : t("earliest", at(note.reset)));
		return words.join(" ");
	}
	words.push(note.reset === null ? t("resetUnknown") : t("reset", at(note.reset)));
	if (note.kind === "switched") words.push(t(note.continued ? "continued" : "changed", note.to));
	else words.push(t(note.output ? "begun" : "late"));
	return words.join(" ");
}

const NOTHING_READ = [] as const;

/** Only for a person who may choose the session's model. */
function Proceed({
	session,
	conversation,
	task,
	text,
}: Omit<Props, "note"> & { readonly task: number; readonly text: string }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Recovery, { session }, NOTHING_READ);
	const action = useAction();
	const [answer, setAnswer] = useState<boolean>();
	if (hold.kind !== "ready" || answer === true) return null;
	const may = hold.held.can.configure;
	if (may === undefined) return null;
	const press = async () => {
		const result = await action.run((ctx) => may.proceed({ conversation, task }, ctx));
		if (result.kind === "done") setAnswer(result.value);
	};
	return answer === false ? (
		<Text>{t("over")}</Text>
	) : (
		<>
			<Button density="compact" disabled={action.pending} hierarchy="secondary" onClick={() => void press()}>
				{text}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}

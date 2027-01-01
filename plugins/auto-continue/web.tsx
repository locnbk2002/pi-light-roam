// The plugin on the page: its lines in the chat with their two buttons, and the question in the Inbox.

import { Button, Text } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, requestForm, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./auto-continue.module.css";
import { GaveUp, type Note, WaitNote, Waits } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	entryRenderer(self, WaitNote, ({ entry: { data: note }, session, conversation }) =>
		note.kind === "waits" ? (
			<WaitLine conversation={conversation} note={note} session={session} />
		) : (
			<GaveUpLine model={note.model} />
		),
	);
	requestForm(self, GaveUp);
	self.contribute(Translations, messages.translations);
});

function GaveUpLine({ model }: { readonly model: string }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.note} data-auto-continue="gave-up">
			<Text>{t("gaveUp", model)}</Text>
		</div>
	);
}

type Props = {
	readonly note: Extract<Note, { kind: "waits" }>;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
};

const READ = ["waits"] as const;

const timeOf = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** When the work goes on and the buttons are there only while it waits; the limit itself stays as history. */
function WaitLine({ note, session, conversation }: Props) {
	const { t } = useMessages(messages);
	const hold = useHeld(Waits, { session }, READ);
	const action = useAction();
	const held = hold.kind === "ready" ? hold.held : undefined;
	const wait = held?.data.waits.find((each) => each.conversation === conversation && each.task === note.task);
	const may = held?.can.send;
	const which = { conversation, task: note.task };
	return (
		<div className={styles.note} data-auto-continue={wait === undefined ? "over" : "waits"}>
			<Text>
				{[
					t("limit", note.model),
					note.reset === null ? t("resetUnknown") : t("reset", timeOf(note.reset)),
					...(wait === undefined ? [] : [t("waits", timeOf(wait.at))]),
				].join(" ")}
			</Text>
			{wait === undefined || may === undefined ? null : (
				<div className={styles.buttons}>
					<Button
						density="compact"
						disabled={action.pending}
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => may.proceed(which, ctx))}
					>
						{t("proceed")}
					</Button>
					<Button
						density="compact"
						disabled={action.pending}
						hierarchy="tertiary"
						onClick={() => void action.run((ctx) => may.cancel(which, ctx))}
					>
						{t("cancel")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

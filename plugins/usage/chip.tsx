// The usage of the account a conversation's model belongs to, in the row below the message field. A press opens the pane.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { SessionUsage } from "./contract.ts";
import { messages } from "./messages.ts";
import { UsagePaneToken } from "./pane-token.ts";
import { chipOf } from "./shown.ts";
import styles from "./usage.module.css";
import { useNow } from "./use-now.ts";

const MODEL = ["model"] as const;
const ACCOUNTS = ["accounts"] as const;

export function UsageChip({ where: { session, conversation } }: ComposerButtonProps) {
	// A composer that starts a new session has none yet.
	if (session === undefined || conversation === undefined) return null;
	return <OfConversation conversation={conversation} session={session} />;
}

function OfConversation({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const now = useNow();
	const choice = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const usage = useHeld(SessionUsage, { session }, ACCOUNTS);
	const model = choice.kind === "ready" ? choice.held.data.model : null;
	if (model === null || usage.kind !== "ready") return null;
	const account = usage.held.data.accounts.find(({ provider }) => provider === model.provider);
	const chip = chipOf(account, model.model, now);
	if (chip === undefined) return null;
	const text =
		chip.kind === "percents"
			? [
					...(chip.fiveHour === undefined ? [] : [t("chipFiveHour", chip.fiveHour)]),
					...(chip.week === undefined ? [] : [t("chipWeek", chip.week)]),
				].join(" · ")
			: t(({ unknown: "unknown", old: "chipOld", limit: "chipLimit" } as const)[chip.kind]);
	const hint = t("chipHint", text);
	return (
		<button
			aria-label={hint}
			className={styles.chip}
			data-usage-chip={chip.kind === "limit" ? "limit" : chip.kind === "percents" && chip.nearly ? "nearly" : ""}
			disabled={side === undefined}
			onClick={() => side?.open(UsagePaneToken, undefined)}
			title={hint}
			type="button"
		>
			{text}
		</button>
	);
}

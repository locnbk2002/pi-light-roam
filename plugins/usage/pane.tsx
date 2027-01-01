// The pane beside a session's chat: each account its agents may use, its limits, and when that was read.

import { Button, Heading, Meter, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, NotAvailable, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type AccountUsage, SessionUsage, type UsageFailure, type UsageWindow } from "./contract.ts";
import { messages } from "./messages.ts";
import { asOf, limitHolds, NEARLY, startedAgain } from "./shown.ts";
import styles from "./usage.module.css";
import { useNow } from "./use-now.ts";

const USAGE = ["complete", "accounts"] as const;
const LISTED = ["listed"] as const;
const MODEL = ["model"] as const;

export function UsagePane({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const usage = useHeld(SessionUsage, { session }, USAGE);
	const choice = useHeld(ConversationChoice, { session, conversation }, MODEL);
	if (usage.kind === "loading") return <Note>{t("loading")}</Note>;
	if (usage.kind === "unavailable") return <NotAvailable />;
	if (usage.kind === "failed") return <ErrorLine text={usage.error} />;
	const running = choice.kind === "ready" ? choice.held.data.model?.provider : undefined;
	return <Accounts held={usage.held} running={running} session={session} />;
}

type Ready = Extract<ReturnType<typeof useHeld<typeof SessionUsage, typeof USAGE>>, { kind: "ready" }>["held"];

function Accounts({
	held,
	running,
	session,
}: {
	readonly held: Ready;
	readonly running: string | undefined;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const now = useNow();
	const action = useAction(held);
	const names = useHeld(SessionModels, { workspace: session, agents: "own" }, LISTED);
	const nameOf = (provider: string) =>
		names.kind === "ready" ? names.held.data.listed.rows.find((row) => row.provider === provider)?.name : undefined;
	const { accounts, complete } = held.data;
	// The one in use first; the others stay in Pi Roam's order.
	const ordered = [...accounts].sort(
		(one, other) => Number(other.provider === running) - Number(one.provider === running),
	);
	return (
		<div className={styles.pane} data-usage="">
			<div className={styles.top}>
				<Text className={styles.note}>{t("intro")}</Text>
				<Button
					disabled={action.pending}
					onClick={() => void action.run((ctx) => held.plain.readAgain({}, ctx))}
					density="compact"
				>
					{t("readAgain")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
			{accounts.length === 0 ? <Note>{t(complete ? "none" : "loading")}</Note> : null}
			{ordered.map((account) => (
				<Account
					account={asOf(account, now)}
					key={account.provider}
					name={nameOf(account.provider) ?? (account.service === "other" ? "" : t(account.service))}
					now={now}
					running={account.provider === running}
				/>
			))}
		</div>
	);
}

const WHY = {
	"sign-in": "signIn",
	refused: "refused",
	unreachable: "unreachable",
	unreadable: "unreadable",
	"own-settings": "ownSettings",
} as const satisfies Record<UsageFailure, string>;

function Account({
	account,
	name,
	now,
	running,
}: {
	readonly account: AccountUsage;
	readonly name: string;
	readonly now: number;
	readonly running: boolean;
}) {
	const { t, locale } = useMessages(messages);
	const { state, why, windows, readAt, limitReached } = account;
	const whole = (length: UsageWindow["window"]) =>
		windows.some(({ window, model }) => window === length && model === null);
	return (
		<section className={styles.account} data-usage-account={state}>
			<div className={styles.head}>
				<Heading level={3}>{name}</Heading>
				{running ? <span className={styles.mark}>{t("inUse")}</span> : null}
			</div>
			{state === "no-usage" ? <Note>{t("noUsage")}</Note> : null}
			{state === "unknown" ? <Text>{t("unknown")}</Text> : null}
			{why === null ? null : <Note>{t(WHY[why])}</Note>}
			{limitReached ? <Text>{t(limitHolds(account, now) ? "limitReached" : "limitWasReached")}</Text> : null}
			{readAt === null ? null : (
				<>
					{whole("five-hour") ? null : <Missing label={t("fiveHour")} />}
					{whole("week") ? null : <Missing label={t("week")} />}
					{windows.map((window) => (
						<Limit key={`${window.window} ${window.model ?? ""}`} now={now} window={window} />
					))}
					<Note>{t(state === "out-of-date" ? "outOfDate" : "readAt", timeOf(readAt, now, locale))}</Note>
				</>
			)}
		</section>
	);
}

function Missing({ label }: { readonly label: string }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.head}>
			<Text>{label}</Text>
			<Note>{t("notReported")}</Note>
		</div>
	);
}

function Limit({ window, now }: { readonly window: UsageWindow; readonly now: number }) {
	const { t, locale } = useMessages(messages);
	const length = t(window.window === "week" ? "week" : "fiveHour");
	const label = window.model === null ? length : t("ofModel", length, window.model);
	const percent = Math.round(window.usedPercent);
	// What was used before the reset says nothing of now.
	if (startedAgain(window, now)) {
		return (
			<div className={styles.limit}>
				<Text>{label}</Text>
				<Note>{t("startedAgain", percent)}</Note>
			</div>
		);
	}
	return (
		<div className={styles.limit}>
			<Meter.Root
				aria-valuetext={t("percent", percent)}
				max={100}
				semantic={percent >= 100 ? "negative" : percent >= NEARLY ? "warning" : "neutral"}
				value={window.usedPercent}
			>
				<Meter.Label>{label}</Meter.Label>
				<Meter.Value>{() => t("percent", percent)}</Meter.Value>
				<Meter.Track>
					<Meter.Indicator />
				</Meter.Track>
			</Meter.Root>
			<Note>{window.resetsAt === null ? t("noReset") : t("startsAgain", timeOf(window.resetsAt, now, locale))}</Note>
		</div>
	);
}

function Note({ children }: { readonly children: string }) {
	return <Text className={styles.note}>{children}</Text>;
}

const DAY_MS = 24 * 60 * 60_000;

/** A time as people read it; with its day when that is not within a day of now. */
function timeOf(at: number, now: number, locale: string | undefined): string {
	const day = Math.abs(at - now) < DAY_MS ? {} : ({ weekday: "short", day: "numeric", month: "short" } as const);
	return new Intl.DateTimeFormat(locale, { ...day, hour: "2-digit", minute: "2-digit" }).format(at);
}

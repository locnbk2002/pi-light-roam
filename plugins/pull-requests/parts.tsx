// Small pieces that the pane, the chip and the inbox share.

import { Button, Text } from "@earendil-works/elanor-react";
import { type Held, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import type { PullRequests, Summary } from "./contract.ts";
import { messages } from "./messages.ts";
import { nameOf } from "./news.ts";
import styles from "./pull-requests.module.css";
import { Said } from "./said.tsx";

/** The server's object of the session. */
export type Calls = Held<typeof PullRequests>["plain"];

/** Sends a text to the agent; missing when the person may not. */
export type Ask = ((text: string) => Promise<boolean>) | undefined;

/** The texts of a check's, run's or job's state. */
export const CHECKS = {
	failed: "checkFailed",
	waiting: "checkWaiting",
	running: "checkRunning",
	passed: "checkPassed",
	skipped: "checkSkipped",
} as const;

const TABS = {
	branch: "tabBranch",
	requests: "tabRequests",
	pipelines: "tabPipelines",
	overview: "tabOverview",
	files: "tabFiles",
} as const;

/** Buttons for views that take each other's place. */
export function Tabs<Name extends keyof typeof TABS>({
	names,
	picked,
	onPick,
}: {
	readonly names: readonly Name[];
	readonly picked: Name;
	readonly onPick: (name: Name) => void;
}) {
	const { t } = useMessages(messages);
	const title = (name: keyof typeof TABS) => t(TABS[name]);
	return (
		<div className={styles.tabs}>
			{names.map((name) => (
				<Button
					aria-pressed={name === picked}
					density="compact"
					hierarchy={name === picked ? "secondary" : "tertiary"}
					key={name}
					onClick={() => onPick(name)}
				>
					{title(name)}
				</Button>
			))}
		</div>
	);
}

/** A pull request in a list, below its title. */
export function Facts({ summary }: { readonly summary: Summary }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.facts}>
			<span className={styles.state} data-state={summary.draft && summary.state === "open" ? "draft" : summary.state}>
				{t(stateOf(summary))}
			</span>
			<span>{nameOf(summary)}</span>
			<Said>{t("by", summary.author)}</Said>
			<Said>{t("route", summary.source, summary.target)}</Said>
		</div>
	);
}

/** How often the branch is looked up, in ms. */
export const BRANCH_MS = 60_000;

export function Note({ children }: { readonly children: string }) {
	return <Text className={styles.note}>{children}</Text>;
}

/** A link to the host, in a tab of its own; the text alone without an address. */
export function Out({ url, children }: { readonly url: string; readonly children: ReactNode }) {
	return url === "" ? (
		<span>{children}</span>
	) : (
		<a className={styles.link} href={url} rel="noopener noreferrer" target="_blank">
			{children}
		</a>
	);
}

/** The name of a pull request's state, as a key of the texts. */
export function stateOf({ state, draft }: Pick<Summary, "state" | "draft">) {
	if (state === "merged") return "stateMerged";
	if (state === "closed") return "stateClosed";
	return draft ? "stateDraft" : "stateOpen";
}

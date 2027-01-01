// Small pieces that the pane, the chip and the inbox share.

import { Text } from "@earendil-works/elanor-react";
import type { Held } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import type { PullRequests, Summary } from "./contract.ts";
import styles from "./pull-requests.module.css";

/** The server's object of the session. */
export type Calls = Held<typeof PullRequests>["plain"];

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

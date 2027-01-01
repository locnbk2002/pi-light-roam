// The pull request of the session's branch in the row below the message field, which every app that shows a session has:
// its number and the one thing to know about it. A press opens the pane. Nothing shows without an open one, nor for a
// person who may not see it.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type Details, PullRequests } from "./contract.ts";
import { messages } from "./messages.ts";
import { PullRequestPaneToken } from "./pane-token.ts";
import { BRANCH_MS, type Calls } from "./parts.tsx";
import styles from "./pull-requests.module.css";
import { usePolling, useTurnEnds } from "./use-polling.ts";
import { useRepository } from "./use-repository.ts";

const NOTHING_READ = [] as const;

export function PullRequestChip({ where: { session, conversation } }: ComposerButtonProps) {
	// A composer that starts a new session has none yet.
	if (session === undefined || conversation === undefined) return null;
	return <OfConversation conversation={conversation} session={session} />;
}

function OfConversation({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const where = useConversationLocation(session, conversation);
	const hold = useHeld(PullRequests, { session }, NOTHING_READ);
	if (where.kind !== "ready" || where.chosen === null || hold.kind !== "ready") return null;
	const { machine, folder } = where.chosen;
	return (
		<Chip
			at={where.chosen}
			calls={hold.held.plain}
			conversation={where.key}
			key={`${where.key}\n${machine}\n${folder}`}
			session={session}
		/>
	);
}

type Props = {
	readonly at: Location;
	readonly calls: Calls;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
};

/** About the repository the pane shows. */
function Chip({ at: folder, calls, session, conversation }: Props) {
	const turns = useTurnEnds(session, conversation);
	const { at } = useRepository(calls, folder, { session, conversation }, String(turns));
	if (at === undefined) return null;
	return <OfBranch at={at} calls={calls} key={at.folder} turns={turns} />;
}

function OfBranch({
	at,
	calls,
	turns,
}: Pick<Props, "at" | "calls"> & { readonly turns: number }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const { value: details } = usePolling("", String(turns), BRANCH_MS, async (ctx) => {
		const found = await calls.find({ at }, ctx);
		const first = found.kind === "ready" ? found.requests[0] : undefined;
		if (first?.state !== "open") return undefined;
		return (await calls.read({ machine: at.machine, ref: first.ref }, ctx)).details;
	});
	if (details === undefined) return null;
	const { summary } = details;
	const name = `${summary.provider === "gitlab" ? "!" : "#"}${summary.ref.number}`;
	const { tone, key, count } = factOf(details);
	const state = key === "chipFailed" || key === "chipThreads" ? t(key, count) : t(key);
	return (
		<button
			className={styles.chip}
			data-pull-request-chip={tone}
			disabled={side === undefined}
			onClick={() => side?.open(PullRequestPaneToken, undefined)}
			type="button"
		>
			{t("chip", name, state)}
		</button>
	);
}

/** What matters most: a failed check, then open threads, then checks that still run. */
function factOf({ checks, threads, summary, merge }: Details) {
	const failed = checks.filter(({ state }) => state === "failed").length;
	if (failed > 0) return { tone: "bad", key: "chipFailed", count: failed } as const;
	const open = threads.filter(({ resolved, resolvable }) => resolvable && !resolved).length;
	if (open > 0) return { tone: "open", key: "chipThreads", count: open } as const;
	if (checks.some(({ state }) => state === "running")) return { tone: "open", key: "chipRunning", count: 0 } as const;
	if (summary.draft) return { tone: "open", key: "stateDraft", count: 0 } as const;
	if (merge.state === "ready") return { tone: "good", key: "mergeReady", count: 0 } as const;
	return { tone: "open", key: "stateOpen", count: 0 } as const;
}

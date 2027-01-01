// The Git graph beside a session's chat: the repository its conversation works in, or another one near it. In a wide pane
// the commits are left and what is picked is right; in a narrow one, and on a phone, a pick covers the commits until the
// person goes back.
//
// Everything a repository says (names, messages, paths) is drawn as text, each piece isolated (`Said`), so that no
// writing direction inside it reorders what stands beside it, and characters nobody can see have a sign (`visible`).

import { Button, CopyButton, IconButton, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import {
	CallSplitIcon,
	ErrorLine,
	KeepIcon,
	NotAvailable,
	RefreshIcon,
	SearchIcon,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BranchPanel, FindPanel } from "./choose.tsx";
import { CommitList, type Entry, entriesOf, type Goal, type ListHandle } from "./commit-list.tsx";
import { GitGraph, type Repository, WORKING } from "./contract.ts";
import { Details } from "./details.tsx";
import styles from "./git-graph.module.css";
import { messages } from "./messages.ts";
import { type GraphCalls, type Repo, useAnswer } from "./repo.ts";
import { Said, visible } from "./said.tsx";
import { type Listing, type Reached, useGraph, useTurnEnds, useWhileShown } from "./use-graph.ts";

/** The pane; the address names the conversation it looks at, or none for the view's own. */
export function GraphPane({ session, conversation: own, route }: SidePartProps<ConversationKey | undefined>) {
	const conversation = route.value ?? own;
	return (
		<div className={styles.pane} data-git-graph="">
			<ConversationPicker onPick={route.go} session={session} value={conversation} />
			<ConversationGraph conversation={conversation} session={session} />
		</div>
	);
}

type OfConversation = { readonly session: SessionId; readonly conversation: ConversationKey };

const NOTHING_READ = [] as const;

function ConversationGraph({ session, conversation }: OfConversation) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	const hold = useHeld(GitGraph, { session }, NOTHING_READ);
	for (const each of [where, hold]) {
		if (each.kind === "loading") return <Note>{t("loading")}</Note>;
		if (each.kind === "unavailable") return <NotAvailable />;
		if (each.kind === "failed") return <ErrorLine text={each.error} />;
	}
	if (where.kind !== "ready" || hold.kind !== "ready") return null;
	if (where.chosen === null) return <Note>{t("nowhere")}</Note>;
	const { machine, folder } = where.chosen;
	return (
		<Repositories
			conversation={where.key}
			graph={hold.held.plain}
			key={`${where.key}\n${machine}\n${folder}`}
			location={where.chosen}
			session={session}
		/>
	);
}

function Note({ children }: { readonly children: string }) {
	return <Text className={styles.note}>{children}</Text>;
}

/** The repositories at `location`, one of them shown. */
function Repositories({
	graph,
	location,
	session,
	conversation,
}: OfConversation & { readonly graph: GraphCalls; readonly location: Location }) {
	const { t } = useMessages(messages);
	const turns = useTurnEnds(session, conversation);
	const [refreshes, setRefreshes] = useState(0);
	const [chosen, setChosen] = useState<string>();
	// Asked again after each turn: an agent may have made a repository, a worktree or another branch. Not while nobody
	// sees the answer.
	const moment = useWhileShown(`${turns} ${refreshes}`);
	const answer = useAnswer("", moment, (ctx) => graph.repositories({ at: location }, ctx));
	const refresh = () => setRefreshes((count) => count + 1);
	if (answer.kind === "loading") return <Note>{t("loading")}</Note>;
	if (answer.kind === "failed")
		return (
			<Again onAgain={refresh}>
				<ErrorLine text={answer.error} />
			</Again>
		);
	const { repositories, cut } = answer.value;
	const shown = repositories.find(({ root }) => root === chosen) ?? repositories[0];
	if (shown === undefined)
		return (
			<Again onAgain={refresh}>
				<Note>{t("noRepositories", visible(location.folder))}</Note>
			</Again>
		);
	return (
		<>
			{repositories.length > 1 ? (
				<select
					aria-label={t("repository")}
					className={styles.repositories}
					onChange={(event) => setChosen(event.target.value)}
					value={shown.root}
				>
					{repositories.map((each) => (
						<option key={each.root} value={each.root}>
							{nameOf(each, t("worktree"), t("detached"))}
						</option>
					))}
				</select>
			) : null}
			{cut ? <Note>{t("repositoriesCut")}</Note> : null}
			<RepositoryGraph
				graph={graph}
				key={shown.root}
				machine={location.machine}
				moment={moment}
				onRefresh={refresh}
				root={shown.root}
			/>
		</>
	);
}

function Again({ children, onAgain }: { readonly children: React.ReactNode; readonly onAgain: () => void }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.again}>
			{children}
			<Button hierarchy="secondary" onClick={onAgain}>
				{t("refresh")}
			</Button>
		</div>
	);
}

/** A repository in the choice: its folder's name, what it is, its branch, and where it is. */
function nameOf({ root, kind, branch }: Repository, worktree: string, detached: string): string {
	const name = root.split(/[\\/]/).at(-1) || root;
	const what = kind === "worktree" ? `${name} (${worktree})` : name;
	return visible(`${what} · ${branch || detached} · ${root}`);
}

/** What is picked: one entry, or two to compare. */
export type Picked =
	| { readonly kind: "one"; readonly key: string }
	| { readonly kind: "two"; readonly from: string; readonly to: string };

/** The graph of the repository at `root` with its tools and what is picked in it. */
export function RepositoryGraph({
	graph,
	machine,
	root,
	moment,
	onRefresh,
}: {
	readonly graph: GraphCalls;
	readonly machine: Repo["at"]["machine"];
	readonly root: Repo["at"]["root"];
	/** Changes when a turn ended or the person asked: then everything may be different. */
	readonly moment: string;
	readonly onRefresh: () => void;
}) {
	const { t } = useMessages(messages);
	const repo = useMemo((): Repo => ({ graph, at: { machine, root } }), [graph, machine, root]);
	const [branches, setBranches] = useState<readonly string[]>();
	const [panel, setPanel] = useState<"branches" | "find">();
	const [picked, setPicked] = useState<Picked>();
	/** The entry a comparison starts from, while the person picks the other one. */
	const [comparing, setComparing] = useState<string>();
	/** What became of the way to a commit, while there is something to say. */
	const [way, setWay] = useState<"looking" | Reached>();
	/** Where a way led, until the list is there. */
	const [goal, setGoal] = useState<Goal>();
	// A newer one stays.
	const forget = useCallback((reached: Goal) => setGoal((now) => (now === reached ? undefined : now)), []);
	const going = useRef<AbortController>(undefined);
	const view = useRef<HTMLDivElement>(null);
	const details = useRef<HTMLElement>(null);
	const list = useRef<ListHandle>(null);
	const shows = () => document.visibilityState === "visible" && view.current?.checkVisibility() === true;
	/** Ends the way to a commit, and what is said about it. */
	const stay = useCallback(() => {
		going.current?.abort();
		setWay(undefined);
		setGoal(undefined);
	}, []);
	const lost = () => {
		setPicked(undefined);
		setComparing(undefined);
		setPanel(undefined);
		stay();
		// The choice of repositories may have to go too.
		onRefresh();
	};
	const { listing, error, loading, older, until } = useGraph(repo, branches, moment, shows, lost);
	const entries = useMemo(() => (listing === undefined ? [] : entriesOf(listing)), [listing]);

	const pick = useCallback(
		(key: string, compare: boolean) => {
			stay();
			const other = comparing ?? (compare && picked?.kind === "one" ? picked.key : undefined);
			setComparing(undefined);
			setPicked(other === undefined || other === key ? { kind: "one", key } : inOrder(entries, other, key));
		},
		[comparing, picked, entries, stay],
	);
	/** Brings the row of commit `hash` into sight, reading older ones up to it. */
	const bring = async (hash: string) => {
		stay();
		const way = new AbortController();
		going.current = way;
		if (!entries.some(({ key }) => key === hash)) setWay("looking");
		const reached = await until(hash, way.signal);
		if (way.signal.aborted) return;
		setWay(reached === "there" ? undefined : reached);
		if (reached === "there") setGoal({ key: hash });
	};
	/** Shows commit `hash`: its details at once, and its row once it is loaded. */
	const goTo = (hash: string) => {
		setPanel(undefined);
		setPicked({ kind: "one", key: hash });
		void bring(hash);
	};
	const toHead = ({ state, head }: Listing) => {
		// In a narrow pane it would cover the row.
		setPicked(undefined);
		if (head) return void bring(state.head);
		// The server knows already that no row here is HEAD.
		stay();
		setWay("missing");
	};
	// Where the keyboard is follows what is seen: onto the details when they cover the commits or replaced what was
	// pressed in them, and back to the commits when they go.
	const was = useRef(picked);
	useLayoutEffect(() => {
		if (was.current === picked) return;
		was.current = picked;
		const nowhere = document.activeElement === null || document.activeElement === document.body;
		if (picked === undefined) {
			if (nowhere) list.current?.focus();
		} else if (nowhere || list.current?.covered()) details.current?.focus({ preventScroll: true });
	}, [picked]);
	const state = listing?.state;
	return (
		<div className={styles.graph} ref={view}>
			<header className={styles.tools}>
				<span className={styles.branch}>
					<Said>{state === undefined ? "" : state.branch || t("detached")}</Said>
					{state === undefined || state.branch === "" ? null : <Copy name={state.branch} />}
				</span>
				<Button
					aria-expanded={panel === "branches"}
					density="compact"
					hierarchy="tertiary"
					iconStart={<CallSplitIcon />}
					onClick={() => setPanel(panel === "branches" ? undefined : "branches")}
				>
					{branches === undefined ? t("allBranches") : t("chosenBranches", branches.length)}
				</Button>
				<IconButton
					aria-expanded={panel === "find"}
					aria-label={t("find")}
					density="default"
					onClick={() => setPanel(panel === "find" ? undefined : "find")}
					title={t("find")}
				>
					<SearchIcon />
				</IconButton>
				<IconButton
					aria-label={t("toHead")}
					density="default"
					disabled={state === undefined || state.head === ""}
					onClick={() => toHead(listing!)}
					title={t("toHead")}
				>
					<KeepIcon />
				</IconButton>
				<IconButton
					aria-label={t("refresh")}
					density="default"
					onClick={onRefresh}
					title={t("refresh")}
				>
					<RefreshIcon />
				</IconButton>
			</header>
			{panel === "branches" ? (
				<BranchPanel
					chosen={branches}
					mark={state?.mark ?? ""}
					onChoose={(chosen) => {
						stay();
						setBranches(chosen);
					}}
					repo={repo}
				/>
			) : null}
			{panel === "find" ? <FindPanel branches={branches} onGo={goTo} repo={repo} /> : null}
			{comparing === undefined ? null : (
				<div className={styles.comparing} role="status">
					<Text>{t("comparePick", comparing === WORKING ? t("uncommittedTitle") : comparing.slice(0, 8))}</Text>
					<Button density="compact" hierarchy="tertiary" onClick={() => setComparing(undefined)}>
						{t("cancel")}
					</Button>
				</div>
			)}
			{way === "missing" ? <Note>{t("hidden")}</Note> : null}
			{way === "far" ? <Note>{t("far")}</Note> : null}
			{way === "looking" ? (
				<div className={styles.comparing} role="status">
					<Text>{t("lookingFor")}</Text>
					<Button density="compact" hierarchy="tertiary" onClick={stay}>
						{t("cancel")}
					</Button>
				</div>
			) : null}
			<ErrorLine text={error === undefined ? undefined : visible(error)} />
			<div className={styles.split} data-picked={picked !== undefined || undefined}>
				<div className={styles.commits}>
					{listing === undefined ? (
						error === undefined ? (
							<Note>{t("loading")}</Note>
						) : null
					) : entries.length === 0 ? (
						<Note>{t("noCommits")}</Note>
					) : (
						<CommitList
							entries={entries}
							goal={goal}
							handle={list}
							loading={loading}
							more={listing.next !== undefined}
							onMore={older}
							onPick={pick}
							onReached={forget}
							picked={picked}
							start={comparing}
						/>
					)}
				</div>
				{picked === undefined ? null : (
					<Details
						// What stands on disk changes with these; a commit never does.
						disk={`${state?.changesMark} ${state?.head} ${moment}`}
						mark={state?.mark ?? ""}
						onClose={() => setPicked(undefined)}
						onCompare={() => {
							if (picked.kind === "one") setComparing(picked.key);
							setPicked(undefined);
						}}
						onGo={goTo}
						picked={picked}
						repo={repo}
						section={details}
					/>
				)}
			</div>
		</div>
	);
}

function Copy({ name }: { readonly name: string }) {
	const { t } = useMessages(messages);
	return <CopyButton aria-label={t("copyName", visible(name))} copiedLabel={t("copied")} value={name} />;
}

/**
 * Entries `a` and `b` as a comparison from the older to the newer: the lower one is older, so is one not loaded yet.
 * The uncommitted changes are always the newer side, also once their row is gone.
 */
function inOrder(entries: readonly Entry[], a: string, b: string): Picked {
	const place = (key: string) => {
		if (key === WORKING) return -1;
		const at = entries.findIndex((entry) => entry.key === key);
		return at === -1 ? Number.POSITIVE_INFINITY : at;
	};
	return place(a) >= place(b) ? { kind: "two", from: a, to: b } : { kind: "two", from: b, to: a };
}

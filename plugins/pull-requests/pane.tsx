// The pane beside a session's chat: the pull requests of the branch its conversation works on, one of them whole, or the
// form to make one. Everything a host says is drawn as text (`Said`), never as markup.

import { IconButton, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	NotAvailable,
	RefreshIcon,
	useHeld,
	useMessages,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useState } from "react";
import { type Found, PullRequests, type Ref, type Repository } from "./contract.ts";
import { CreateForm } from "./create.tsx";
import { messages } from "./messages.ts";
import { nameOf } from "./news.ts";
import { BRANCH_MS, type Calls, Note, stateOf, Tabs } from "./parts.tsx";
import { Pipelines } from "./pipelines.tsx";
import { OnHost } from "./place.tsx";
import styles from "./pull-requests.module.css";
import { RequestView } from "./request.tsx";
import { Requests } from "./requests.tsx";
import { visible } from "./said.tsx";
import { usePolling, useTurnEnds } from "./use-polling.ts";
import { useRepository } from "./use-repository.ts";

/** The pane; the address names the conversation it is about, or none for the view's own. */
export function PullRequestPane({ session, conversation: own, route }: SidePartProps<ConversationKey | undefined>) {
	const conversation = route.value ?? own;
	return (
		<div className={styles.pane} data-pull-requests="">
			<ConversationPicker onPick={route.go} session={session} value={conversation} />
			<OfConversation conversation={conversation} session={session} />
		</div>
	);
}

type Where = { readonly session: SessionId; readonly conversation: ConversationKey };

const NOTHING_READ = [] as const;

function OfConversation({ session, conversation }: Where) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	const hold = useHeld(PullRequests, { session }, NOTHING_READ);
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
			at={where.chosen}
			calls={hold.held.plain}
			conversation={where.key}
			key={`${where.key}\n${machine}\n${folder}`}
			session={session}
		/>
	);
}

type Place = Where & { readonly at: Location; readonly calls: Calls };

const TABS = ["branch", "requests", "pipelines"] as const;

/** The repositories at `at`, one of them shown. */
function Repositories({ at: folder, calls, session, conversation }: Place) {
	const { t } = useMessages(messages);
	const [tab, setTab] = useState<(typeof TABS)[number]>("branch");
	// An agent may have pushed, switched or made one.
	const turns = useTurnEnds(session, conversation);
	const { list, error, refresh, pinned, shown, at, pick } = useRepository(
		calls,
		folder,
		{ session, conversation },
		String(turns),
	);
	if (list === undefined) return error === undefined ? <Note>{t("loading")}</Note> : <ErrorLine text={error} />;
	if (shown === undefined || at === undefined) return <Note>{t("noRepositories", visible(folder.folder))}</Note>;
	const { repositories, cut } = list;
	const nameIn = ({ name, branch }: Repository) => visible(t("repositoryOn", name, branch));
	return (
		<>
			{repositories.length > 1 ? (
				<select
					aria-label={t("repository")}
					className={styles.select}
					data-pull-request-repository=""
					onChange={(event) => pick(event.target.value)}
					value={pinned ? shown.root : ""}
				>
					<option value="">{t("latest", nameIn(repositories[0]!))}</option>
					{[...repositories]
						.sort((one, other) => one.name.localeCompare(other.name))
						.map((each) => (
							<option key={each.root} value={each.root}>
								{nameIn(each)}
							</option>
						))}
				</select>
			) : null}
			<ErrorLine text={error} />
			{cut ? <Note>{t("repositoriesCut")}</Note> : null}
			<Tabs names={TABS} onPick={setTab} picked={tab} />
			{/* It stays while another one shows: a form half filled in is in it. */}
			<div className={styles.tab} hidden={tab !== "branch"} key={`branch ${shown.root}`}>
				<Branch
					at={at}
					calls={calls}
					conversation={conversation}
					onRefresh={refresh}
					session={session}
					turns={turns}
				/>
			</div>
			{tab === "branch" ? null : (
				<div className={styles.tab} key={`${tab} ${shown.root}`}>
					<OnHost at={at} calls={calls} moment={String(turns)}>
						{(place, branch) => {
							const own = { calls, conversation, machine: at.machine, moment: String(turns), place, session };
							return tab === "requests" ? <Requests {...own} /> : <Pipelines {...own} branch={branch} />;
						}}
					</OnHost>
				</div>
			)}
		</>
	);
}

const keyOf = ({ host, repo, number }: Ref) => `${host}/${repo}/${number}`;

/** The branch checked out at `at`. */
function Branch({
	at,
	calls,
	session,
	conversation,
	turns,
	onRefresh,
}: Place & { readonly turns: number; readonly onRefresh: () => Promise<void> }) {
	const { t } = useMessages(messages);
	const { value, error, refresh } = usePolling("", String(turns), BRANCH_MS, (ctx) => calls.find({ at }, ctx));
	const [chosen, setChosen] = useState<string>();
	/** One made here shows at once, before the host lists it. */
	const [made, setMade] = useState<{ readonly branch: string; readonly ref: Ref }>();
	const tools = (children: ReactNode) => (
		<div className={styles.tools}>
			{children}
			<IconButton
				aria-label={t("refresh")}
				density="default"
				onClick={() => {
					void onRefresh();
					void refresh();
				}}
				title={t("refresh")}
			>
				<RefreshIcon />
			</IconButton>
		</div>
	);
	if (value === undefined)
		return error === undefined ? <Note>{t("loading")}</Note> : tools(<ErrorLine text={error} />);
	if (value.kind !== "ready") return tools(
			<Note>{value.kind === "noHost" ? t("noHost", visible(value.hosts.join(", "))) : t(value.kind)}</Note>,
		);
	const { requests, branch } = value;
	const listed = requests.some(({ ref }) => made !== undefined && keyOf(ref) === keyOf(made.ref));
	const fresh = made?.branch === branch && !listed ? made.ref : undefined;
	const shown = requests.find(({ ref }) => keyOf(ref) === chosen)?.ref ?? fresh ?? requests[0]?.ref;
	// A new one may be made once the others are done with.
	const open = fresh !== undefined || requests.some(({ state }) => state === "open");
	return (
		<>
			{tools(
				requests.length > 1 ? (
					<select
						aria-label={t("choose")}
						className={styles.select}
						onChange={(event) => setChosen(event.target.value)}
						value={shown === undefined ? "" : keyOf(shown)}
					>
						{requests.map((each) => (
							<option key={keyOf(each.ref)} value={keyOf(each.ref)}>
								{visible(`${nameOf(each)} · ${t(stateOf(each))} · ${each.title}`)}
							</option>
						))}
					</select>
				) : (
					<Text className={styles.branch}>{visible(branch)}</Text>
				),
			)}
			<ErrorLine text={error} />
			<Problems found={value} />
			{shown === undefined ? null : (
				<RequestView
					calls={calls}
					conversation={conversation}
					key={keyOf(shown)}
					machine={at.machine}
					moment={String(turns)}
					refOf={shown}
					session={session}
				/>
			)}
			{open ? null : value.create === undefined ? (
				shown === undefined && value.problems.length === 0 ? (
					<Note>{t(value.without ?? "notPushed", visible(branch))}</Note>
				) : null
			) : (
				<CreateForm
					at={at}
					branch={branch}
					calls={calls}
					from={value.create}
					key={branch}
					onMade={(ref) => {
						setMade({ branch, ref });
						setChosen(undefined);
						void refresh();
					}}
				/>
			)}
		</>
	);
}

function Problems({ found }: { readonly found: Extract<Found, { readonly kind: "ready" }> }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	return found.problems.map(({ repo, why }) => <ErrorLine key={repo} text={t("problem", repo, visible(text(why)))} />);
}


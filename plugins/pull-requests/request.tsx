// One pull request whole: where it stands, its checks, threads and comments, and what the person can do about it. What is
// about a commit (approve, merge) names the one that is shown, so nothing newer is approved or merged unseen.

import { Button, Heading, Text, TextArea } from "@earendil-works/elanor-react";
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ConfirmPopover, ErrorLine, OpenInNewIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { aboutCheck, aboutThread, useAsk } from "./ask.ts";
import type {
	Action,
	Check,
	Details,
	MergeMethod,
	Note as Comment,
	Ref,
	Summary,
	Thread,
	Watching,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { nameOf } from "./news.ts";
import { type Calls, Note, Out, stateOf } from "./parts.tsx";
import styles from "./pull-requests.module.css";
import { Said, visible } from "./said.tsx";
import { usePolling } from "./use-polling.ts";

/** How often one is read, in ms. */
export const REQUEST_MS = 30_000;

/** How many messages a watch sends; the server's own number is in `watch.ts`. */
const WAKES_MAX = 20;

/** Does something to the pull request shown, then reads it again; whether it worked. */
type Act = (action: Action) => Promise<boolean>;

/** Sends a text to the agent; missing when the person may not. */
type Ask = ((text: string) => Promise<boolean>) | undefined;

export function RequestView({
	calls,
	machine,
	refOf: ref,
	moment,
	session,
	conversation,
}: {
	readonly calls: Calls;
	readonly machine: MachineId;
	readonly refOf: Ref;
	/** Changes when it may be another one than a moment ago. */
	readonly moment: string;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const submit = useAsk(session, conversation);
	const [asked, setAsked] = useState(false);
	const { value, error, refresh } = usePolling("", moment, REQUEST_MS, (ctx) => calls.read({ machine, ref }, ctx));
	if (value === undefined) return error === undefined ? <Note>{t("loading")}</Note> : <ErrorLine text={error} />;
	const { details, login, logins, watching } = value;
	const { summary, head } = details;
	const doing = async (work: (context: Context) => Promise<unknown>) => {
		setAsked(false);
		const done = (await action.run(work)).kind === "done";
		// Also after a refusal: what is shown may be why.
		await refresh();
		return done;
	};
	const act: Act = (what) => doing((ctx) => calls.act({ machine, ref, login, action: what }, ctx));
	const ask: Ask =
		submit &&
		(async (text) => {
			const done = (await action.run((ctx) => submit(text, ctx))).kind === "done";
			setAsked(done);
			return done;
		});
	return (
		<article className={styles.request} data-pull-request={nameOf(summary)}>
			<Head summary={summary} />
			{logins.length > 1 ? (
				<label className={styles.choice}>
					{t("account")}
					<select
						className={styles.select}
						onChange={(event) => {
							const use = { machine, host: ref.host, repo: ref.repo, login: event.target.value };
							void doing((ctx) => calls.use(use, ctx));
						}}
						value={login}
					>
						{logins.map((each) => (
							<option key={each} value={each}>
								{each}
							</option>
						))}
					</select>
				</label>
			) : (
				<Note>{t("asAccount", login)}</Note>
			)}
			<ErrorLine text={error} />
			<ErrorLine text={action.error === undefined ? undefined : visible(action.error)} />
			{asked ? (
				<Text className={styles.note} role="status">
					{t("asked")}
				</Text>
			) : null}
			<Verdict act={act} busy={action.pending} details={details} key={head} />
			{summary.state === "open" ? (
				<Watch
					busy={action.pending}
					onChange={(on) => void doing((ctx) => calls.watch({ machine, ref, login, on }, ctx))}
					watching={watching}
				/>
			) : null}
			{details.cut ? <Note>{t("cut")}</Note> : null}
			<Checks ask={ask} busy={action.pending} checks={details.checks} summary={summary} />
			<Threads act={act} ask={ask} busy={action.pending} summary={summary} threads={details.threads} />
			{details.body.trim() === "" ? null : (
				<details className={styles.section}>
					<summary>{t("description")}</summary>
					<Body cut={details.bodyCut} text={details.body} />
				</details>
			)}
			<section className={styles.section}>
				<Heading level={3} size={5}>
					{t("comments")}
				</Heading>
				{details.notes.map((note) => (
					<CommentView key={note.id} note={note} />
				))}
				<Write busy={action.pending} draft={summary.url} label={t("commentNew")} onSend={(body) => act({ kind: "comment", body })}>
					{t("comment")}
				</Write>
			</section>
		</article>
	);
}

function Head({ summary }: { readonly summary: Summary }) {
	const { t } = useMessages(messages);
	return (
		<header className={styles.head}>
			<Heading level={2} size={4}>
				<Out url={summary.url}>
					<Said>{summary.title}</Said> <OpenInNewIcon />
				</Out>
			</Heading>
			<div className={styles.facts}>
				<span className={styles.state} data-state={summary.draft && summary.state === "open" ? "draft" : summary.state}>
					{t(stateOf(summary))}
				</span>
				<span>{nameOf(summary)}</span>
				<Said>{t("route", summary.source, summary.target)}</Said>
				<Said>{t("by", summary.author)}</Said>
			</div>
		</header>
	);
}

const MERGE = {
	ready: "mergeReady",
	behind: "mergeBehind",
	conflict: "mergeConflict",
	checking: "mergeChecking",
	draft: "mergeDraft",
} as const;

/** What the reviews and the host say about merging, with the buttons for both. */
function Verdict({ details, act, busy }: { readonly details: Details; readonly act: Act; readonly busy: boolean }) {
	const { t } = useMessages(messages);
	const { merge, review, head, summary } = details;
	const [picked, setPicked] = useState<MergeMethod>();
	const method = picked !== undefined && merge.methods.includes(picked) ? picked : merge.methods[0];
	if (merge.state === "closed") return null;
	const name = nameOf(summary);
	const said =
		review.state === "approved"
			? t("approved", visible(review.approvers.join(", ")))
			: review.state === "changes"
				? t("changes")
				: review.state === "needed"
					? t("needed")
					: undefined;
	return (
		<div className={styles.verdict}>
			<Text data-merge={merge.state}>
				{merge.state === "blocked" ? t("mergeBlocked", visible(merge.why)) : t(MERGE[merge.state])}
			</Text>
			{said === undefined ? null : <Text>{said}</Text>}
			<div className={styles.buttons}>
				{review.offered ? (
					<ConfirmPopover
						act={t("approve")}
						onConfirm={async () => {
							if (head !== "") await act({ kind: "approve", head });
						}}
						text={t("mergeCommit", head.slice(0, 8))}
						title={t("approveSure", name)}
						trigger={
							<Button disabled={busy} hierarchy="secondary">
								{t("approve")}
							</Button>
						}
					/>
				) : null}
				{method === undefined ? null : (
					<>
						{merge.methods.length > 1 ? (
							<select
								aria-label={t("mergeHow")}
								className={styles.select}
								onChange={(event) => setPicked(event.target.value as MergeMethod)}
								value={method}
							>
								{merge.methods.map((each) => (
									<option key={each} value={each}>
										{t(each)}
									</option>
								))}
							</select>
						) : null}
						<ConfirmPopover
							act={t(method)}
							onConfirm={async () => {
								if (head !== "") await act({ kind: "merge", head, method });
							}}
							text={t("mergeCommit", head.slice(0, 8))}
							title={t("mergeSure", name, visible(summary.target))}
							trigger={
								<Button disabled={busy || merge.state !== "ready"} hierarchy="primary">
									{t("merge")}
								</Button>
							}
						/>
					</>
				)}
			</div>
		</div>
	);
}

function Watch({
	watching,
	busy,
	onChange,
}: {
	readonly watching: Watching;
	readonly busy: boolean;
	readonly onChange: (on: boolean) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<label className={styles.choice}>
				<input
					checked={watching === "on"}
					disabled={busy}
					onChange={(event) => onChange(event.target.checked)}
					type="checkbox"
				/>
				{t("watch")}
			</label>
			<Note>{t("watchSeen")}</Note>
			{watching === "stopped" ? <Note>{t("watchStopped", WAKES_MAX)}</Note> : null}
		</>
	);
}

const CHECKS = {
	failed: "checkFailed",
	waiting: "checkWaiting",
	running: "checkRunning",
	passed: "checkPassed",
	skipped: "checkSkipped",
} as const;
const ORDER = Object.keys(CHECKS) as Check["state"][];

function Checks({
	checks,
	summary,
	ask,
	busy,
}: {
	readonly checks: readonly Check[];
	readonly summary: Summary;
	readonly ask: Ask;
	readonly busy: boolean;
}) {
	const { t } = useMessages(messages);
	if (checks.length === 0) return <Note>{t("checksNone")}</Note>;
	const sorted = [...checks].sort((one, other) => ORDER.indexOf(one.state) - ORDER.indexOf(other.state));
	const quiet = (check: Check) => check.state === "passed" || check.state === "skipped";
	const row = (check: Check) => (
		<li className={styles.check} data-check={check.state} key={`${check.id} ${check.name}`}>
			<span className={styles.mark}>{t(CHECKS[check.state])}</span>
			<Out url={check.url}>
				<Said>{check.name}</Said>
			</Out>
			{check.state === "failed" && summary.state === "open" && ask !== undefined ? (
				<Button
					density="compact"
					disabled={busy}
					hierarchy="tertiary"
					onClick={() => void ask(aboutCheck(summary, check))}
				>
					{t("ask")}
				</Button>
			) : null}
		</li>
	);
	const rest = sorted.filter(quiet);
	return (
		<section className={styles.section}>
			<Heading level={3} size={5}>
				{t("checks")}
			</Heading>
			<Note>{t("checksCount", checks.filter(({ state }) => state === "passed").length, checks.length)}</Note>
			<ul className={styles.list}>{sorted.filter((check) => !quiet(check)).map(row)}</ul>
			{rest.length === 0 ? null : (
				<details>
					<summary>{t("otherChecks", rest.length)}</summary>
					<ul className={styles.list}>{rest.map(row)}</ul>
				</details>
			)}
		</section>
	);
}

function Threads({
	threads,
	summary,
	act,
	ask,
	busy,
}: {
	readonly threads: readonly Thread[];
	readonly summary: Summary;
	readonly act: Act;
	readonly ask: Ask;
	readonly busy: boolean;
}) {
	const { t } = useMessages(messages);
	if (threads.length === 0) return null;
	const open = threads.filter(({ resolved }) => !resolved);
	const done = threads.filter(({ resolved }) => resolved);
	const row = (thread: Thread) => (
		<li className={styles.thread} data-thread={thread.id} key={thread.id}>
			{thread.path === undefined ? null : (
				<Said className={styles.path}>{`${thread.path}${thread.line === undefined ? "" : `:${thread.line}`}`}</Said>
			)}
			{thread.notes.map((note) => (
				<CommentView key={note.id} note={note} />
			))}
			<div className={styles.buttons}>
				{thread.resolvable ? (
					<Button
						density="compact"
						disabled={busy}
						hierarchy="secondary"
						onClick={() => void act({ kind: "resolve", thread: thread.id, resolved: !thread.resolved })}
					>
						{thread.resolved ? t("reopen") : t("resolve")}
					</Button>
				) : null}
				{!thread.resolved && summary.state === "open" && ask !== undefined ? (
					<Button
						density="compact"
						disabled={busy}
						hierarchy="tertiary"
						onClick={() => void ask(aboutThread(summary, thread))}
					>
						{t("ask")}
					</Button>
				) : null}
			</div>
			<Write
				busy={busy}
				draft={`${summary.url} ${thread.id}`}
				label={t("replyTo")}
				onSend={(body) => act({ kind: "reply", thread: thread.id, body })}
			>
				{t("reply")}
			</Write>
		</li>
	);
	return (
		<section className={styles.section}>
			<Heading level={3} size={5}>
				{t("threads")}
			</Heading>
			<Note>{t("threadsOpen", open.length)}</Note>
			<ul className={styles.list}>{open.map(row)}</ul>
			{done.length === 0 ? null : (
				<details>
					<summary>{t("threadsResolved", done.length)}</summary>
					<ul className={styles.list}>{done.map(row)}</ul>
				</details>
			)}
		</section>
	);
}

function CommentView({ note }: { readonly note: Comment }) {
	const { locale } = useMessages(messages);
	return (
		<div className={styles.comment} data-comment={note.id}>
			<div className={styles.facts}>
				<Said className={styles.author}>{note.author}</Said>
				<Out url={note.url}>
					<time dateTime={new Date(note.at).toISOString()}>
						{new Date(note.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
					</time>
				</Out>
			</div>
			<Body cut={note.cut} text={note.body} />
		</div>
	);
}

function Body({ text, cut }: { readonly text: string; readonly cut: boolean }) {
	const { t } = useMessages(messages);
	return (
		<>
			<p className={styles.body}>
				<Said>{text}</Said>
			</p>
			{cut ? <Note>{t("bodyCut")}</Note> : null}
		</>
	);
}

/** What was typed and not sent, by what it is for: a thread's field goes away when somebody resolves the thread. */
const drafts = new Map<string, string>();

/** A field that opens at a press, and its button. What was typed stays until it is sent. */
function Write({
	draft,
	label,
	busy,
	onSend,
	children,
}: {
	readonly draft: string;
	readonly label: string;
	readonly busy: boolean;
	readonly onSend: (body: string) => Promise<boolean>;
	readonly children: string;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(drafts.has(draft));
	const [body, setBody] = useState(drafts.get(draft) ?? "");
	const type = (text: string) => {
		setBody(text);
		if (text === "") drafts.delete(draft);
		else drafts.set(draft, text);
	};
	if (!open)
		return (
			<Button density="compact" hierarchy="tertiary" onClick={() => setOpen(true)}>
				{children}
			</Button>
		);
	const send = async () => {
		if (!(await onSend(body))) return;
		type("");
		setOpen(false);
	};
	return (
		<div className={styles.write}>
			<TextArea aria-label={label} autoFocus disabled={busy} maxLength={30_000} onValueChange={type} rows={3} value={body} />
			<div className={styles.buttons}>
				<Button disabled={body.trim() === ""} hierarchy="primary" onClick={() => void send()} pending={busy}>
					{children}
				</Button>
				<Button hierarchy="tertiary" onClick={() => setOpen(false)}>
					{t("cancel")}
				</Button>
			</div>
		</div>
	);
}

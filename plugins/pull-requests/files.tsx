// The changed files of a pull request, and a review of them: comments on lines are kept here until they are sent together.
// They are about the commit that is shown, so newer changes wait while there are any.

import { Button, Heading, Text, TextArea } from "@earendil-works/elanor-react";
import { isChordError } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConfirmPopover, ErrorLine, useAction, useErrorText, useMessages, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { COMMENTS_MAX, type Details, type File, type Files, type LineComment, type Verdict } from "./contract.ts";
import { messages } from "./messages.ts";
import { plain } from "./news.ts";
import { type Calls, Note } from "./parts.tsx";
import { type Row, rowsOf } from "./patch.ts";
import styles from "./pull-requests.module.css";
import { type Draft, doubtOf, givenBy, type Kept, nextId, useDraft } from "./review-draft.ts";
import { Said, visible } from "./said.tsx";
import { usePolling } from "./use-polling.ts";
import { Write } from "./write.tsx";

/** The changes of a commit stay as they are: a new one is a new question. */
const FILES_MS = 15 * 60_000;

export function FilesView({
	calls,
	machine,
	details,
	login,
	onSent,
}: {
	readonly calls: Calls;
	readonly machine: MachineId;
	readonly details: Details;
	readonly login: string;
	readonly onSent: () => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const { summary } = details;
	const { draft, change, now } = useDraft(`${machine} ${summary.url}`);
	const { value: newest, error } = usePolling(summary.url, details.head, FILES_MS, (ctx) =>
		calls.files({ machine, ref: summary.ref }, ctx),
	);
	const files = draft.files ?? newest;
	if (files === undefined) return error === undefined ? <Note>{t("loading")}</Note> : <ErrorLine text={error} />;
	const { comments } = draft;
	const locked = draft.sending || draft.doubt !== undefined;
	const open = summary.state === "open" && files.head !== "";
	const full = comments.length >= COMMENTS_MAX;
	const edit = (to: (draft: Draft) => Draft) => change(files, to);
	return (
		<section className={styles.section} data-changed-files={files.files.length}>
			<ErrorLine text={error} />
			{draft.files !== undefined && details.head !== "" && files.head !== details.head ? <Note>{t("filesOlder")}</Note> : null}
			<Note>{t("filesCount", files.files.length, files.head.slice(0, 8))}</Note>
			{open ? <Note>{t("filesHint")}</Note> : null}
			{files.files.map((file) => (
				<FileView
					comments={comments.filter(({ path }) => path === file.path)}
					file={file}
					key={`${files.head} ${files.version} ${file.path}`}
					name={`${machine} ${summary.url} ${files.head} ${files.version}`}
					edit={open && !full && !locked ? edit : undefined}
					onDrop={({ id }) => edit((now) => ({ ...now, comments: now.comments.filter((each) => each.id !== id) }))}
					locked={locked}
					writing={draft.writing}
					threads={details.threads.filter(({ path, resolved }) => path === file.path && !resolved).length}
				/>
			))}
			{files.cut ? <Note>{t("cut")}</Note> : null}
			{full ? <Note>{t("reviewFull", COMMENTS_MAX)}</Note> : null}
			{open ? (
				<Send
					calls={calls}
					details={details}
					draft={draft}
					edit={edit}
					files={files}
					key={summary.url}
					login={login}
					machine={machine}
					now={now}
					onSent={onSent}
				/>
			) : null}
		</section>
	);
}

const SIGNS = { same: " ", add: "+", remove: "-" } as const;
const FILE_STATES = { added: "fileAdded", removed: "fileRemoved", renamed: "fileRenamed", modified: "fileModified" } as const;

type Edit = (to: (draft: Draft) => Draft) => void;

type Commenting = {
	readonly file: File;
	/** What the fields' texts are kept by: the pull request and its commit. */
	readonly name: string;
	readonly comments: readonly Kept[];
	readonly writing: readonly string[];
	readonly locked: boolean;
	/** Changes the review; missing while nothing can be added. */
	readonly edit: Edit | undefined;
	readonly onDrop: (comment: Kept) => void;
};

function FileView({
	file,
	comments,
	threads,
	...rest
}: Commenting & { readonly threads: number }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(comments.length > 0 || rest.writing.some((each) => each.startsWith(`${file.path}\n`)));
	return (
		<details className={styles.file} onToggle={(event) => setOpen(event.currentTarget.open)} open={open}>
			<summary>
				<Said className={styles.path}>{file.from === undefined ? file.path : `${file.from} → ${file.path}`}</Said>{" "}
				<span className={styles.count}>
					{t("fileFacts", t(FILE_STATES[file.state]), file.added, file.removed)}
					{threads === 0 ? "" : ` · ${t("threadsOpen", threads)}`}
					{comments.length === 0 ? "" : ` · ${t("reviewComments", comments.length)}`}
				</span>
			</summary>
			{open ? <Lines comments={comments} file={file} {...rest} /> : null}
		</details>
	);
}

type Line = Exclude<Row, { readonly kind: "hunk" }>;

/** The same line, in a row or in a comment. */
const lineKey = ({ old, new: now }: Pick<LineComment, "old" | "new">) => `${old ?? ""}:${now ?? ""}`;

function Lines({ file, name, comments, writing, locked, edit, onDrop }: Commenting) {
	const { t } = useMessages(messages);
	const rows = useMemo(() => rowsOf(file.patch), [file.patch]);
	const open = (key: string) => edit?.((now) => ({ ...now, writing: [...now.writing.filter((each) => each !== key), key] }));
	if (rows.length === 0) return <Note>{t("fileNoText")}</Note>;
	const line = (row: Line) => {
		const key = lineKey(row);
		const own = comments.filter((each) => lineKey(each) === key);
		const field = `${file.path}\n${key}`;
		const number = row.new ?? row.old ?? 0;
		return (
			<div key={key}>
				<div className={styles.line} data-line={row.kind}>
					{edit === undefined ? (
						<span className={styles.number}>{number}</span>
					) : (
						<button
							aria-label={t("lineComment", number)}
							className={styles.number}
							onClick={() => open(field)}
							title={t("lineComment", number)}
							type="button"
						>
							{number}
						</button>
					)}
					<span aria-hidden="true">{SIGNS[row.kind]}</span>
					<code>{visible(row.text)}</code>
				</div>
				{own.map((each) => (
					<div className={styles.pending} key={each.id}>
						<p className={styles.body}>{each.body}</p>
						<Button density="compact" disabled={locked} hierarchy="tertiary" onClick={() => onDrop(each)}>
							{t("reviewDrop")}
						</Button>
					</div>
				))}
				{writing.includes(field) && edit !== undefined ? (
					<div className={styles.pending}>
						<Write
							busy={false}
							draft={`${name} ${file.path} ${key}`}
							label={t("lineComment", number)}
							onClose={() => edit((now) => ({ ...now, writing: now.writing.filter((each) => each !== field) }))}
							onSend={async (body) => {
								const comment = {
									id: nextId(),
									path: file.path,
									...(file.from === undefined ? {} : { from: file.from }),
									...(row.old === undefined ? {} : { old: row.old }),
									...(row.new === undefined ? {} : { new: row.new }),
									body,
								};
								edit((now) => ({ ...now, comments: [...now.comments, comment] }));
								return true;
							}}
							start
						>
							{t("reviewAdd")}
						</Write>
					</div>
				) : null}
			</div>
		);
	};
	return (
		<div className={styles.lines}>
			{rows.map((row, at) =>
				row.kind === "hunk" ? (
					// biome-ignore lint/suspicious/noArrayIndexKey: the rows of a commit never change.
					<div className={styles.hunk} key={`hunk ${at}`}>
						{visible(row.text)}
					</div>
				) : (
					line(row)
				),
			)}
		</div>
	);
}

const VERDICTS = { comment: "verdictComment", approve: "verdictApprove", changes: "verdictChanges" } as const;

function Send({
	calls,
	machine,
	details: { summary, review },
	login,
	files,
	draft,
	edit,
	now,
	onSent,
}: {
	readonly calls: Calls;
	readonly machine: MachineId;
	readonly details: Details;
	readonly login: string;
	readonly files: Files;
	readonly draft: Draft;
	readonly edit: Edit;
	/** The draft as it is when asked. */
	readonly now: () => Draft;
	readonly onSent: () => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const errorText = useErrorText();
	// It keeps the server's object until the answer is there, also when the person leaves the session meanwhile.
	const action = useAction(calls);
	const [picked, setPicked] = useState<Verdict>("comment");
	const { comments, body, sending, said, doubt, given } = draft;
	const locked = sending || doubt !== undefined;
	const fresh = (verdict: Verdict) => !given.includes(givenBy(login, files.head, verdict));
	const offered: Verdict[] = [
		"comment",
		...(review.offered && fresh("approve") ? (["approve"] as const) : []),
		...(review.changes && fresh("changes") ? (["changes"] as const) : []),
	];
	const verdict = offered.includes(picked) ? picked : "comment";
	const something = body.trim() !== "" || (verdict !== "changes" && comments.length > 0) || verdict === "approve";
	const send = async () => {
		const { head, version } = files;
		// Another view may send it at this moment.
		if (head === "" || now().sending || now().doubt !== undefined) return;
		edit(({ said: _before, ...rest }) => ({ ...rest, sending: true }));
		const sent = { head, version, verdict, body, comments: comments.map(({ id: _id, ...comment }) => comment) };
		await action.overlap(async (ctx) => {
			try {
				const answer = await calls.review({ machine, ref: summary.ref, login, review: sent }, ctx);
				const gone = new Set(comments.slice(0, answer.comments).map(({ id }) => id));
				const open = comments.slice(answer.comments, answer.comments + (answer.doubt?.comments ?? 0)).map(({ id }) => id);
				const why = answer.why === undefined ? undefined : visible(text(answer.why));
				const part = why === undefined ? t("reviewSent") : t("reviewPart", answer.comments, comments.length, why);
				edit((rest) => ({
					...rest,
					sending: false,
					// What was sent is not sent again; the rest stays to try once more.
					comments: rest.comments.filter(({ id }) => !gone.has(id)),
					body: answer.body && rest.body === body ? "" : rest.body,
					given: why === undefined && verdict !== "comment" ? [...rest.given, givenBy(login, head, verdict)] : rest.given,
					doubt: doubtOf({
						ids: open,
						body: answer.doubt?.body === true,
						verdict: answer.doubt?.verdict === true ? verdict : undefined,
						login,
					}),
					said: { text: part, bad: why !== undefined },
				}));
			} catch (error) {
				// The server answers when the host stays silent, so a clear refusal needs no such warning.
				const lost = !isChordError(error, "forbidden") && !isChordError(error, "invalid");
				const words = visible(errorText(error));
				edit((rest) => ({
					...rest,
					sending: false,
					doubt: lost
						? doubtOf({
								ids: comments.map(({ id }) => id),
								body: body.trim() !== "",
								verdict: verdict === "comment" ? undefined : verdict,
								login,
							})
						: undefined,
					said: { text: words, bad: true },
				}));
			}
		});
		await onSent();
	};
	/** Takes one thing out of doubt; one that is there is not sent again. */
	const settle = (there: boolean, what: number | "body" | "verdict") =>
		edit(({ doubt: open, said: _said, ...rest }) => ({
			...rest,
			comments: rest.comments.filter(({ id }) => !there || id !== what),
			body: there && what === "body" ? "" : rest.body,
			given:
				there && what === "verdict" && open?.verdict !== undefined
					? [...rest.given, givenBy(open.login, files.head, open.verdict)]
					: rest.given,
			doubt:
				open &&
				doubtOf({
					...open,
					ids: open.ids.filter((id) => id !== what),
					body: open.body && what !== "body",
					verdict: what === "verdict" ? undefined : open.verdict,
				}),
		}));
	const inDoubt: { readonly what: number | "body" | "verdict"; readonly name: string }[] = [
		...comments
			.filter(({ id }) => doubt?.ids.includes(id))
			.map((each) => ({ what: each.id, name: `${each.path}:${each.new ?? each.old}: ${plain(each.body, 2000)}` })),
		...(doubt?.body ? [{ what: "body" as const, name: plain(body, 2000) }] : []),
		...(doubt?.verdict === undefined ? [] : [{ what: "verdict" as const, name: t(VERDICTS[doubt.verdict]) }]),
	];
	return (
		<div className={styles.verdict} data-review={comments.length}>
			<Heading level={3} size={5}>
				{t("reviewYours")}
			</Heading>
			<Text>{t("reviewComments", comments.length)}</Text>
			<TextArea
				aria-label={t("reviewBody")}
				disabled={locked}
				maxLength={30_000}
				onValueChange={(next) => edit((rest) => ({ ...rest, body: next }))}
				placeholder={t("reviewBody")}
				rows={3}
				value={body}
			/>
			<div className={styles.buttons}>
				{offered.length > 1 ? (
					<select
						aria-label={t("verdict")}
						className={styles.select}
						onChange={(event) => setPicked(event.target.value as Verdict)}
						value={verdict}
					>
						{offered.map((each) => (
							<option key={each} value={each}>
								{t(VERDICTS[each])}
							</option>
						))}
					</select>
				) : null}
				<ConfirmPopover
					act={t("reviewSend")}
					// Another question once what it asks about is another one.
					key={`${files.head} ${files.version} ${login} ${verdict} ${comments.length}`}
					onConfirm={send}
					text={t("reviewText", login, files.head.slice(0, 8))}
					title={t("reviewSure", t(VERDICTS[verdict]))}
					trigger={
						<Button disabled={!something || locked} hierarchy="primary">
							{t("reviewSend")}
						</Button>
					}
				/>
			</div>
			{doubt === undefined ? null : (
				<>
					<Text>{t("reviewDoubt")}</Text>
					<ul className={styles.list} data-review-doubt="">
						{inDoubt.map(({ what, name }) => (
							<li className={styles.pending} key={what}>
								<Said>{name}</Said>
								<div className={styles.buttons}>
									<Button density="compact" hierarchy="secondary" onClick={() => settle(true, what)}>
										{t("reviewThere")}
									</Button>
									<Button density="compact" hierarchy="secondary" onClick={() => settle(false, what)}>
										{t("reviewNotThere")}
									</Button>
								</div>
							</li>
						))}
					</ul>
				</>
			)}
			{said === undefined ? null : said.bad ? (
				<ErrorLine text={said.text} />
			) : (
				<Text className={styles.note} role="status">
					{said.text}
				</Text>
			)}
		</div>
	);
}

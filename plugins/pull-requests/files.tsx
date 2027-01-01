// The changed files of a pull request, and a review of them: comments on lines are kept here until they are sent together.
// They are about the commit that is shown, so newer changes wait while there are any.

import { Button, Heading, Text, TextArea } from "@earendil-works/elanor-react";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConfirmPopover, ErrorLine, useAction, useMessages, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { COMMENTS_MAX, type Details, type File, type Files, type LineComment, type Verdict } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Calls, Note } from "./parts.tsx";
import { type Row, rowsOf } from "./patch.ts";
import styles from "./pull-requests.module.css";
import { Said, visible } from "./said.tsx";
import { usePolling } from "./use-polling.ts";
import { Write } from "./write.tsx";

/** The changes of a commit stay as they are: a new one is a new question. */
const FILES_MS = 15 * 60_000;

/** A review that is not sent, by its pull request's address, with the changes it is about. */
type Draft = { readonly files: Files; readonly comments: readonly LineComment[]; readonly body: string };
const reviews = new Map<string, Draft>();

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
	const [draft, setDraft] = useState(reviews.get(summary.url));
	const keep = (next: Draft | undefined) => {
		const empty = next === undefined || (next.comments.length === 0 && next.body === "");
		if (empty) reviews.delete(summary.url);
		else reviews.set(summary.url, next);
		setDraft(empty ? undefined : next);
	};
	const { value: newest, error } = usePolling(summary.url, details.head, FILES_MS, (ctx) =>
		calls.files({ machine, ref: summary.ref }, ctx),
	);
	const files = draft?.files ?? newest;
	if (files === undefined) return error === undefined ? <Note>{t("loading")}</Note> : <ErrorLine text={error} />;
	const { comments, body } = draft ?? { comments: [], body: "" };
	const open = summary.state === "open" && files.head !== "";
	const full = comments.length >= COMMENTS_MAX;
	const add = (comment: LineComment) => keep({ files, body, comments: [...comments, comment] });
	const drop = (comment: LineComment) => keep({ files, body, comments: comments.filter((each) => each !== comment) });
	return (
		<section className={styles.section} data-changed-files={files.files.length}>
			<ErrorLine text={error} />
			{draft !== undefined && details.head !== "" && files.head !== details.head ? <Note>{t("filesOlder")}</Note> : null}
			<Note>{t("filesCount", files.files.length, files.head.slice(0, 8))}</Note>
			{open ? <Note>{t("filesHint")}</Note> : null}
			{files.files.map((file) => (
				<FileView
					comments={comments.filter(({ path }) => path === file.path)}
					file={file}
					key={file.path}
					name={summary.url}
					onAdd={open && !full ? add : undefined}
					onDrop={drop}
					threads={details.threads.filter(({ path, resolved }) => path === file.path && !resolved).length}
				/>
			))}
			{files.cut ? <Note>{t("cut")}</Note> : null}
			{full ? <Note>{t("reviewFull", COMMENTS_MAX)}</Note> : null}
			{open ? (
				<Send
					calls={calls}
					details={details}
					draft={{ files, comments, body }}
					keep={keep}
					login={login}
					machine={machine}
					onSent={onSent}
				/>
			) : null}
		</section>
	);
}

const SIGNS = { same: " ", add: "+", remove: "-" } as const;
const FILE_STATES = { added: "fileAdded", removed: "fileRemoved", renamed: "fileRenamed", modified: "fileModified" } as const;

function FileView({
	file,
	name,
	comments,
	threads,
	onAdd,
	onDrop,
}: {
	readonly file: File;
	readonly name: string;
	readonly comments: readonly LineComment[];
	readonly threads: number;
	readonly onAdd: ((comment: LineComment) => void) | undefined;
	readonly onDrop: (comment: LineComment) => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(comments.length > 0);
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
			{open ? <Lines comments={comments} file={file} name={name} onAdd={onAdd} onDrop={onDrop} /> : null}
		</details>
	);
}

type Line = Exclude<Row, { readonly kind: "hunk" }>;

/** The same line, in a row or in a comment. */
const lineKey = ({ old, new: now }: Pick<LineComment, "old" | "new">) => `${old ?? ""}:${now ?? ""}`;

function Lines({
	file,
	name,
	comments,
	onAdd,
	onDrop,
}: {
	readonly file: File;
	readonly name: string;
	readonly comments: readonly LineComment[];
	readonly onAdd: ((comment: LineComment) => void) | undefined;
	readonly onDrop: (comment: LineComment) => void;
}) {
	const { t } = useMessages(messages);
	const rows = useMemo(() => rowsOf(file.patch), [file.patch]);
	const [writing, setWriting] = useState<string>();
	if (rows.length === 0) return <Note>{t("fileNoText")}</Note>;
	const line = (row: Line) => {
		const key = lineKey(row);
		const own = comments.filter((each) => lineKey(each) === key);
		const number = row.new ?? row.old ?? 0;
		return (
			<div key={key}>
				<div className={styles.line} data-line={row.kind}>
					{onAdd === undefined ? (
						<span className={styles.number}>{number}</span>
					) : (
						<button
							aria-label={t("lineComment", number)}
							className={styles.number}
							onClick={() => setWriting(key)}
							title={t("lineComment", number)}
							type="button"
						>
							{number}
						</button>
					)}
					<span aria-hidden="true">{SIGNS[row.kind]}</span>
					<code>{visible(row.text)}</code>
				</div>
				{own.map((each, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: two may say the same.
					<div className={styles.pending} key={at}>
						<p className={styles.body}>{each.body}</p>
						<Button density="compact" hierarchy="tertiary" onClick={() => onDrop(each)}>
							{t("reviewDrop")}
						</Button>
					</div>
				))}
				{writing === key && onAdd !== undefined ? (
					<div className={styles.pending}>
						<Write
							busy={false}
							draft={`${name} ${file.path} ${key}`}
							label={t("lineComment", number)}
							onClose={() => setWriting(undefined)}
							onSend={async (body) => {
								onAdd({
									path: file.path,
									...(file.from === undefined ? {} : { from: file.from }),
									...(row.old === undefined ? {} : { old: row.old }),
									...(row.new === undefined ? {} : { new: row.new }),
									body,
								});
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
	draft,
	keep,
	onSent,
}: {
	readonly calls: Calls;
	readonly machine: MachineId;
	readonly details: Details;
	readonly login: string;
	readonly draft: Draft;
	readonly keep: (draft: Draft | undefined) => void;
	readonly onSent: () => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const action = useAction();
	const [picked, setPicked] = useState<Verdict>("comment");
	const [sent, setSent] = useState<string>();
	const { files, comments, body } = draft;
	const offered: Verdict[] = [
		"comment",
		...(review.offered ? (["approve"] as const) : []),
		...(review.changes ? (["changes"] as const) : []),
	];
	const verdict = offered.includes(picked) ? picked : "comment";
	const something = body.trim() !== "" || (verdict !== "changes" && comments.length > 0) || verdict === "approve";
	const send = async () => {
		const { head } = files;
		if (head === "") return;
		setSent(undefined);
		const given = { head, verdict, body, comments: [...comments] };
		const done = await action.run((ctx) => calls.review({ machine, ref: summary.ref, login, review: given }, ctx));
		if (done.kind === "done") {
			const { comments: count, body: said, why } = done.value;
			// What was sent is not sent again; the rest stays to try once more.
			keep({ files, comments: comments.slice(count), body: said ? "" : body });
			setSent(why === undefined ? t("reviewSent") : t("reviewPart", count, comments.length, visible(text(why))));
		}
		await onSent();
	};
	return (
		<div className={styles.verdict} data-review={comments.length}>
			<Heading level={3} size={5}>
				{t("reviewYours")}
			</Heading>
			<Text>{t("reviewComments", comments.length)}</Text>
			<TextArea
				aria-label={t("reviewBody")}
				disabled={action.pending}
				maxLength={30_000}
				onValueChange={(next) => keep({ ...draft, body: next })}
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
					onConfirm={send}
					text={t("reviewText", login, files.head.slice(0, 8))}
					title={t("reviewSure", t(VERDICTS[verdict]))}
					trigger={
						<Button disabled={!something || action.pending} hierarchy="primary">
							{t("reviewSend")}
						</Button>
					}
				/>
			</div>
			<ErrorLine text={action.error === undefined ? undefined : visible(action.error)} />
			{sent === undefined ? null : (
				<Text className={styles.note} role="status">
					{sent}
				</Text>
			)}
		</div>
	);
}

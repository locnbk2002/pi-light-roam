// What is picked in the graph: a commit whole, the uncommitted changes, or two of them compared; with the changed files,
// and a file's diff under it at a click.

import { Button, CopyButton, IconButton, Text } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	ChevronRightIcon,
	CodeLines,
	ErrorLine,
	ExpandMoreIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, type Ref, useMemo, useState } from "react";
import { type ChangedFile, type Commit, type Span, WORKING } from "./contract.ts";
import styles from "./git-graph.module.css";
import { messages } from "./messages.ts";
import type { Picked } from "./pane.tsx";
import { patchLines } from "./patch.ts";
import { type Repo, useAnswer } from "./repo.ts";
import { Labels, Said, visible } from "./said.tsx";

export function Details({
	repo,
	picked,
	mark,
	disk,
	onClose,
	onCompare,
	onGo,
	section,
}: {
	readonly repo: Repo;
	readonly picked: Picked;
	/** Changes with the branches, and so with a commit's labels. */
	readonly mark: string;
	/** Changes with the files on disk. */
	readonly disk: string;
	readonly onClose: () => void;
	readonly onCompare: () => void;
	readonly onGo: (hash: string) => void;
	readonly section: Ref<HTMLElement>;
}) {
	const { t } = useMessages(messages);
	const span = useMemo(
		(): Span => (picked.kind === "one" ? { to: picked.key } : { from: picked.from, to: picked.to }),
		[picked],
	);
	return (
		<section aria-label={t("details")} className={styles.details} data-git-details="" ref={section} tabIndex={-1}>
			<header className={styles.detailsHead}>
				<IconButton aria-label={t("back")} density="default" onClick={onClose} title={t("back")}>
					<ArrowBackIcon />
				</IconButton>
				{picked.kind === "one" ? (
					<Button density="compact" hierarchy="tertiary" onClick={onCompare}>
						{t("compareWith")}
					</Button>
				) : (
					<Text>{t("comparing")}</Text>
				)}
			</header>
			{picked.kind === "two" ? (
				<dl className={styles.sides}>
					<dt>{t("older")}</dt>
					<dd>
						<Side onGo={onGo} revision={picked.from} />
					</dd>
					<dt>{t("newer")}</dt>
					<dd>
						<Side onGo={onGo} revision={picked.to} />
					</dd>
				</dl>
			) : picked.key === WORKING ? (
				<Text className={styles.title}>{t("uncommittedTitle")}</Text>
			) : (
				<CommitFacts hash={picked.key} mark={mark} onGo={onGo} repo={repo} />
			)}
			<Files disk={span.to === WORKING ? disk : ""} key={`${span.from} ${span.to}`} repo={repo} span={span} />
		</section>
	);
}

/** One side of a comparison: a commit to go to, or the uncommitted changes. */
function Side({ revision, onGo }: { readonly revision: string; readonly onGo: (hash: string) => void }) {
	const { t } = useMessages(messages);
	return revision === WORKING ? <>{t("uncommittedTitle")}</> : <HashLink hash={revision} onGo={onGo} />;
}

function HashLink({ hash, onGo }: { readonly hash: string; readonly onGo: (hash: string) => void }) {
	return (
		<button className={styles.hashLink} onClick={() => onGo(hash)} type="button">
			{hash.slice(0, 8)}
		</button>
	);
}

function CommitFacts({
	repo,
	hash,
	mark,
	onGo,
}: {
	readonly repo: Repo;
	readonly hash: string;
	readonly mark: string;
	readonly onGo: (hash: string) => void;
}) {
	const { t } = useMessages(messages);
	const answer = useAnswer(hash, mark, (ctx) => repo.graph.commit({ ...repo.at, hash }, ctx));
	if (answer.kind === "loading") return <Text className={styles.note}>{t("loading")}</Text>;
	if (answer.kind === "failed") return <ErrorLine text={answer.error} />;
	const commit = answer.value;
	return (
		<>
			<Labels copy labels={commit.labels} />
			<pre className={styles.message}>
				<bdi>{visible(commit.message)}</bdi>
			</pre>
			{commit.cut ? <Text className={styles.note}>{t("messageCut")}</Text> : null}
			<div className={styles.whole}>
				<code>{commit.hash}</code>
				<CopyButton aria-label={t("copyHash")} copiedLabel={t("copied")} value={commit.hash} />
			</div>
			<dl className={styles.sides}>
				<People commit={commit} />
				{commit.parents.length === 0 ? null : (
					<>
						<dt>{t("parents")}</dt>
						<dd>
							{commit.parents.map((parent) => (
								<HashLink hash={parent} key={parent} onGo={onGo} />
							))}
						</dd>
					</>
				)}
			</dl>
			{commit.parents.length > 1 ? <Text className={styles.note}>{t("merge")}</Text> : null}
		</>
	);
}

/** Who wrote the commit and when, and who committed it where that is someone else. */
function People({ commit }: { readonly commit: Commit }) {
	const { t, locale } = useMessages(messages);
	const time = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
	const { author, email, at, committer, committerEmail, committedAt } = commit;
	return (
		<>
			<dt>{t("author")}</dt>
			<dd>
				<Said>{`${author} <${email}>`}</Said> {time(at)}
			</dd>
			{author === committer && email === committerEmail ? null : (
				<>
					<dt>{t("committer")}</dt>
					<dd>
						<Said>{`${committer} <${committerEmail}>`}</Said> {time(committedAt)}
					</dd>
				</>
			)}
		</>
	);
}

/** The files `span` changed, each with its diff when it is open. */
function Files({ repo, span, disk }: { readonly repo: Repo; readonly span: Span; readonly disk: string }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
	const answer = useAnswer("", disk, (ctx) => repo.graph.files({ ...repo.at, span }, ctx));
	if (answer.kind === "loading") return <Text className={styles.note}>{t("loading")}</Text>;
	if (answer.kind === "failed") return <ErrorLine text={answer.error} />;
	const { files, cut } = answer.value;
	const toggle = (path: string) =>
		setOpen((now) => {
			const next = new Set(now);
			if (!next.delete(path)) next.add(path);
			return next;
		});
	return (
		<>
			<Text className={styles.title}>{t("files", files.length)}</Text>
			<ul className={styles.files}>
				{files.map((file) => (
					<li className={styles.file} data-git-file={file.path} key={file.path}>
						<button
							aria-expanded={open.has(file.path)}
							className={styles.fileHead}
							onClick={() => toggle(file.path)}
							type="button"
						>
							{open.has(file.path) ? <ExpandMoreIcon /> : <ChevronRightIcon />}
							<FileStatus status={file.status} />
							<Said className={styles.path}>{file.path}</Said>
							{file.additions ? <span className={styles.added}>{`+${file.additions}`}</span> : null}
							{file.deletions ? <span className={styles.removed}>{`−${file.deletions}`}</span> : null}
						</button>
						{file.previous === undefined ? null : (
							<Said className={styles.previous}>{t("renamedFrom", file.previous)}</Said>
						)}
						{open.has(file.path) ? <Diff disk={disk} file={file} repo={repo} span={span} /> : null}
					</li>
				))}
			</ul>
			{cut ? <Text className={styles.note}>{t("filesCut")}</Text> : null}
		</>
	);
}

/** Each status's letter, as Git writes it, and its words. */
const STATUSES = {
	added: ["A", "statusAdded"],
	modified: ["M", "statusModified"],
	deleted: ["D", "statusDeleted"],
	renamed: ["R", "statusRenamed"],
	copied: ["C", "statusCopied"],
	type: ["T", "statusType"],
	conflict: ["U", "statusConflict"],
} as const;

function FileStatus({ status }: { readonly status: ChangedFile["status"] }) {
	const { t } = useMessages(messages);
	const [letter, words] = STATUSES[status];
	return (
		<abbr className={styles.status} data-status={status} title={t(words)}>
			{letter}
		</abbr>
	);
}

/** A longer patch is drawn on request only. */
const LARGE = 256 * 1024;

/** One file's diff. */
function Diff({
	repo,
	span,
	file: { path, previous },
	disk,
}: {
	readonly repo: Repo;
	readonly span: Span;
	readonly file: ChangedFile;
	readonly disk: string;
}) {
	const { t } = useMessages(messages);
	const [large, setLarge] = useState(false);
	const answer = useAnswer("", disk, (ctx) =>
		repo.graph.patch({ ...repo.at, span, path, ...(previous === undefined ? {} : { previous }) }, ctx),
	);
	if (answer.kind === "loading") return <Text className={styles.note}>{t("loading")}</Text>;
	if (answer.kind === "failed") return <ErrorLine text={answer.error} />;
	const { text, cut } = answer.value;
	if (text.length > LARGE && !large)
		return (
			<Button density="compact" hierarchy="secondary" onClick={() => setLarge(true)}>
				{t("showLarge", Math.round(text.length / 1024))}
			</Button>
		);
	return (
		<>
			<DiffText patch={text} />
			{cut ? <Text className={styles.note}>{t("patchCut")}</Text> : null}
		</>
	);
}

const NO_COLORS = { from: 0, lines: [] };
const SIGNS = { same: " ", added: "+", removed: "-" } as const;

function DiffText({ patch }: { readonly patch: string }) {
	const { t } = useMessages(messages);
	const lines = useMemo(() => patchLines(patch), [patch]);
	const texts = useMemo(() => lines.map(({ text }) => visible(text)), [lines]);
	const draw = useMemo(
		() =>
			(at: number, content: ReactNode): ReactNode => {
				const line = lines[at]!;
				if (line.kind === "hunk" || line.kind === "note")
					return (
						<div className={styles.diffLine} data-line={line.kind}>
							<bdi>{content}</bdi>
						</div>
					);
				return (
					<div className={styles.diffLine} data-line={line.kind}>
						<span className={styles.number}>{line.old}</span>
						<span className={styles.number}>{line.new}</span>
						<span className={styles.sign}>{SIGNS[line.kind]}</span>
						<bdi>{content}</bdi>
					</div>
				);
			},
		[lines],
	);
	if (lines.length === 0) return <Text className={styles.note}>{t("noText")}</Text>;
	return (
		<div className={styles.diff} data-git-diff="" data-selectable="">
			<CodeLines colors={NO_COLORS} line={draw} lines={texts} onShown={ignoreShown} />
		</div>
	);
}

/** The lines get no colours, so nobody needs to know which are in sight. */
function ignoreShown(): void {}

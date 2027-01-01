// The two panels over the graph: which branches it shows, and the search for a commit.

import { Button, Input, Text } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type FormEvent, useState } from "react";
import { BRANCHES_MAX, CHOSEN_MAX, FOUND_MAX, type Found } from "./contract.ts";
import styles from "./git-graph.module.css";
import { messages } from "./messages.ts";
import { type Repo, useAnswer } from "./repo.ts";
import { Labels, Said, visible } from "./said.tsx";

/** The branches of `repo` to tick; none ticked shows all. `mark` changes with them. */
export function BranchPanel({
	repo,
	mark,
	chosen,
	onChoose,
}: {
	readonly repo: Repo;
	readonly mark: string;
	readonly chosen: readonly string[] | undefined;
	readonly onChoose: (branches: readonly string[] | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const [filter, setFilter] = useState("");
	const answer = useAnswer("", mark, (ctx) => repo.graph.branches(repo.at, ctx));
	const toggle = (ref: string) => {
		const now = chosen ?? [];
		const next = now.includes(ref) ? now.filter((each) => each !== ref) : [...now, ref];
		onChoose(next.length === 0 ? undefined : next);
	};
	const wanted = filter.trim().toLowerCase();
	const full = chosen !== undefined && chosen.length >= CHOSEN_MAX;
	return (
		<section aria-label={t("branches")} className={styles.panel}>
			<div className={styles.panelHead}>
				<Input
					aria-label={t("filterBranches")}
					onChange={(event) => setFilter(event.target.value)}
					placeholder={t("filterBranches")}
					value={filter}
				/>
				<Button
					density="compact"
					disabled={chosen === undefined}
					hierarchy="secondary"
					onClick={() => onChoose(undefined)}
				>
					{t("showAll")}
				</Button>
			</div>
			{full ? <Text className={styles.note}>{t("chosenMax", CHOSEN_MAX)}</Text> : null}
			{answer.kind === "loading" ? <Text className={styles.note}>{t("loading")}</Text> : null}
			{answer.kind === "failed" ? <ErrorLine text={answer.error} /> : null}
			{answer.kind === "ready" ? (
				<div className={styles.choices}>
					{answer.value.branches
						.filter(({ name }) => name.toLowerCase().includes(wanted))
						.map(({ ref, name, kind }) => {
							const on = chosen?.includes(ref) ?? false;
							return (
								<label className={styles.choice} key={ref}>
									<input checked={on} disabled={full && !on} onChange={() => toggle(ref)} type="checkbox" />
									<span className={styles.label} data-git-label={kind}>
										<Said>{name}</Said>
									</span>
								</label>
							);
						})}
					{answer.value.cut ? <Text className={styles.note}>{t("branchesCut", BRANCHES_MAX)}</Text> : null}
				</div>
			) : null}
		</section>
	);
}

/** The search in the history of `branches` (all without). */
export function FindPanel({
	repo,
	branches,
	onGo,
}: {
	readonly repo: Repo;
	readonly branches: readonly string[] | undefined;
	readonly onGo: (hash: string) => void;
}) {
	const { t } = useMessages(messages);
	const [text, setText] = useState("");
	const [result, setResult] = useState<{ readonly found: readonly Found[]; readonly cut: boolean }>();
	const action = useAction();
	const search = async (event: FormEvent) => {
		event.preventDefault();
		const wanted = text.trim();
		if (wanted === "") return;
		const shown = branches === undefined ? {} : { branches: [...branches] };
		const answer = await action.run((ctx) => repo.graph.find({ ...repo.at, ...shown, text: wanted }, ctx));
		if (answer.kind === "done") setResult(answer.value);
	};
	return (
		<section aria-label={t("find")} className={styles.panel}>
			<form className={styles.panelHead} onSubmit={(event) => void search(event)}>
				<Input
					aria-label={t("find")}
					autoFocus
					maxLength={200}
					onChange={(event) => setText(event.target.value)}
					placeholder={t("findHint")}
					value={text}
				/>
				<Button density="compact" disabled={action.pending} hierarchy="secondary" type="submit">
					{t("findSubmit")}
				</Button>
			</form>
			<ErrorLine text={action.error === undefined ? undefined : visible(action.error)} />
			{result?.found.length === 0 ? <Text className={styles.note}>{t("foundNone")}</Text> : null}
			{result === undefined || result.found.length === 0 ? null : (
				<ul className={styles.choices}>
					{result.found.map(({ hash, by, author, at, subject, label }) => (
						<li key={`${by} ${label?.ref ?? ""} ${hash}`}>
							<button className={styles.found} onClick={() => onGo(hash)} type="button">
								<span className={styles.subject}>
									<Labels labels={label === undefined ? [] : [label]} />
									<Said>{subject}</Said>
								</span>
								<span className={styles.facts}>
									<Said className={styles.author}>{author}</Said>
									<TimeAgo at={at} className={styles.ago} />
									<code className={styles.hash}>{hash.slice(0, 8)}</code>
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
			{result?.cut ? <Text className={styles.note}>{t("foundCut", FOUND_MAX)}</Text> : null}
		</section>
	);
}

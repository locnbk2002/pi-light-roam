// A repository's GitHub workflow runs or GitLab pipelines, the jobs of one, and a job's log: each in place of the one before.

import { Button, Heading } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ConfirmPopover, ErrorLine, OpenInNewIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { aboutLog, useAsk } from "./ask.ts";
import type { Job, Run, RunAction } from "./contract.ts";
import { type JobAt, LogView } from "./log-view.tsx";
import { messages } from "./messages.ts";
import { type Ask, type Calls, CHECKS, Note, Out } from "./parts.tsx";
import type { HostPlace } from "./place.tsx";
import styles from "./pull-requests.module.css";
import { Said, visible } from "./said.tsx";
import { usePolling } from "./use-polling.ts";

/** How often the runs and the jobs are read, in ms. */
const RUNS_MS = 30_000;
const JOBS_MS = 15_000;

type Of = "branch" | "default" | "all";
const OF = { branch: "runsBranch", default: "runsDefault", all: "runsAll" } as const;

type At = { readonly calls: Calls; readonly machine: MachineId; readonly place: HostPlace };

export function Pipelines({
	branch,
	moment,
	session,
	conversation,
	...at
}: At & {
	/** The one checked out; empty without. */
	readonly branch: string;
	readonly moment: string;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { calls, machine, place } = at;
	const { host, repo } = place;
	const { t } = useMessages(messages);
	const action = useAction();
	const submit = useAsk(session, conversation);
	const [picked, setPicked] = useState<Of>("branch");
	const [opened, setOpened] = useState<Run>();
	const [log, setLog] = useState<JobAt>();
	const of = branch === "" && picked === "branch" ? "all" : picked;
	const asked = of === "branch" ? { kind: of, branch } : { kind: of };
	const { value, error, refresh } = usePolling(`${of} ${branch}`, moment, RUNS_MS, (ctx) =>
		calls.runs({ machine, host, repo, of: asked }, ctx),
	);
	// The list may have lost it since to newer ones.
	const run = opened && (value?.runs.find(({ id }) => id === opened.id) ?? opened);
	const control = async (what: RunAction, login: string) => {
		await action.run((ctx) => calls.control({ machine, host, repo, login, action: what }, ctx));
		await refresh();
	};
	const ask: Ask = submit && (async (text) => (await action.run((ctx) => submit(text, ctx))).kind === "done");
	const problems = (
		<>
			<ErrorLine text={error} />
			<ErrorLine text={action.error === undefined ? undefined : visible(action.error)} />
		</>
	);
	if (log !== undefined)
		return (
			<>
				{problems}
				<LogView
					ask={ask && ((end) => ask(aboutLog(run?.url ?? "", log, end)))}
					calls={calls}
					job={log}
					key={log.id}
					machine={machine}
					onBack={() => setLog(undefined)}
				/>
			</>
		);
	if (run !== undefined)
		return (
			<>
				<div className={styles.buttons}>
					<Button density="compact" hierarchy="tertiary" onClick={() => setOpened(undefined)}>
						{t("back")}
					</Button>
				</div>
				{problems}
				<Jobs
					{...at}
					busy={action.pending}
					key={run.id}
					login={value?.may === true ? value.login : undefined}
					onDo={control}
					onLog={setLog}
					run={run}
				/>
			</>
		);
	return (
		<>
			<select
				aria-label={t("runsWhich")}
				className={styles.select}
				onChange={(event) => setPicked(event.target.value as Of)}
				value={of}
			>
				{(Object.keys(OF) as Of[])
					.filter((each) => each !== "branch" || branch !== "")
					.map((each) => (
						<option key={each} value={each}>
							{each === "branch" ? t("runsBranch", visible(branch)) : t(OF[each] as "runsDefault" | "runsAll")}
						</option>
					))}
			</select>
			{problems}
			{value === undefined ? (
				error === undefined ? (
					<Note>{t("loading")}</Note>
				) : null
			) : (
				<>
					<Note>{t("asAccount", value.login)}</Note>
					{value.runs.length === 0 ? <Note>{t("runsNone")}</Note> : null}
					<ul className={styles.list} data-runs={of}>
						{value.runs.map((each) => (
							<li className={styles.row} key={each.id}>
								<button className={styles.open} onClick={() => setOpened(each)} type="button">
									<Said>{each.name}</Said>
								</button>
								<RunFacts run={each} />
							</li>
						))}
					</ul>
				</>
			)}
		</>
	);
}

function RunFacts({ run }: { readonly run: Run }) {
	const { t, locale } = useMessages(messages);
	return (
		<div className={`${styles.facts} ${styles.check}`} data-check={run.state}>
			<span className={styles.mark}>{t(CHECKS[run.state])}</span>
			<Said>{run.branch}</Said>
			<Said>{run.event}</Said>
			<time dateTime={new Date(run.at).toISOString()}>
				{new Date(run.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
			</time>
		</div>
	);
}

/** Run again and stop, for what can be. Both ask first: a job may deploy. */
function Controls({
	of,
	what,
	name,
	login,
	busy,
	onDo,
}: {
	/** Who does it; missing: the account may not. */
	readonly login: string | undefined;
	readonly of: Pick<Run, "id" | "again" | "stop">;
	readonly what: "Run" | "Job";
	readonly name: string;
	readonly busy: boolean;
	readonly onDo: (action: RunAction, login: string) => Promise<void>;
}) {
	const { t } = useMessages(messages);
	if (login === undefined || (!of.again && !of.stop)) return null;
	const [kind, label] = of.again ? (["retry", "retry"] as const) : (["cancel", "stop"] as const);
	return (
		<ConfirmPopover
			act={t(label)}
			// An open question goes away when it would ask for something else.
			key={`${kind} ${of.id} ${login}`}
			onConfirm={() => onDo({ kind: `${kind}${what}`, id: of.id }, login)}
			text={t(of.again ? "retryText" : "stopText", login)}
			title={t(of.again ? "retrySure" : "stopSure", visible(name))}
			trigger={
				<Button density="compact" disabled={busy} hierarchy="secondary">
					{t(label)}
				</Button>
			}
		/>
	);
}

function Jobs({
	calls,
	machine,
	place: { host, repo },
	run: listed,
	login,
	busy,
	onDo,
	onLog,
}: At & {
	readonly run: Run;
	/** Who may run it again and stop it, if the account may. */
	readonly login: string | undefined;
	readonly busy: boolean;
	readonly onDo: (action: RunAction, login: string) => Promise<void>;
	readonly onLog: (job: JobAt) => void;
}) {
	const { t } = useMessages(messages);
	// A change of the run is one of its jobs.
	const { value, error, refresh } = usePolling(listed.id, listed.state, JOBS_MS, (ctx) =>
		calls.jobs({ machine, host, repo, run: listed.id }, ctx),
	);
	const run = value?.run ?? listed;
	const control = async (action: RunAction, as: string) => {
		await onDo(action, as);
		await refresh();
	};
	const row = (job: Job) => (
		<li className={styles.check} data-check={job.state} key={job.id}>
			<span className={styles.mark}>{t(CHECKS[job.state])}</span>
			{job.log ? (
				<button
					className={styles.open}
					onClick={() => onLog({ host, repo, id: job.id, name: job.name, url: job.url, live: job.state === "running" })}
					type="button"
				>
					<Said>{job.name}</Said>
				</button>
			) : (
				<Out url={job.url}>
					<Said>{job.name}</Said>
				</Out>
			)}
			<Controls busy={busy} login={login} name={job.name} of={job} onDo={control} what="Job" />
		</li>
	);
	return (
		<section className={styles.section}>
			<Heading level={2} size={4}>
				<Out url={run.url}>
					<Said>{run.name}</Said> <OpenInNewIcon />
				</Out>
			</Heading>
			<RunFacts run={run} />
			<div className={styles.buttons}>
				<Controls busy={busy} login={login} name={run.name} of={run} onDo={control} what="Run" />
			</div>
			<ErrorLine text={error} />
			{value === undefined ? (
				error === undefined ? (
					<Note>{t("loading")}</Note>
				) : null
			) : (
				<>
					<Note>{t(value.jobs.length === 0 ? "jobsNone" : "jobsHint")}</Note>
					<ul className={styles.list} data-jobs={run.id}>
						{value.jobs.map(row)}
					</ul>
					{value.cut ? <Note>{t("cut")}</Note> : null}
				</>
			)}
		</section>
	);
}

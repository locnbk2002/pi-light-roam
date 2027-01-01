// The end of a job's log, in place of what led to it.

import { Button, Heading } from "@earendil-works/elanor-react";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ErrorLine, OpenInNewIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import { messages } from "./messages.ts";
import { type Ask, type Calls, Note, Out } from "./parts.tsx";
import styles from "./pull-requests.module.css";
import { Said, visible } from "./said.tsx";
import { usePolling } from "./use-polling.ts";

/** How often a log is read while its job runs, and after, in ms. */
const LIVE_MS = 10_000;
const DONE_MS = 15 * 60_000;

/** A job, by where it is. `live`: it still ran when it was opened. */
export type JobAt = {
	readonly host: string;
	readonly repo: string;
	readonly id: string;
	readonly name: string;
	readonly url: string;
	readonly live: boolean;
};

export function LogView({
	calls,
	machine,
	job,
	ask,
	onBack,
}: {
	readonly calls: Calls;
	readonly machine: MachineId;
	readonly job: JobAt;
	/** Gets the log's text. */
	readonly ask: Ask;
	readonly onBack: () => void;
}) {
	const { t } = useMessages(messages);
	const { host, repo, id, live } = job;
	const [asked, setAsked] = useState<"sending" | "sent">();
	const { value, error, refresh } = usePolling(id, "", live ? LIVE_MS : DONE_MS, (ctx) =>
		calls.log({ machine, host, repo, job: id }, ctx),
	);
	const box = useRef<HTMLPreElement>(null);
	/** Whether the person is at its end, where the news comes. */
	const atEnd = useRef(true);
	const text = value?.text;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new text is what moves the end.
	useLayoutEffect(() => {
		if (atEnd.current && box.current !== null) box.current.scrollTop = box.current.scrollHeight;
	}, [text]);
	return (
		<section className={styles.section} data-job-log={id}>
			<div className={styles.buttons}>
				<Button density="compact" hierarchy="tertiary" onClick={onBack}>
					{t("back")}
				</Button>
				<Button density="compact" hierarchy="tertiary" onClick={() => void refresh()}>
					{t("refresh")}
				</Button>
				{ask === undefined || text === undefined || text === "" ? null : (
					<Button
						density="compact"
						disabled={asked !== undefined}
						hierarchy="secondary"
						onClick={async () => {
							setAsked("sending");
							setAsked((await ask(text)) ? "sent" : undefined);
						}}
					>
						{t(asked === "sent" ? "asked" : "ask")}
					</Button>
				)}
			</div>
			<Heading level={2} size={4}>
				<Out url={job.url}>
					<Said>{job.name}</Said> <OpenInNewIcon />
				</Out>
			</Heading>
			<ErrorLine text={error} />
			{value === undefined ? (
				error === undefined ? (
					<Note>{t("loading")}</Note>
				) : null
			) : (
				<>
					{value.cut ? <Note>{t("logCut")}</Note> : null}
					{text === "" ? (
						<Note>{t("logEmpty")}</Note>
					) : (
						<pre
							className={styles.log}
							onScroll={({ currentTarget: at }) => {
								atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 24;
							}}
							ref={box}
							// biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls with the keys.
							tabIndex={0}
						>
							{visible(value.text)}
						</pre>
					)}
				</>
			)}
		</section>
	);
}

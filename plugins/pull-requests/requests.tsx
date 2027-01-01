// The pull requests of a repository, whatever branch is checked out; one of them opens in their place.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Ref, Which } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Calls, Facts, Note } from "./parts.tsx";
import type { HostPlace } from "./place.tsx";
import styles from "./pull-requests.module.css";
import { RequestView } from "./request.tsx";
import { Said } from "./said.tsx";
import { usePolling } from "./use-polling.ts";

/** How often a list is read, in ms. */
const LIST_MS = 60_000;

const LISTS = { open: "listOpen", review: "listReview", mine: "listMine", merged: "listMerged" } as const;

export function Requests({
	calls,
	machine,
	place,
	moment,
	session,
	conversation,
}: {
	readonly calls: Calls;
	readonly machine: MachineId;
	readonly place: HostPlace;
	readonly moment: string;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const [which, setWhich] = useState<Which>("open");
	const [shown, setShown] = useState<Ref>();
	if (shown !== undefined)
		return (
			<>
				<div className={styles.buttons}>
					<Button density="compact" hierarchy="tertiary" onClick={() => setShown(undefined)}>
						{t("back")}
					</Button>
				</div>
				<RequestView
					calls={calls}
					conversation={conversation}
					machine={machine}
					moment={moment}
					refOf={shown}
					session={session}
				/>
			</>
		);
	return (
		<>
			<select
				aria-label={t("listWhich")}
				className={styles.select}
				onChange={(event) => setWhich(event.target.value as Which)}
				value={which}
			>
				{(Object.keys(LISTS) as Which[]).map((each) => (
					<option key={each} value={each}>
						{t(LISTS[each])}
					</option>
				))}
			</select>
			<List calls={calls} machine={machine} moment={moment} onOpen={setShown} place={place} which={which} />
		</>
	);
}

function List({
	calls,
	machine,
	place: { host, repo },
	which,
	moment,
	onOpen,
}: {
	readonly calls: Calls;
	readonly machine: MachineId;
	readonly place: HostPlace;
	readonly which: Which;
	readonly moment: string;
	readonly onOpen: (ref: Ref) => void;
}) {
	const { t } = useMessages(messages);
	const { value, error } = usePolling(which, moment, LIST_MS, (ctx) => calls.list({ machine, host, repo, which }, ctx));
	return (
		<>
			<ErrorLine text={error} />
			{value === undefined ? (
				error === undefined ? (
					<Note>{t("loading")}</Note>
				) : null
			) : (
				<>
					<Note>{t("asAccount", value.login)}</Note>
					{value.requests.length === 0 ? <Note>{t("listNone")}</Note> : null}
					<ul className={styles.list} data-request-list={which}>
						{value.requests.map((each) => (
							<li className={styles.row} key={each.ref.number}>
								<button className={styles.open} onClick={() => onOpen(each.ref)} type="button">
									<Said>{each.title}</Said>
								</button>
								<Facts summary={each} />
							</li>
						))}
					</ul>
					{value.cut ? <Note>{t("moreOnHost")}</Note> : null}
				</>
			)}
		</>
	);
}

// Which repository on a host the lists are about: the one of the branch's remote, or another remote the person picks.

import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import type { Places } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Calls, Note } from "./parts.tsx";
import styles from "./pull-requests.module.css";
import { visible } from "./said.tsx";
import { usePolling } from "./use-polling.ts";

/** How often the remotes are read, in ms. */
const PLACES_MS = 60_000;

export type HostPlace = Extract<Places, { readonly kind: "ready" }>["places"][number];

export function OnHost({
	calls,
	at,
	moment,
	children,
}: {
	readonly calls: Calls;
	readonly at: Location;
	readonly moment: string;
	/** Draws what is about the repository; `branch` is the one checked out, empty without. */
	readonly children: (place: HostPlace, branch: string) => ReactNode;
}) {
	const { t } = useMessages(messages);
	const { value, error } = usePolling("", moment, PLACES_MS, (ctx) => calls.places({ at }, ctx));
	const [picked, setPicked] = useState("");
	if (value === undefined) return error === undefined ? <Note>{t("loading")}</Note> : <ErrorLine text={error} />;
	if (value.kind === "noRepository") return <Note>{t("noRepository")}</Note>;
	if (value.kind === "noHost") return <Note>{t("noHost", visible(value.hosts.join(", ")))}</Note>;
	const keyOf = ({ host, repo }: HostPlace) => `${host}/${repo}`;
	const place = value.places.find((each) => keyOf(each) === picked) ?? value.places[0]!;
	return (
		<>
			{value.places.length > 1 ? (
				<select
					aria-label={t("remote")}
					className={styles.select}
					onChange={(event) => setPicked(event.target.value)}
					value={keyOf(place)}
				>
					{value.places.map((each) => (
						<option key={keyOf(each)} value={keyOf(each)}>
							{keyOf(each)}
						</option>
					))}
				</select>
			) : null}
			<ErrorLine text={error} />
			<div className={styles.tab} key={keyOf(place)}>
				{children(place, value.branch)}
			</div>
		</>
	);
}

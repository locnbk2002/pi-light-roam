// The inbox: the open pull requests of every account on This device, and those that wait for its review. For the owner.

import { Container, Heading, IconButton } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	homePath,
	NotAvailable,
	RefreshIcon,
	useHeld,
	useMe,
	useMessages,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { Inbox, InboxApp, type Summary, type Waiting } from "./contract.ts";
import { messages } from "./messages.ts";
import { nameOf } from "./news.ts";
import { Note, Out, stateOf } from "./parts.tsx";
import styles from "./pull-requests.module.css";
import { Said, visible } from "./said.tsx";
import { usePolling } from "./use-polling.ts";

/** How often the hosts are asked, in ms. */
const INBOX_MS = 120_000;

const NOTHING_READ = [] as const;
const NO_PARAMS = {};

export function InboxView() {
	const { t } = useMessages(messages);
	const hold = useHeld(Inbox, NO_PARAMS, NOTHING_READ);
	switch (hold.kind) {
		case "loading":
			return <Note>{t("loading")}</Note>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return <List list={hold.held.plain.list} />;
	}
}

type Calls = ReturnType<typeof useHeld<typeof Inbox, typeof NOTHING_READ>>;
type Listing = Extract<Calls, { readonly kind: "ready" }>["held"]["plain"]["list"];

function List({ list }: { readonly list: Listing }) {
	const { t } = useMessages(messages);
	const { value, error, refresh } = usePolling("", "", INBOX_MS, (ctx) => list({}, ctx));
	return (
		<Container>
			<div className={styles.inbox} data-pull-request-inbox="">
				<div className={styles.tools}>
					<Heading level={1} size={3}>
						{t("inbox")}
					</Heading>
					<IconButton aria-label={t("refresh")} density="default" onClick={() => void refresh()} title={t("refresh")}>
						<RefreshIcon />
					</IconButton>
				</div>
				<ErrorLine text={error} />
				{value === undefined ? (
					error === undefined ? (
						<Note>{t("loading")}</Note>
					) : null
				) : value.accounts.length === 0 ? (
					<Note>{t("noAccounts")}</Note>
				) : (
					value.accounts.map((each) => <OfAccount key={`${each.account.host} ${each.account.login}`} waiting={each} />)
				)}
			</div>
		</Container>
	);
}

function OfAccount({ waiting }: { readonly waiting: Waiting }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const { account, mine, review, cut, why } = waiting;
	return (
		<section className={styles.section} data-inbox-account={`${account.login}@${account.host}`}>
			<Heading level={2} size={4}>
				{`${account.host} · ${account.login}`}
			</Heading>
			{why === undefined ? (
				<>
					<Rows rows={review} title={t("review")} />
					<Rows rows={mine} title={t("mine")} />
					{cut ? <Note>{t("moreOnHost")}</Note> : null}
				</>
			) : (
				<ErrorLine text={visible(text(why))} />
			)}
		</section>
	);
}

function Rows({ rows, title }: { readonly rows: readonly Summary[]; readonly title: string }) {
	const { t } = useMessages(messages);
	return (
		<>
			<Heading level={3} size={5}>
				{title}
			</Heading>
			{rows.length === 0 ? <Note>{t("nothingWaits")}</Note> : null}
			<ul className={styles.list}>
				{rows.map((each) => (
					<li className={styles.row} key={each.url}>
						<Out url={each.url}>
							<Said>{each.title}</Said>
						</Out>
						<div className={styles.facts}>
							<span>{nameOf(each)}</span>
							<span>{t(stateOf(each))}</span>
							<Said>{t("by", each.author)}</Said>
						</div>
					</li>
				))}
			</ul>
		</>
	);
}

/** Two lines that become one, on the brand's pixel grid. */
const MERGE: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 0, "coral"],
		[0, 4, "blue"],
		[1, 0, "coral"],
		[1, 3, "blue"],
		[2, 0, "coral"],
		[2, 1, "yellow"],
		[2, 2, "blue"],
		[3, 0, "coral"],
		[4, 0, "cyan"],
	],
};

/** Home's tile of the inbox, for an owner. It draws nothing itself. */
export function InboxTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const title = t("inbox");
	useLayoutEffect(() => {
		onTile(owner ? { title, glyph: MERGE, path: homePath([], InboxApp) } : null);
	}, [onTile, owner, title]);
	return null;
}

// The plugin on the page: the pane and the chip in a session, a watch's message in the transcript, the inbox and its tile.

import { checkValue, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { appView, CallSplitIcon, type RouteShape, useMessages } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { composerPart, entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { PullRequestChip } from "./chip.tsx";
import { InboxApp, type News, WatchNews } from "./contract.ts";
import { InboxTile, InboxView } from "./inbox.tsx";
import { messages } from "./messages.ts";
import { PullRequestPane } from "./pane.tsx";
import { PullRequestPaneToken } from "./pane-token.ts";
import { Out } from "./parts.tsx";
import { pullRequestsPlugin } from "./plugin.ts";
import styles from "./pull-requests.module.css";
import { Said } from "./said.tsx";

const route: RouteShape<ConversationKey | undefined> = {
	parse: ([conversation, ...inner]) => {
		if (conversation === undefined) return { value: undefined, inner };
		// Anything may stand in an address.
		if (checkValue(ConversationKey, conversation) !== undefined) return undefined;
		return { value: conversation as ConversationKey, inner };
	},
	format: (conversation) => (conversation === undefined ? [] : [conversation]),
};

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: PullRequestPaneToken,
			title: messages.message("title"),
			icon: CallSplitIcon,
			component: PullRequestPane,
			route,
			// A comment half written stays while another view shows; it asks nothing meanwhile.
			keepMounted: true,
		}),
	]);
	composerPart(self, { slot: "footer", part: pullRequestsPlugin.id("chip"), component: PullRequestChip });
	entryRenderer(self, WatchNews, ({ entry }) => <NewsView {...entry.data} />);
	appView(self, { id: InboxApp, title: messages.message("inbox"), icon: CallSplitIcon, component: InboxView });
	homePart(self, { slot: "tile", part: pullRequestsPlugin.id("tile"), component: InboxTile });
	self.contribute(Translations, messages.translations);
});

function NewsView({ title, url, news }: { readonly title: string; readonly url: string; readonly news: readonly News[] }) {
	const { t } = useMessages(messages);
	return (
		<div data-pull-request-news="">
			<Out url={url}>{t("news", title)}</Out>
			<ul className={styles.list}>
				{news.map((each) => (
					<li key={`${each.kind} ${each.text} ${each.url}`}>
						<Out url={each.url}>
							<Said>{t(each.kind === "check" ? "newsCheck" : "newsComment", each.text)}</Said>
						</Out>
					</li>
				))}
			</ul>
		</div>
	);
}

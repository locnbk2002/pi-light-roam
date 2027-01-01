// The graph on the page: a side entry of a session, in the "+" menu beside Changes. The person moves, widens or zooms its
// pane as any other; on a phone it is a view of its own.

import { checkValue, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { HistoryIcon, plugin, type RouteShape } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { GraphPane } from "./pane.tsx";

/** The pane's token: its address names a conversation, or none for the view's own. */
const GraphPaneToken = plugin("locbt.git-graph").sidePart<ConversationKey | undefined>("graph");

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
			token: GraphPaneToken,
			title: messages.message("title"),
			icon: HistoryIcon,
			component: GraphPane,
			route,
			// The place in the history, the pick and the search stay while another view shows; it asks nothing meanwhile.
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

// The plugin on the page: the chip below the message field and the pane beside the chat.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { MonitoringIcon } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { UsageChip } from "./chip.tsx";
import { messages } from "./messages.ts";
import { UsagePaneToken } from "./pane-token.ts";
import { UsagePane } from "./pane.tsx";
import { usagePlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({ token: UsagePaneToken, title: messages.message("title"), icon: MonitoringIcon, component: UsagePane }),
	]);
	composerPart(self, { slot: "footer", part: usagePlugin.id("chip"), component: UsageChip });
	self.contribute(Translations, messages.translations);
});

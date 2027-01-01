// The pane's token: what the chip opens. Its address names a conversation, or none for the view's own.

import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin } from "@earendil-works/pi-roam/v1/web";

export const PullRequestPaneToken = plugin("locbt.pull-requests").sidePart<ConversationKey | undefined>("pane");

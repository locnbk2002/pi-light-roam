// The plugin on the page: the form of the questions, in the transcript's card and in the Inbox, and the tools' lines.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ChatBubbleIcon, requestForm } from "@earendil-works/pi-roam/v1/web";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { AskUser } from "./contract.ts";
import { QuestionsForm } from "./form.tsx";
import { messages } from "./messages.ts";
import { ANSWER, ASK } from "./plugin.ts";

export default defineFacet((_host, self) => {
	// Kept while Pi Roam checks the request again: what somebody is writing must not go.
	requestForm(self, AskUser, QuestionsForm, { title: messages.message("title"), icon: ChatBubbleIcon, keepDraft: true });
	for (const [tool, done, running] of [
		[ASK, "asked", "asking"],
		[ANSWER, "read", "reading"],
	] as const) {
		toolCard(self, tool, {
			describe: () => ({ kind: "tool", verb: messages.message(done) }),
			running: () => ({ kind: "tool", verb: messages.message(running) }),
			input: () => null,
			detail: () => null,
			callDetail: () => null,
		});
	}
	self.contribute(Translations, messages.translations);
});

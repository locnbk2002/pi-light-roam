// What the plugin adds to the page. How a transcript shows what the CLI kept beside prompts and answers: a closed line
// that opens to its text. What the CLI hides (a hook's context for the model) stays hidden here too; the model reads both.
// And the rail's folders show their newest sessions first, as an import fills them.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { Edit, Note } from "./contract.ts";
import { messages } from "./messages.ts";
import { RecentSessions } from "./recent-sessions.tsx";

export default defineFacet((_host, self) => {
	entryRenderer(self, Note, ({ entry: { data } }) =>
		data.hidden || data.text.trim() === "" ? null : (
			<details style={{ opacity: 0.75, fontSize: "0.9em" }}>
				<summary style={{ cursor: "pointer" }}>{`pi CLI: ${data.type}`}</summary>
				<pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "24em", overflowY: "auto" }}>
					{data.text}
				</pre>
			</details>
		),
	);
	entryRenderer(self, Edit, () => null);
	// In the header, where a part that draws nothing takes no room.
	self.contribute(CodingRailSections, [
		{ slot: "header", part: "locbt.cli-sync.recent-sessions", order: 99, component: RecentSessions },
	]);
	self.contribute(Translations, messages.translations);
});

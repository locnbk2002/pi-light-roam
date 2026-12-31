// How a transcript shows what the CLI kept beside prompts and answers: a closed line that opens to its text. What the
// CLI hides (a hook's context for the model) stays hidden here too; the model reads both.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { Edit, Note } from "./contract.ts";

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
});

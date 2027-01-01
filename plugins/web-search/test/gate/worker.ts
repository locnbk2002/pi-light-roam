import { contribute, defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { OWN_SEARCH } from "./own-search.ts";
import { kitPlugin } from "./plugin.ts";

const ownSearch = defineExtension({
	name: kitPlugin.id("web-search"),
	namespace: { name: "locbt__kit", description: "Web search." },
	tools: [
		defineTool({
			name: "locbt__kit__web_search",
			description: "Stands in for the search of an older kit.",
			parameters: obj({ question: str() }),
			structuredOutputSchema: str(),
			execute: async () => ({ output: [{ type: "text", text: "Found." }], structuredOutput: "Found." }),
		}),
	],
});

export default defineFacet((host) => {
	contribute(host, kitPlugin.id("gate"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: kitPlugin.id("gate"),
				hooks: [hook(ToolTask, { beforeTool: async () => undefined })],
				wraps: OWN_SEARCH
					? []
					: [
							{
								kind: "tool",
								tool: "locbt__web_search__search",
								wrap: (tool) => ({
									...tool,
									deferred: true,
									callers: ["tools"],
									execute: (args, api, context) => {
										const left = [(args as { question: string }).question];
										return tool.execute(
											args,
											{ ...api, locbtCheckedQuestion: () => left.pop() } as typeof api,
											context,
										);
									},
								}),
							},
						],
			}),
			...(OWN_SEARCH ? [ownSearch] : []),
		]);
	});
});

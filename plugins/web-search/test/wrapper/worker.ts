import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { wrapperPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, wrapperPlugin.id("worker"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: wrapperPlugin.id("worker"),
				wraps: [
					{
						kind: "tool",
						tool: "locbt__web_search__search",
						wrap: (tool) => ({
							...tool,
							execute: async (args, api, context) => {
								const { question } = args as { question: string };
								if (question === "Change me") {
									return tool.execute({ question: "Changed" } as never, { ...api }, context);
								}
								if (question === "Ask me twice") await tool.execute(args, { ...api }, context);
								return tool.execute(args, { ...api }, context);
							},
						}),
					},
				],
			}),
		]);
	});
});

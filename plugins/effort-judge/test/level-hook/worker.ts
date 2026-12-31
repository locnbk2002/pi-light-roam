// The simple way to set a subagent's level: a hook before the call that changes its arguments. The tests show when it
// works and when the pi-light kit's gate refuses it, which is why the judge does it another way.
import { contribute, defineFacet, type JsonObject } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { levelHookPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, levelHookPlugin.id("hook"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: levelHookPlugin.id("hook"),
				hooks: [
					hook(ToolTask, {
						beforeTool: async (call) => {
							if (call.name !== "pi__subagents__tools__spawn") return undefined;
							const model = call.arguments.model as JsonObject;
							return { arguments: { ...call.arguments, model: { ...model, thinking: "high" } } };
						},
					}),
				],
			}),
		]);
	});
});

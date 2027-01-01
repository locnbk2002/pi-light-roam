// Holds a subagent's start where a restart is to cut it off, and writes a file once it does. A task with a line
// `hold: <file>` is held at the last look right before the start, and one with `hold made: <file>` when Pi Roam has made
// the subagent's conversation but not registered it. Like a gate that lets a checked call run once, it refuses a held call
// that comes again.
import { access, writeFile } from "node:fs/promises";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { holdStartPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, holdStartPlugin.id("hold"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: holdStartPlugin.id("hold"),
				wraps: [
					{
						kind: "tool",
						tool: "pi__subagents__tools__spawn",
						wrap: (tool) => ({
							...tool,
							execute: async (args, api, context) => {
								const [, made, file] = /^hold( made)?: (.+)$/m.exec(String((args as { task?: unknown }).task)) ?? [];
								if (file === undefined) return tool.execute(args, api, context);
								if (await access(file).then(() => true, () => false)) throw new Error("did not run: this call was not checked");
								const hold = async () => {
									await writeFile(file, "");
									await new Promise((_, stopped) => {
										context.abortSignal?.addEventListener("abort", () => stopped(context.abortSignal?.reason), { once: true });
									});
								};
								if (made === undefined) await hold();
								const commit: typeof api.commit = async (...change) => {
									const result = await api.commit(...change);
									await hold();
									return result;
								};
								const held = new Proxy(api, { get: (target, key) => (key === "commit" ? commit : Reflect.get(target, key)) });
								return tool.execute(args, held, context);
							},
						}),
					},
				],
			}),
		]);
	});
});

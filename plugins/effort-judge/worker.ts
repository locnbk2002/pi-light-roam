// The judge in a session's worker: a wrap around the tool that starts a subagent, and the agents' text about it. Both are
// there while the plugin is on; without it, agents choose the level themselves.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { judgeAccess } from "./access.ts";
import { effortJudgePlugin } from "./plugin.ts";
import { judgeExtension } from "./spawn.ts";

export default defineFacet((host) => {
	const name = effortJudgePlugin.id("judge");
	contribute(host, name, (self) => {
		self.contribute(HarnessPlugins, [judgeExtension({ name, access: judgeAccess(self) })]);
	});
});

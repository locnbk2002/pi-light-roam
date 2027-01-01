// The web search in a session's worker. Its tool is always registered, and agents can use it only while the gate of
// pi-light-kit locks and opens it (`gate.ts`). Pi Roam applies that together with the gate itself, so an update of the kit
// leaves no moment with two searches or none.
//
// Code mode lists a namespace also without a tool that agents can use. So the extension names it only beside such a gate,
// which follows the gate a moment later.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { isLocked } from "./gate.ts";
import { NAMESPACE, webSearchPlugin } from "./plugin.ts";
import { searchAccess } from "./provider.ts";
import { webSearchExtension } from "./tool.ts";

export default defineFacet((host) => {
	contribute(host, webSearchPlugin.id("worker"), (self) => {
		const plugins = self.registry(HarnessPlugins);
		const closed = webSearchExtension({ name: webSearchPlugin.id("worker"), access: searchAccess(self) });
		const open = {
			...closed,
			namespace: {
				name: NAMESPACE,
				description: "Web search: answers one question from the web, with its sources.",
			},
		};
		// Not derived from the registry it goes to, which would be a ring: set again whenever that one changes.
		const given = self.writable([closed]);
		const look = () => given.set([isLocked([...plugins.value.values()].map(({ value }) => value)) ? open : closed]);
		look();
		self.on(plugins, look);
		self.contribute(HarnessPlugins, given);
	});
});

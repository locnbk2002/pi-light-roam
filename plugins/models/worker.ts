// The model list in a session's worker: one prompt section. It reads the nearest list the agents hold and the models on
// offer to them at each request, so a changed list, provider or session model shows from the next request; the text is
// the same while they are.

import { contribute, defineFacet, type Reference } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { hold } from "@earendil-works/pi-roam/v1/worker";
import { SessionSettings, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelListKind } from "./contract.ts";
import { modelsPlugin } from "./plugin.ts";
import { modelListSection } from "./section.ts";

export default defineFacet((host) => {
	contribute(host, modelsPlugin.id("worker"), (object) => {
		const settings = object.registry(SessionSettings);
		/** The models on offer to the session's own agents, held while the session's objects live. */
		let offers: Reference<typeof SessionModels> | undefined;
		thingHarness(object, ModelListKind, (things, { here }) => ({
			// Only held here: the agent's work never waits for the models, each request asks for them within its deadline.
			effect: async (_harness, context) => {
				offers = hold(SessionModels, { workspace: here.info.value.workspace, agents: "own" }, context);
			},
			prompt: [
				modelListSection(
					things,
					() => offers,
					(conversation) => {
						const session = settings.value;
						// Only a subagent has a name.
						return (
							session?.known === true &&
							session.conversations.get(conversationKey(conversation))?.name !== undefined
						);
					},
				),
			],
		}));
	});
});

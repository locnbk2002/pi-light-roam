// The model list in a session's worker: one prompt section, for the agents that can start subagents. It reads the
// nearest list the agents hold and the models on offer to them at each request, so a changed list, provider or session
// model shows from the next request; the text is the same while they are (`prompt.ts`).

import {
	type Context,
	contribute,
	defineFacet,
	type Reference,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ProviderRows, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { hold } from "@earendil-works/pi-roam/v1/worker";
import { type HeldThing, SessionSettings, shownText, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelListKind, type ModelListValue, NO_LIST } from "./contract.ts";
import { modelsPlugin } from "./plugin.ts";
import { modelListText, SECTION } from "./prompt.ts";

export default defineFacet((host) => {
	contribute(host, modelsPlugin.id("worker"), (object) => {
		const settings = object.registry(SessionSettings);
		/** The models on offer to the session's own agents, held while the session's objects live. */
		let offers: Reference<typeof SessionModels> | undefined;
		thingHarness(object, ModelListKind, (things, { here }) => ({
			// Work waits for this, at most as long as the harness allows any part.
			effect: async (_harness, context) => {
				const held = hold(SessionModels, { workspace: here.info.value.workspace, agents: "own" }, context);
				offers = held;
				await until(held.complete, (complete) => complete, context);
			},
			prompt: [
				{
					key: SECTION,
					render: async ({ agent, conversationId, shown }, context) => {
						const session = settings.value;
						// Only a subagent has a name, and it can't start another.
						if (session?.known === true && session.conversations.get(conversationKey(conversationId))?.name !== undefined)
							return undefined;
						const list = listInEffect(things);
						const rows = await rowsOf(offers, context);
						// Not known at the moment (a reload, a link coming back): what the agent read last stands.
						if (list === undefined || rows === undefined) return shownText(shown, SECTION);
						const running =
							agent.model === undefined
								? undefined
								: { provider: agent.model.provider, model: agent.model.modelId };
						return modelListText(list, rows, running);
					},
				},
			],
		}));
	});
});

/** The nearest list's value (none: the empty one); `undefined` while its reference isn't there. */
function listInEffect(things: readonly HeldThing<typeof ModelListKind>[]): ModelListValue | undefined {
	const nearest = things.at(-1);
	if (nearest === undefined) return NO_LIST;
	const state = nearest.ref.state.value.kind;
	if (state !== "live" && state !== "loading") return undefined;
	const read = withTicks(nearest.ref, "read");
	return read === undefined ? NO_LIST : { models: read.models.value, roles: read.roles.value };
}

/** The models `offers` lists; `undefined` while Pi Roam still loads them or can't tell. */
async function rowsOf(
	offers: Reference<typeof SessionModels> | undefined,
	context: Context,
): Promise<readonly ProviderRows[] | undefined> {
	if (offers?.state.value.kind !== "live" || !offers.complete.value) return undefined;
	try {
		return await offers.list?.({}, context);
	} catch (error) {
		// A stopped request stops here too; any other failure never fails the request.
		if (context.abortSignal?.aborted === true) throw error;
		return undefined;
	}
}

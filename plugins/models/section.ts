// The prompt section about the model list, rendered before every request of an agent that can start subagents.

import { withTicks } from "@earendil-works/pi-roam/v1";
import type { HeldThing, HarnessPart } from "@earendil-works/pi-roam/v1/worker/harness";
import { type ModelListKind, type ModelListValue, NO_LIST } from "./contract.ts";
import { confirmedRows, type Offers } from "./lookup.ts";
import { emptyListText, modelListText, SECTION, uncheckedListText } from "./prompt.ts";

/** A prompt section as a part gives it. */
type Section = NonNullable<HarnessPart["prompt"]>[number];
type Conversation = Parameters<Section["render"]>[0]["conversationId"];

/**
 * The section over the lists the agents hold (`things`, nearest last) and what is on offer to them (`offers`, read at
 * each request); none for a subagent's conversation, which can't start another.
 */
export function modelListSection(
	things: readonly HeldThing<typeof ModelListKind>[],
	offers: () => Offers | undefined,
	isSubagent: (conversation: Conversation) => boolean,
): Section {
	return {
		key: SECTION,
		render: async ({ agent, conversationId }, context) => {
			if (isSubagent(conversationId)) return undefined;
			const running = agent.model?.modelId;
			const list = listInEffect(things);
			if (list === undefined) return uncheckedListText(running);
			if (list.models.length === 0 && Object.keys(list.roles).length === 0) return emptyListText(running);
			const rows = await confirmedRows(offers(), context);
			return rows === undefined ? uncheckedListText(running) : modelListText(list, rows, running);
		},
	};
}

/** The nearest list's value (none: the empty one); `undefined` while its reference isn't there. */
function listInEffect(things: readonly HeldThing<typeof ModelListKind>[]): ModelListValue | undefined {
	const nearest = things.at(-1);
	if (nearest === undefined) return NO_LIST;
	const state = nearest.ref.state.value.kind;
	if (state !== "live" && state !== "loading") return undefined;
	const read = withTicks(nearest.ref, "read");
	return read === undefined ? NO_LIST : { models: read.models.value, roles: read.roles.value };
}

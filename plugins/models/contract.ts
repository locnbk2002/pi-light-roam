// The model list kind (`locbt.models.list`): an ordered list of models, the first preferred and the rest fallbacks, and
// models for roles. One per place, the nearest applies, so each person can keep a list of their own accounts in their
// own workspace. Read gives it to people and agents; Edit is a person's at Editor and an agent's only at Admin, as for
// Pi Roam's own session defaults. Data only: every facet imports it.

import {
	admin,
	arr,
	editor,
	type IdOf,
	map,
	method,
	obj,
	opt,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { modelsPlugin } from "./plugin.ts";

/** How many models a list takes. */
export const MAX_MODELS = 8;

/**
 * One model of the list. `provider` names a connected model provider: its id (what the Settings page saves), its name
 * as people see it, or the provider's own name or type, which any account of it matches. `account` is the provider's
 * name when the Settings page saved its id: shown once that provider is gone, and matched when an account is connected
 * again under the same name. Without `thinking`, the level is `DEFAULT_THINKING`.
 */
export const ModelEntry = obj({
	provider: str({ min: 1, max: 200 }),
	account: opt(str({ min: 1, max: 200 })),
	model: str({ min: 1, max: 200 }),
	thinking: opt(ThinkingLevel),
});

/** One model of the list (see `ModelEntry`). */
export type ModelEntry = Static<typeof ModelEntry>;

/** The models in order: the first is preferred. */
export const ModelEntries = arr(ModelEntry, { max: MAX_MODELS });

/** One model per role, by the role's name (`list.ts` says which names it takes). */
export const RoleModels = map(ModelEntry);

/** One model per role (see `RoleModels`). */
export type RoleModels = Static<typeof RoleModels>;

/** A model list whole, as a make hands it over and the store keeps it. */
export const ModelListValue = obj({ models: ModelEntries, roles: RoleModels });

/** A model list whole (see `ModelListValue`). */
export type ModelListValue = Static<typeof ModelListValue>;

/** The first value: nothing chosen, so no model is made up. */
export const NO_LIST: ModelListValue = { models: [], roles: {} };

/**
 * A model list. The setters take the value the caller changed (`from`) beside the new one, and are refused when someone
 * else changed it meanwhile, so nobody's change is lost silently.
 */
export const ModelListKind = modelsPlugin.thing("list", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: { models: ModelEntries, roles: RoleModels },
	methods: {
		setModels: method(obj({ from: ModelEntries, to: ModelEntries })),
		setRoles: method(obj({ from: RoleModels, to: RoleModels })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["models", "roles"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setModels", "setRoles"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: ModelListValue,
	seed: { name: "Model list", input: NO_LIST },
});

/** A model list's id. */
export type ModelListId = IdOf<typeof ModelListKind>;

/** A model list's id as a schema. */
export const ModelListId = str<ModelListId>();

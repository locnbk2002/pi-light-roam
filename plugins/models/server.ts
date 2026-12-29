// The model lists on the server: each list's value is one document keyed by its thing. The things layer decides who may
// read or change a list; here a value is checked (`list.ts`), and a change over a value someone else changed meanwhile
// is refused. Pi's own list also takes its fields from `pi.json` (`kinds["locbt.models.list"].value`).

import { isDeepStrictEqual } from "node:util";
import {
	type Ctx,
	defineFacet,
	type FacetHost,
	keyed,
	type MessageData,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	PluginError,
} from "@earendil-works/pi-roam/v1";
import { type Applied, type Converted, type FieldInput, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type ModelEntry,
	ModelEntries,
	ModelListId,
	ModelListKind,
	ModelListValue,
	NO_LIST,
	RoleModels,
} from "./contract.ts";
import { type ListProblem, modelsProblem, rolesProblem } from "./list.ts";
import { messages } from "./messages.ts";
import { modelsPlugin } from "./plugin.ts";

/** Each list's value, by thing. */
const Lists = modelsPlugin.document("lists", {
	schema: ModelListValue,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => NO_LIST,
	// A small value: each write stores it whole, so a load replays nothing.
	checkpointWhen: () => true,
});

/** The lists' values and their writes. Server code of this plugin only: it checks no caller. */
const ListStore = modelsPlugin.local("list-store", {
	version: 1,
	params: {},
	members: {
		lists: keyed(ModelListValue),
		/** Writes the fields given; with `from`, only while the list still holds those values. */
		set: method(
			obj({
				list: ModelListId,
				models: opt(ModelEntries),
				roles: opt(RoleModels),
				from: opt(obj({ models: opt(ModelEntries), roles: opt(RoleModels) })),
			}),
		),
		/** Removes a list's value. Safe to repeat. */
		clear: method(obj({ list: ModelListId })),
	},
});

/** That `apply` wrote a field. */
const WRITTEN: Applied = { kind: "written" };

export default defineFacet((host) => {
	serveStore(host);
	thingServer(host, ModelListKind, {
		implement: ({ thing: list, self }) => {
			const store = self.get(ListStore, {});
			const value = store.lists.at(list);
			return {
				models: () => self.derive([value], ([{ models }]) => models),
				roles: () => self.derive([value], ([{ roles }]) => roles),
				setModels: ({ from, to }, ctx) => store.set({ list, models: to, from: { models: from } }, ctx),
				setRoles: ({ from, to }, ctx) => store.set({ list, roles: to, from: { roles: from } }, ctx),
			};
		},
		making: async ({ thing: list, input }, ctx) => {
			await (await ctx.get(ListStore, {})).set({ list, ...input }, ctx);
		},
		deleted: async (list, ctx) => {
			await (await ctx.get(ListStore, {})).clear({ list }, ctx);
		},
		policy: {
			value: {
				fields: { models: ModelEntries, roles: RoleModels },
				convert: async (_list, { models, roles }) => ({
					...(models === undefined ? {} : { models: fromFile<ModelEntry[]>(models, modelsProblem) }),
					...(roles === undefined ? {} : { roles: fromFile<RoleModels>(roles, rolesProblem) }),
				}),
				read: storedList,
				apply: async (list, fields, ctx) => {
					await (await ctx.get(ListStore, {})).set({ list, ...fields }, ctx);
					return {
						...(fields.models === undefined ? {} : { models: WRITTEN }),
						...(fields.roles === undefined ? {} : { roles: WRITTEN }),
					};
				},
				messages,
			},
		},
	});
});

/** Serves the lists' store on `host`. */
function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ListStore, (_params, self) => {
		const lists = self.document(Lists);
		return {
			lists,
			set: ({ list, models, roles, from }, ctx) => {
				const problem =
					(models === undefined ? undefined : modelsProblem(models)) ??
					(roles === undefined ? undefined : rolesProblem(roles));
				if (problem !== undefined) throw refusal("invalid", problemMessage(problem));
				return self.tx(async (tx) => {
					const draft = await tx.draft(lists, list);
					const changed =
						(from?.models !== undefined && !isDeepStrictEqual(plain(draft.models), from.models)) ||
						(from?.roles !== undefined && !isDeepStrictEqual(plain(draft.roles), from.roles));
					if (changed) throw refusal("changed", messages.message("changed"));
					if (models !== undefined) draft.models = models;
					if (roles !== undefined) draft.roles = roles;
					return null;
				}, ctx);
			},
			clear: async ({ list }, ctx) => {
				await lists.retire(list, ctx);
				return null;
			},
		};
	});
}

/** List `list`'s value as stored now. */
async function storedList(list: ModelListId, ctx: Ctx<PiRoamPrincipal>): Promise<ModelListValue> {
	return (await (await ctx.get(ListStore, {})).lists.get(list, ctx)) ?? NO_LIST;
}

/** A field as `pi.json` gives it, left out with its reason when its form or `problemOf` refuses it. */
function fromFile<T>(input: FieldInput, problemOf: (value: T) => ListProblem | undefined): Converted<T> {
	if (input.kind === "invalid") return { kind: "leftOut", why: input.why };
	// Checked against the field's schema when the file was read.
	const value = input.value as T;
	const problem = problemOf(value);
	return problem === undefined ? { kind: "converted", value } : { kind: "leftOut", why: problemMessage(problem) };
}

/** `problem` in words. */
function problemMessage(problem: ListProblem): MessageData {
	switch (problem.kind) {
		case "duplicate":
			return messages.message("duplicate", problem.model);
		case "full":
			return messages.message("full", problem.max);
		case "roles-full":
			return messages.message("rolesFull", problem.max);
		case "role":
			return messages.message("badRole", problem.role);
	}
}

/** A refusal that the page shows in words. */
function refusal(short: "invalid" | "changed", message: MessageData): PluginError {
	return new PluginError(modelsPlugin.id(short), `models: ${message.key}`, { message });
}

/** A draft's part as plain data, to compare it. */
function plain<T>(draft: T): T {
	return JSON.parse(JSON.stringify(draft)) as T;
}

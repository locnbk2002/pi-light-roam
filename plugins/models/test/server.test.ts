// The model list on the server: who may read and change it, what a write refuses, and a list gone with its thing.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type MessageData,
	type PluginError,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type ModelEntry, ModelListKind, NO_LIST } from "../contract.ts";
import { modelsPlugin } from "../plugin.ts";
import modelsServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ONE: ModelEntry = { provider: "p-1", account: "My account", model: "model-1", thinking: "high" };
const TWO: ModelEntry = { provider: "p-2", model: "model-2" };

/** The session whose place the lists live in: Pi has its own list from the start. */
const session = ids.session("s1");
const agents = { kind: "worker", session } as const;

let k: KindServer<typeof ModelListKind>;
let place: WorkspaceId;
beforeEach(async () => {
	k = await kindServer({ name: modelsPlugin.name, root: ROOT, server: modelsServer }, ModelListKind, context);
	place = await k.workspace(session);
});
afterEach(() => k.close());

describe("who may do what", () => {
	const READS = ["models", "read", "roles"];
	const EDITS = ["edit", "models", "read", "roles", "setModels", "setRoles"];

	it("lets a person change the list from Editor on, and a Participant read it", async () => {
		const ann = await k.person("Ann", place);
		const list = await k.thingIn(place, "List", NO_LIST);
		for (const [role, ticks] of [["viewer", READS], ["participant", READS], ["editor", EDITS]] as const) {
			await k.role(place, list, { kind: "person", person: ann.person }, role);
			assert.deepEqual(await k.granted(ann, place, list), ticks, role);
		}
	});

	it("lets a session's agents read a list in their own session, and change it only as Admin", async () => {
		const list = await k.thingIn(place, "List", NO_LIST);
		assert.deepEqual(await k.granted(agents, place, list), READS, "Editor, as in every session of their own");
		await k.role(place, place, { kind: "agent", session }, "admin");
		assert.deepEqual(await k.granted(agents, place, list), EDITS);
	});

	it("offers a list at their place to a person at Editor, never to a session's own agents", async () => {
		const ann = await k.person("Ann", place);
		const offered = (principal: typeof ann | typeof agents) =>
			k.host.root(
				async (ctx) => {
					const here = await ctx.get(Workspace, { workspace: place });
					return here.makes!.value.includes(ModelListKind.name);
				},
				context,
				{ principal },
			);
		assert.equal(await offered(ann), true);
		assert.equal(await offered(agents), false);
	});
});

describe("a change", () => {
	it("is kept, and shown to everyone holding the list", async () => {
		const ann = await k.person("Ann", place);
		const list = await k.thingIn(place, "List", { models: [ONE], roles: {} });
		await k.holding(ann, place, list, async (ref, ctx) => {
			await until(ref.models!, (models) => models.length === 1, within("the make's models", ctx));
			await ref.setModels!({ from: [ONE], to: [TWO, ONE] }, ctx);
			await ref.setRoles!({ from: {}, to: { counsel: TWO } }, ctx);
			await until(ref.roles!, (roles) => roles.counsel !== undefined, within("the role", ctx));
			assert.deepEqual(ref.models!.value, [TWO, ONE]);
		});
		await k.reload();
		await k.holding(ann, place, list, async (ref) => assert.deepEqual(ref.models!.value, [TWO, ONE]));
	});

	it("is refused over someone else's, and for a value no list takes", async () => {
		const ann = await k.person("Ann", place);
		const list = await k.thingIn(place, "List", { models: [ONE], roles: {} });
		await k.holding(ann, place, list, async (ref, ctx) => {
			const refused = (change: Promise<unknown>, key: string) =>
				assert.rejects(change, (error: PluginError) => {
					assert.equal((error.details as { message: MessageData }).message.key, key);
					return true;
				});
			await refused(ref.setModels!({ from: [], to: [TWO] }, ctx), "changed");
			await refused(ref.setModels!({ from: [ONE], to: [ONE, ONE] }, ctx), "duplicate");
			await refused(ref.setRoles!({ from: {}, to: { "a role": ONE } }, ctx), "badRole");
			assert.deepEqual(ref.models!.value, [ONE]);
		});
	});
});

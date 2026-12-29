// The model list on the server: who may read and change it, what a write refuses, and a list gone with its thing.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Context,
	type MessageData,
	type PluginError,
	type Reference,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer, type PagePerson, within } from "@earendil-works/pi-roam/v1/testing";
import { MAX_ROLES, type ModelEntry, type ModelListId, ModelListKind, NO_LIST } from "../contract.ts";
import { modelsPlugin } from "../plugin.ts";
import modelsServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ONE: ModelEntry = { provider: "p-1", account: "My account", model: "model-1", thinking: "high" };
const TWO: ModelEntry = { provider: "p-2", model: "model-2" };

/** One role more than a list takes. */
const TOO_MANY = Object.fromEntries(Array.from({ length: MAX_ROLES + 1 }, (_, at) => [`role-${at}`, ONE]));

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

describe("what a place's own operations do to a list", () => {
	type Principal = PagePerson | typeof agents;
	/** The operations on `place`, as its Remove, Move and Disable here call them; one not given at all is refused too. */
	const at = (principal: Principal, change: (here: Reference<typeof Workspace>, ctx: Context) => unknown) =>
		k.host.root(async (ctx) => void (await change(await ctx.get(Workspace, { workspace: place }), ctx)), context, {
			principal,
		});
	const remove = (principal: Principal, list: ModelListId) =>
		at(principal, (here, ctx) => here.removeThing!({ thing: list }, ctx));
	const hide = (principal: Principal, list: ModelListId, shown: boolean) =>
		at(principal, (here, ctx) => here.hideThing!({ thing: list, shown }, ctx));
	const move = (principal: Principal, list: ModelListId, to: WorkspaceId) =>
		k.host.root(
			async (ctx) => {
				const there = await ctx.get(Workspace, { workspace: to });
				await there.moveThing!({ thing: list, from: place }, ctx);
			},
			context,
			{ principal },
		);
	/** The lists `principal` sees at `place`, nearest last, those disabled there left out. */
	const lists = (principal: Principal) =>
		k.host.root(
			async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: place, kind: ModelListKind.name, from: "" });
				const watch = await things.list.watch(ctx);
				const shown = watch.value.rows.filter((row) => !row.hidden).map((row) => row.thing);
				await watch.stop();
				return shown;
			},
			context,
			{ principal },
		);
	const agentsAre = (where: WorkspaceId, role: "editor" | "admin") =>
		k.role(where, where, { kind: "agent", session }, role);

	let list: ModelListId;
	let inherited: ModelListId;
	beforeEach(async () => {
		inherited = (await lists(agents)).at(-1)! as ModelListId;
		list = await k.thingIn(place, "Mine", { models: [ONE], roles: {} });
		assert.equal((await lists(agents)).at(-1), list);
	});

	it("keeps an Editor agent from removing, moving or disabling one", async () => {
		const other = await k.workspace(ids.session("s2"));
		await agentsAre(other, "editor");
		await assert.rejects(remove(agents, list), { code: "forbidden" });
		await assert.rejects(move(agents, list, other), /no Move/);
		await assert.rejects(hide(agents, inherited, false)); // not even offered to them
		assert.equal((await lists(agents)).at(-1), list);
	});

	it("lets an Admin agent do all three", async () => {
		const other = await k.workspace(ids.session("s2"));
		await agentsAre(place, "admin");
		await agentsAre(other, "admin");
		await move(agents, list, other);
		assert.equal((await lists(agents)).at(-1), inherited);
		await hide(agents, inherited, false);
		assert.deepEqual(await lists(agents), []);
		await hide(agents, inherited, true);
		await remove(agents, await k.thingIn(place, "Next", NO_LIST));
		assert.deepEqual(await lists(agents), [inherited]);
	});

	it("lets a person at Editor remove and disable one", async () => {
		const ann = await k.person("Ann", place);
		await remove(ann, list);
		assert.deepEqual(await lists(ann), [inherited]);
		await hide(ann, inherited, false);
		assert.deepEqual(await lists(agents), []);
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
			await refused(ref.setRoles!({ from: {}, to: TOO_MANY }, ctx), "rolesFull");
			assert.deepEqual(ref.models!.value, [ONE]);
		});
	});

	it("is refused at the make too, for more roles than a list takes", async () => {
		await assert.rejects(k.thingIn(place, "List", { models: [], roles: TOO_MANY }), /rolesFull/);
	});
});

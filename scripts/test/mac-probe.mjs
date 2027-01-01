// Starts Pi Roam's real server and real sessions on the installed device policy, and prints what an agent there gets.
// Pi Roam's test server also trusts the user's own files, so mac-install.test.mjs tests ownership with the real
// `pi-roam start` instead.
//
//   mac-probe.mjs look                    the gate probe, reading a skill, and changing the policy
//   mac-probe.mjs wait                    a call that waits for an answer, and the steps before an update, with a restart
//   mac-probe.mjs updated                 on the data `wait` left: a call before and after calls are allowed again
//   mac-probe.mjs make-list <source>...   changes Global's model list as the owner, and tells the plugins
//   mac-probe.mjs read-list <source>...   on the data `make-list` left: the plugins, then that list, after trying to switch its plugin off and on
//   mac-probe.mjs switches <source>...    has the gate answer with the optional plugins off, each one alone off, and all on
//
// The sources are those that the Pi's own pi.json lists, beside the device policy's.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { idOf, RequestInbox, sessionOf, ThingsList, BACKGROUND_CONTEXT as context, until, uuidv7, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, ServerCommands, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";

const HOME = process.env.HOME;
const LINK = `${HOME}/.config/pi/skills/kit`;
const KEPT = `${HOME}/.probe-data`;
const PROBE = ["bash", { command: "pi-light-kit-gate-probe" }];
const bounded = () => withAbortSignal(AbortSignal.timeout(60_000), context);

let server;
const open = async (more = {}) => {
	server = await testServer({ idleMs: 60_000, plugins: [TEST_MODEL_PROVIDER], admin: { folder: "/Library/Application Support/Pi" }, ...more }, context);
};
/** Opens Pi Roam on the data in `dataDir` with `sources`, and waits until it has fetched them and runs their plugins. */
const openWith = async (dataDir, sources) => {
	writeFileSync(join(dataDir, "pi.json"), JSON.stringify({ plugins: { sources } }));
	await open({ dataDir });
	for (const end = Date.now() + 60_000; ; await new Promise((done) => setTimeout(done, 100))) {
		const { sources: rows, lines } = await command("plugin-sources");
		if (rows.filter(({ listing, running, state }) => listing.layer === "file" && running !== null && state.kind === "ready").length === sources.length) return;
		if (Date.now() > end || rows.some(({ state }) => state.kind === "failed")) throw new Error(lines.join("\n"));
	}
};
/** Stops the server, for a later run on the same data. */
const keep = async () => {
	await server.stop(context);
	writeFileSync(KEPT, server.dataDir);
};

/** What the command `pi-roam` asks the server for by `name`. */
const command = async (name, args) => (await server.host.registry(ServerCommands, context)).value.get(name).run(context, args);
/** The plugins of this workflow, each with its switch. */
const ours = async () => (await command("plugin-list")).plugins.filter(({ name }) => name.startsWith("locbt."));
const tellPlugins = async () => {
	for (const { name, switch: current } of await ours()) console.log(`${name}: ${current?.kind}${current?.kind === "free" ? ` ${current.on ? "on" : "off"}` : ""}`);
};
const switchPlugins = async (plugins, on) => {
	const { ok, lines } = await command("plugin-switch", { plugins, on });
	if (!ok) console.log(`not switched ${on ? "on" : "off"}: ${lines.join(" ")}`);
};

/** Runs `work` as the owner. */
const asOwner = async (work) => (await server.client(await owner(server, context), context)).root(work, bounded());

/** Runs `work` as the owner with Global's model list. */
const withList = (work) =>
	asOwner(async (ctx) => {
		const { ModelListKind } = await import("./models/contract.ts");
		const workspace = await server.host.root(async (inner) => (await inner.get(Things, {})).pi({}, inner), context);
		const things = await ctx.get(ThingsList, { workspace, kind: ModelListKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
		return work(await ctx.get(ModelListKind.contract, { workspace, thing: idOf(ModelListKind, row) }), ctx);
	});

/** A new session whose agent makes `calls`; answers what it got back, or that the session does not start. */
async function agentWith(calls) {
	const person = await owner(server, context);
	const by = { kind: "person", person: person.person };
	const asServer = (work) => server.host.root(work, context);
	const project = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = { workspace: await things.pi({}, ctx), name: "Work", input: { folder: ids.folder(HOME) }, by };
		return (await makeWorkspace(things, Project, made, ctx)).workspace;
	});
	const script = [...calls.map(([tool, input]) => callAnswer(tool, input)), "Done."];
	const provider = await testModelProvider(server, { workspace: project, by: person, script, name: `Script ${uuidv7()}` }, context);
	const session = await asServer(async (ctx) => {
		const made = { workspace: project, name: "Session", input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } }, by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
	});
	let ended = false;
	const failed = (async () => {
		while (!ended && (await server.workers(context))[session]?.status !== "failed") await new Promise((done) => setTimeout(done, 100));
		return "the session does not start";
	})();
	const ran = asOwner(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row) });
		const conversation = await ctx.get(AgentConversation, { session, conversation: await until(agent.main, (key) => key !== null, ctx) });
		await withTicks(conversation, "send").submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const results = (view) => (view?.entries ?? []).filter(({ kind }) => kind === "pi.tool-result");
		const view = await until(withTicks(conversation, "read").view, (now) => results(now).length === calls.length, ctx);
		return results(view)
			.map(({ model: [{ content }] }, index) => `call ${index}: ${content.map(({ text }) => text).join("").slice(0, 400)}`)
			.join("\n");
	});
	ran.catch(() => {});
	try {
		return await Promise.race([ran, failed]);
	} finally {
		ended = true;
	}
}

/** Waits until a question is open. */
const asked = () =>
	asOwner(async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		await inbox.revision.watch(ctx);
		for (;;) {
			const seen = inbox.revision.value;
			if ((await inbox.actionablePage({ limit: 100 }, ctx)).rows.length > 0) return;
			await until(inbox.revision, (now) => now !== seen, ctx);
		}
	});

/** The installed kit's waiting-calls.mjs. The test server has no `server.sock`, so one here hands on each line. */
async function waiting(what) {
	const folder = mkdtempSync("/tmp/socket-");
	const socket = createServer((peer) => {
		let text = "";
		peer.setEncoding("utf8").on("data", async (part) => {
			text += part;
			if (!text.endsWith("\n")) return;
			const { name, args } = JSON.parse(text);
			const commands = await server.host.registry(ServerCommands, context);
			peer.end(`${JSON.stringify({ kind: "answer", value: await commands.value.get(name).run(context, args) })}\n`);
		});
	});
	await new Promise((done) => socket.listen(join(folder, "server.sock"), done));
	const tool = join(realpathSync(LINK), "../hosts/roam/approvals/waiting-calls.mjs");
	const code = await new Promise((done) => execFile(process.execPath, [tool, what, folder], (error) => done(error === null ? 0 : error.code)));
	socket.close();
	return code;
}

const modes = {
	async look() {
		await open();
		console.log(await agentWith([PROBE, ["read", { path: `${LINK}/cook/SKILL.md` }], ["bash", { command: "touch '/Library/Application Support/Pi/pi.json'" }]]));
	},
	async wait() {
		await open();
		agentWith([["bash", { command: "env A=1 touch waiting.txt" }]]).catch(() => {});
		await asked();
		console.log(`refuse: ${await waiting("refuse")}`);
		console.log(`list with a waiting call: ${await waiting("list")}`);
		console.log(`withdraw: ${await waiting("withdraw")}`);
		server = await server.restart(context);
		console.log(`list after the restart: ${await waiting("list")}`);
		await keep();
	},
	async updated() {
		await open({ dataDir: readFileSync(KEPT, "utf8") });
		console.log(`before: ${(await agentWith([["bash", { command: "true" }]])).replaceAll("\n", " ")}`);
		console.log(`resume: ${await waiting("resume")}`);
		console.log(`after: ${(await agentWith([PROBE])).replaceAll("\n", " ")}`);
	},
	async "make-list"(...sources) {
		await openWith(mkdtempSync("/tmp/data-"), sources);
		await withList(async (list, ctx) => {
			const edit = withTicks(list, "edit");
			const first = { provider: "p-1", account: "My account", model: "model-1", thinking: "high" };
			const second = { provider: "p-2", model: "model-2" };
			await edit.setModels({ from: [], to: [first, second] }, ctx);
			await edit.setRoles({ from: {}, to: { counsel: second } }, ctx);
		});
		await tellPlugins();
		await keep();
	},
	async "read-list"(...sources) {
		await openWith(readFileSync(KEPT, "utf8"), sources);
		await tellPlugins();
		for (const on of [false, true]) {
			await switchPlugins(["locbt.models"], on);
			console.log(`--- after switching ${on ? "on" : "off"}`);
			await tellPlugins();
		}
		server = await server.restart(context);
		const read = await withList(async (list, ctx) => {
			const seen = withTicks(list, "read");
			return { models: await until(seen.models, () => true, ctx), roles: await until(seen.roles, () => true, ctx) };
		});
		console.log(`list: ${JSON.stringify(read)}`);
		await keep();
	},
	async switches(...sources) {
		await openWith(mkdtempSync("/tmp/data-"), sources);
		const optional = (await ours()).map(({ name }) => name).filter((name) => name !== "locbt.kit");
		let before = [];
		for (const off of [optional, ...optional.map((name) => [name]), []]) {
			// Only what changes, and together: Pi Roam builds and loads anew at each switch.
			for (const [change, on] of [[off.filter((name) => !before.includes(name)), false], [before.filter((name) => !off.includes(name)), true]]) {
				if (change.length > 0) await switchPlugins(change, on);
			}
			before = off;
			console.log(`--- off: ${off.join(" ") || "none"}`);
			await tellPlugins();
			console.log((await agentWith([PROBE])).replaceAll("\n", " "));
		}
	},
};

let code = 0;
try {
	await modes[process.argv[2]](...process.argv.slice(3));
} catch (error) {
	console.log(`the probe itself failed: ${error.stack}`);
	code = 1;
}
process.exit(code);

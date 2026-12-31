// Starts Pi Roam's real server and real sessions on the installed device policy, and prints what an agent there gets.
// Pi Roam's test server also trusts the user's own files, so mac-install.test.mjs tests ownership with the real
// `pi-roam start` instead.
//
//   mac-probe.mjs look       the gate probe, reading a skill, and changing the policy
//   mac-probe.mjs wait       a call that waits for an answer, and the steps before an update, with a restart
//   mac-probe.mjs updated    on the data `wait` left: a call before and after calls are allowed again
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

/** Runs `work` as the owner. */
const asOwner = async (work) => (await server.client(await owner(server, context), context)).root(work, bounded());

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
		await server.stop(context);
		writeFileSync(KEPT, server.dataDir);
	},
	async updated() {
		await open({ dataDir: readFileSync(KEPT, "utf8") });
		console.log(`before: ${(await agentWith([["bash", { command: "true" }]])).replaceAll("\n", " ")}`);
		console.log(`resume: ${await waiting("resume")}`);
		console.log(`after: ${(await agentWith([PROBE])).replaceAll("\n", " ")}`);
	},
};

let code = 0;
try {
	await modes[process.argv[2]]();
} catch (error) {
	console.log(`the probe itself failed: ${error.stack}`);
	code = 1;
}
process.exit(code);

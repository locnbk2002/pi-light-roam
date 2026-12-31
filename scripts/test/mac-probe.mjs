// Starts Pi Roam's real server and a real session on the installed device policy, and prints what an agent there gets
// from the gate probe and from a skill. Pi Roam's test server also trusts the user's own files, so mac-install.test.mjs
// tests ownership with the real `pi-roam start` instead.
import { idOf, Request, RequestInbox, sessionOf, ThingsList, BACKGROUND_CONTEXT as context, until, uuidv7, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";

const SKILL = `${process.env.HOME}/.config/pi/skills/kit/${process.argv[2]}/SKILL.md`;
const calls = [
	["bash", { command: "pi-light-kit-gate-probe" }],
	["read", { path: SKILL }],
	["bash", { command: `head -n 2 '${SKILL}'` }],
	["bash", { command: "touch '/Library/Application Support/Pi/pi.json'" }],
];

const server = await testServer({ idleMs: 60_000, plugins: [TEST_MODEL_PROVIDER], admin: { folder: "/Library/Application Support/Pi" } }, context);
try {
	const person = await owner(server, context);
	const by = { kind: "person", person: person.person };
	const asServer = (work) => server.host.root(work, context);
	const project = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = { workspace: await things.pi({}, ctx), name: "Work", input: { folder: ids.folder(process.env.HOME) }, by };
		return (await makeWorkspace(things, Project, made, ctx)).workspace;
	});
	const script = [...calls.map(([tool, input]) => callAnswer(tool, input)), "Done."];
	const provider = await testModelProvider(server, { workspace: project, by: person, script, name: "Script" }, context);
	const session = await asServer(async (ctx) => {
		const model = { provider, model: ids.model("faux-1"), thinking: "off" };
		const made = { workspace: project, name: "Session", input: { model }, by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
	});
	const failed = (async () => {
		while ((await server.workers(context))[session]?.status !== "failed") await new Promise((done) => setTimeout(done, 100));
		return "the session does not start";
	})();
	// Refuses every question, so that a call that asks ends too.
	(await server.client(person, context)).root(async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		await inbox.revision.watch(ctx);
		for (;;) {
			const seen = inbox.revision.value;
			for (const { request } of (await inbox.actionablePage({ limit: 100 }, ctx)).rows) {
				await (await ctx.get(Request, { request })).decline({}, ctx).catch(() => {});
			}
			await until(inbox.revision, (now) => now !== seen, ctx);
		}
	}, context).catch(() => {});
	const ran = (await server.client(person, context)).root(async (ctx) => {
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
	}, withAbortSignal(AbortSignal.timeout(60_000), context));
	ran.catch(() => {});
	console.log(await Promise.race([ran, failed]));
} catch (error) {
	console.log(`the probe itself failed: ${error.stack}`);
}
process.exit();

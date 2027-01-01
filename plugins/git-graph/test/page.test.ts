// The whole page: the pane in a session of the coding app, opened from its "+" menu and by its address, on a desktop, as
// wide as the page, and on a phone; and a real agent's commit in it. Runs only when browser tests are asked for
// (PI_ROAM_BROWSER_TESTS=1).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context, uuidv7, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	ROOT_CONVERSATION,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { type Repo, repository } from "./repos.ts";
import { ROOT, sessionIn } from "./world.ts";

const PANE = "[data-git-graph]";

/** A page signed in as the owner, and a repository on its device with two branches and a merge. */
async function opened(t: TestContext, viewport: Viewport): Promise<{ readonly page: OpenedPage; readonly repo: Repo }> {
	const page = await openPage({ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport }, context);
	t.after(() => page.close(context));
	const folder = join(page.server.home, "work");
	mkdirSync(folder);
	const repo = repository(folder);
	repo.commit("Start the project", { "src/app.ts": "one\ntwo\n" });
	repo.git("checkout", "--quiet", "-b", "feature/login");
	repo.commit("Add the login", { "src/login.ts": "login\n" });
	repo.git("checkout", "--quiet", "main");
	repo.commit("Change two", { "src/app.ts": "one\nTWO\n" });
	repo.git("tag", "v1");
	repo.git("merge", "--quiet", "--no-ff", "-m", "Merge the login", "feature/login");
	repo.write({ "src/app.ts": "one\nTWO\nthree\n" });
	return { page, repo };
}

/** The address of session `workspace` in the coding app, with `piece`. */
async function addressOf(page: OpenedPage, workspace: WorkspaceId, piece = ""): Promise<string> {
	const { pi } = await thingsStore(page.server.host, context);
	return `/w/${pi}/${workspace}${piece}?app=pi.coding.app`;
}

const SIDE = "/-/~side/locbt.git-graph.graph";
const shown = (selector: string) =>
	`document.querySelector(${JSON.stringify(selector)})?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) === true`;
const says = (text: string) => `document.querySelector(${JSON.stringify(PANE)})?.textContent.includes(${JSON.stringify(text)})`;

describe("the pane in a session", { skip: BROWSER_SKIP }, () => {
	for (const [name, viewport] of [
		["desktop", DESKTOP],
		["phone", PHONE],
	] as const)
		it(`opens at its address on a ${name}, without an error`, async (t) => {
			const { page, repo } = await opened(t, viewport);
			const { browser } = page;
			const { workspace } = await sessionIn(page.server, repo.folder);
			await page.open(await addressOf(page, workspace, SIDE));
			await browser.wait(says("Merge the login"));
			await browser.wait(shown(`${PANE} [data-git-row]`));
			await browser.wait(says("Ada"));
			await browser.screenshot(join(SHOTS, `git-graph-${name}.png`));
			await browser.click(`[data-git-row="${repo.git("rev-parse", "main~1")}"]`);
			await browser.click("[data-git-file] button");
			await browser.wait(shown('[data-line="added"]'));
			await browser.screenshot(join(SHOTS, `git-graph-${name}-commit.png`));
			const wide = await browser.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth");
			assert.equal(wide, true, "nothing sticks out");
			assert.deepEqual([page.browser.errors, page.server.errors], [[], []]);
		});

	it("opens from the session's + menu and fills the page when its pane is zoomed", async (t) => {
		const { page, repo } = await opened(t, DESKTOP);
		const { browser } = page;
		const { workspace } = await sessionIn(page.server, repo.folder);
		await page.open(await addressOf(page, workspace));
		await browser.click("[data-coding-add]");
		await browser.click('[data-coding-add-item="locbt.git-graph.graph"]');
		await browser.wait(says("Merge the login"));
		assert.ok((await browser.box(PANE)).width < 600);
		// The keys of "Zoom the pane": Ctrl+; then z.
		for (const [key, code, modifiers] of [
			[";", "Semicolon", 2],
			["z", "KeyZ", 0],
		] as const)
			for (const type of ["rawKeyDown", "keyUp"])
				await browser.call("Input.dispatchKeyEvent", {
					type,
					key,
					code,
					modifiers,
					windowsVirtualKeyCode: key === ";" ? 186 : 90,
				});
		await browser.wait(`document.querySelector(${JSON.stringify(PANE)}).clientWidth > 900`);
		await browser.screenshot(join(SHOTS, "git-graph-wide-list.png"));
		await browser.click(`[data-git-row="${repo.git("rev-parse", "main")}"]`);
		await browser.wait(shown("[data-git-row]"));
		await browser.wait(shown("[data-git-details] [data-git-file]"));
		await browser.screenshot(join(SHOTS, "git-graph-wide.png"));
	});

	it("shows what an agent committed and made as its turn ends", async (t) => {
		const { page, repo } = await opened(t, DESKTOP);
		const { server } = page;
		const { pi } = await thingsStore(server.host, context);
		const command = [
			"git -c user.name=Pi -c user.email=pi@example.com commit --quiet --all -m 'By the agent'",
			"git init --quiet tools",
		].join(" && ");
		const script = [callAnswer("bash", { command }), "Committed."];
		const provider = await testModelProvider(server, { workspace: pi, by: page.as, script }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const { workspace, session } = await sessionIn(server, repo.folder, model);
		await page.open(await addressOf(page, workspace, SIDE));
		await page.browser.wait(says("Merge the login"));
		const client = await server.client(page.as, context);
		await client.root(async (ctx) => {
			const chat = await ctx.get(AgentConversation, { session, conversation: ROOT_CONVERSATION });
			await withTicks(chat, "send")!.submit({ parts: ["Commit it."], whenBusy: "followUp", requestId: uuidv7() }, ctx);
		}, context);
		await page.browser.wait(says("By the agent"));
		// The new repository is looked for only at a turn's end, not every few seconds.
		await page.browser.wait(shown(`${PANE} select[aria-label="Repository"]`));
	});
});

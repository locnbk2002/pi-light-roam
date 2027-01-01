// The rail of the coding app in a real page: a folder's newest sessions, and its others on request. Runs only when browser
// tests are asked for (PI_ROAM_BROWSER_TESTS=1).
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type FolderPath, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, openPage, owner, SHOTS } from "@earendil-works/pi-roam/v1/testing";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

it("a folder shows its 5 newest sessions and the open one, and all on request", { skip: BROWSER_SKIP }, async (t) => {
	const page = await openPage({ plugins: [PLUGIN], as: owner, viewport: DESKTOP }, context);
	t.after(() => page.close(context));
	const { browser, server } = page;
	const by = { kind: "person", person: page.as.person } as const;
	const made = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { folder: server.home as FolderPath };
		const { workspace: folder } = await makeWorkspace(things, Project, { workspace: pi, name: "Folder", input, by }, ctx);
		const sessions = async (workspace: WorkspaceId, name: string) => {
			const ids: WorkspaceId[] = [];
			for (let at = 1; at <= 8; at++)
				ids.push((await makeWorkspace(things, SessionWorkspace, { workspace, name: `${name} ${at}`, input: {}, by }, ctx)).workspace);
			return ids;
		};
		return { pi, folder, inFolder: await sessions(folder, "Work"), inGlobal: await sessions(pi, "Global") };
	}, context);

	const names = (level: WorkspaceId) =>
		`[...document.querySelectorAll('[data-coding-level="${level}"] > ul > [data-coding-item-of="session"]')]
			.filter((each) => each.checkVisibility()).map((each) => each.querySelector("[data-coding-row-name]").textContent).join()`;
	const shows = (level: WorkspaceId, name: string, numbers: readonly number[]) =>
		browser.wait(`${names(level)} === ${JSON.stringify(numbers.map((each) => `${name} ${each}`).join())}`);
	const button = `[data-coding-level="${made.folder}"] > ul > li > button[aria-expanded]`;
	const says = (text: string) => browser.wait(`document.querySelector('${button}')?.textContent === ${JSON.stringify(text)}`);
	const address = (session: WorkspaceId) => `/w/${made.pi}/${made.folder}/${session}?app=pi.coding.app`;

	await page.open(address(made.inFolder[7]!));
	await shows(made.folder, "Work", [8, 7, 6, 5, 4]);
	await shows(made.pi, "Global", [8, 7, 6, 5, 4, 3, 2, 1]);
	await says("Show 3 more");
	await browser.screenshot(join(SHOTS, "recent-sessions-folded.png"));

	await browser.click(button);
	await shows(made.folder, "Work", [8, 7, 6, 5, 4, 3, 2, 1]);
	await says("Show less");
	await browser.screenshot(join(SHOTS, "recent-sessions-open.png"));
	await page.open(address(made.inFolder[0]!));
	await shows(made.folder, "Work", [8, 7, 6, 5, 4, 3, 2, 1]);

	await browser.click(button);
	await shows(made.folder, "Work", [8, 7, 6, 5, 4, 1]);
	await says("Show 2 more");

	// A new session comes first, and the row stays below the last.
	await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		await makeWorkspace(things, SessionWorkspace, { workspace: made.folder, name: "Work 9", input: {}, by }, ctx);
	}, context);
	await shows(made.folder, "Work", [9, 8, 7, 6, 5, 1]);
	await says("Show 3 more");
	assert.equal(await browser.evaluate(`document.querySelector('${button}').parentElement.nextElementSibling`), null);
	assert.deepEqual([browser.errors, server.errors], [[], []]);
});

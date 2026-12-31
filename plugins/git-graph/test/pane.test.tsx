// The pane in a real page on a real server with real repositories: what a person sees, picks, compares, finds and
// copies, at a desktop's width, in a narrow pane and on a phone.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { DESKTOP, PHONE, ROOT_CONVERSATION, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor, within } from "@testing-library/dom";
import { WORKING } from "../contract.ts";
import { GraphPane } from "../pane.tsx";
import { commitIn, emptySession, folderOf, longSession, severalSession, workSession } from "./pane.node.ts";

const route = { value: undefined, inner: [], go: () => {}, replace: () => {} };

/** The pane of `session`, as wide as the page or `width` pixels. */
function draw(page: ComponentPage, session: SessionId, width?: number) {
	page.render(
		<div data-test-frame="" style={{ display: "flex", height: "100dvh", width: width ?? "100%" }}>
			<GraphPane conversation={ROOT_CONVERSATION} route={route} session={session} />
		</div>,
	);
}

async function opened<T extends { readonly session: SessionId }>(
	make: () => Promise<T>,
	{ viewport = DESKTOP, width }: { readonly viewport?: Viewport; readonly width?: number } = {},
) {
	const page = await componentPage({ as: "owner", viewport });
	const world = await make();
	draw(page, world.session, width);
	return { page, ...world };
}

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-git-row]")];
const texts = () => rows().map((row) => row.textContent ?? "");
const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-git-row="${key}"]`)!;
const details = () => document.querySelector<HTMLElement>("[data-git-details]");
const files = () => [...document.querySelectorAll("[data-git-file]")].map((file) => file.getAttribute("data-git-file"));
const rowsShown = (count: number) => waitFor(() => assert.equal(rows().length, count));
const filesShown = async (...paths: string[]) => {
	await waitFor(() => assert.ok(files().length > 0));
	assert.deepEqual(files(), paths);
};
const seen = (element: Element | null) =>
	element?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) === true;

describe("on a desktop", () => {
	it("shows the commits with their names, the uncommitted changes on top", async () => {
		const { merge } = await opened(workSession);
		await rowsShown(6);
		const [working, stash, top, change, login, base] = texts();
		assert.match(working!, /1 uncommitted change/);
		assert.match(stash!, /^stash.*for later/);
		assert.match(top!, new RegExp(`^HEADmain.*Merge the login.*Ada.*${merge.slice(0, 8)}$`));
		assert.match(change!, /^v1.*Change two/);
		assert.match(login!, /^feature\/login.*Add the login/);
		assert.match(base!, /^origin\/main.*Base/);
		assert.equal(rowOf(merge).querySelectorAll("svg path").length > 3, true, "lines and a dot");
	});

	it("shows a commit's message, files and a file's diff, all as text", async () => {
		const { page, side } = await opened(workSession);
		await rowsShown(6);
		await page.user.click(rowOf(side));
		await page.screen.findByText(/It asks for a <b>name<\/b>\./);
		await filesShown("login.ts");
		await page.user.click(page.screen.getByRole("button", { name: /login\.ts/ }));
		await waitFor(() => assert.ok(document.querySelector('[data-line="added"]') !== null));
		assert.match(document.querySelector('[data-line="added"]')?.textContent ?? "", /<i>login<\/i>/);
		assert.ok(document.querySelector("[data-git-graph] b, [data-git-graph] i") === null, "no markup came of it");
		assert.ok(seen(rowOf(side)), "the commits stay beside it");
	});

	it("shows the uncommitted changes, and compares a commit with them and with another", async () => {
		const { page, base, merge } = await opened(workSession);
		await rowsShown(6);
		await page.user.click(rowOf(WORKING));
		await filesShown("src/app.ts");
		await page.user.click(rowOf(base));
		await page.screen.findByText("Base", { selector: "pre bdi" });
		await page.user.click(page.screen.getByRole("button", { name: "Compare with…" }));
		await page.screen.findByText(`Pick what to compare with ${base.slice(0, 8)}.`);
		await page.user.click(rowOf(WORKING));
		await page.screen.findByText("Comparison");
		await filesShown("login.ts", "src/app.ts");
		assert.match(details()?.textContent ?? "", new RegExp(`From${base.slice(0, 8)}ToUncommitted changes`));
		await page.user.click(page.screen.getByRole("button", { name: /src\/app\.ts/ }));
		await waitFor(() => assert.equal(document.querySelectorAll('[data-line="added"]').length, 2));

		await page.user.click(rowOf(merge));
		await page.screen.findByText("Merge the login", { selector: "pre bdi" });
		await page.user.keyboard("{Shift>}");
		await page.user.click(rowOf(base));
		await page.user.keyboard("{/Shift}");
		await waitFor(() =>
			assert.match(details()?.textContent ?? "", new RegExp(`From${base.slice(0, 8)}To${merge.slice(0, 8)}`)),
		);
	});

	it("shows only the chosen branches, and all again", async () => {
		const { page } = await opened(workSession);
		await rowsShown(6);
		await page.user.click(page.screen.getByRole("button", { name: "All branches" }));
		await page.user.type(await page.screen.findByRole("textbox", { name: "Filter branches" }), "login");
		await waitFor(() => assert.equal(page.screen.getAllByRole("checkbox").length, 1));
		await page.user.click(page.screen.getByRole("checkbox", { name: "feature/login" }));
		// Its two commits, and the uncommitted changes.
		await rowsShown(3);
		await page.screen.findByRole("button", { name: "1 branch" });
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await page.screen.findByText("That commit is not in the history of the shown branches.");
		await page.user.click(page.screen.getByRole("button", { name: "Show all" }));
		await rowsShown(6);
	});

	it("copies a hash and a branch's name", async () => {
		const { page, side } = await opened(workSession);
		await rowsShown(6);
		await page.user.click(rowOf(side));
		await page.user.click(await page.screen.findByRole("button", { name: "Copy the hash" }));
		await waitFor(async () => assert.equal(await navigator.clipboard.readText(), side));
		await page.user.click(page.screen.getByRole("button", { name: "Copy feature/login" }));
		await waitFor(async () => assert.equal(await navigator.clipboard.readText(), "feature/login"));
	});

	it("moves the pick with the arrow keys", async () => {
		const { page, merge } = await opened(workSession);
		await rowsShown(6);
		await page.user.click(rowOf(merge));
		await page.user.keyboard("{ArrowDown}");
		await page.screen.findByText("Change two", { selector: "pre bdi" });
		assert.match(document.querySelector('[aria-selected="true"]')?.textContent ?? "", /Change two/);
	});

	it("loads older commits while scrolling, draws only those in sight, and goes to HEAD", async () => {
		const { page } = await opened(() => longSession(900));
		await page.screen.findByText("Commit 900");
		assert.ok(rows().length < 80, "a few of them");
		const list = page.screen.getByRole("listbox");
		for (let bottom = 0; !texts().some((text) => /Commit 1Ada/.test(text)); ) {
			list.scrollTop = list.scrollHeight;
			await waitFor(() => assert.ok(list.scrollHeight > bottom || texts().some((text) => /Commit 1Ada/.test(text))));
			bottom = list.scrollHeight;
			await page.loaded();
		}
		assert.ok(rows().length < 80, "still a few");
		const pages = page.calls.log.filter(({ method }) => method === "log");
		assert.ok(pages.length >= 5, "in steps");
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await page.screen.findByText("Commit 900");
	});

	it("finds a commit far down and brings it into sight", async () => {
		const { page } = await opened(() => longSession(900));
		await page.screen.findByText("Commit 900");
		await page.user.click(page.screen.getByRole("button", { name: "Find a commit" }));
		await page.user.type(await page.screen.findByRole("textbox", { name: "Find a commit" }), "commit 123");
		await page.user.keyboard("{Enter}");
		await page.user.click(await page.screen.findByRole("button", { name: /Commit 123/ }));
		await waitFor(() => assert.ok(rows().some((row) => /Commit 123Ada/.test(row.textContent ?? ""))));
		await waitFor(() => assert.match(document.querySelector('[aria-selected="true"]')?.textContent ?? "", /Commit 123/));
		await page.screen.findByText("Commit 123", { selector: "pre bdi" });
	});

	it("shows a new commit by itself, the rows being read staying in place (slow)", async () => {
		// It looks every five seconds.
		const { page } = await opened(() => longSession(300));
		await page.screen.findByText("Commit 300");
		const list = page.screen.getByRole("listbox");
		list.scrollTop = 120 * 28;
		await waitFor(() => assert.ok(list.scrollHeight >= 300 * 28));
		await page.screen.findByText("Commit 180");
		await page.loaded();
		const place = () => page.screen.getByText("Commit 170").getBoundingClientRect().top;
		const before = place();
		await commitIn("long", "By an agent");
		// One row more above.
		await waitFor(() => assert.equal(list.scrollTop, 121 * 28));
		assert.equal(place(), before);
		list.scrollTop = 0;
		await page.screen.findByText("By an agent");
	});

	it("offers each repository and worktree", async () => {
		const { page } = await opened(severalSession);
		await page.screen.findByText("In one");
		const choice = page.screen.getByRole<HTMLSelectElement>("combobox", { name: "Repository" });
		assert.deepEqual(
			[...choice.options].map(({ text }) => text.split(" · ").slice(0, 2).join(" on ")),
			["one on main", "two on main", "tree (worktree) on tree"],
		);
		choice.value = await folderOf("tree");
		choice.dispatchEvent(new Event("change", { bubbles: true }));
		await page.screen.findByText("In the tree");
		assert.match(rows()[0]?.textContent ?? "", /^HEADtree/);
	});

	it("says that there is no commit, or no repository", async () => {
		const { page } = await opened(() => emptySession("empty"));
		await page.screen.findByText("No commits yet.");
		assert.equal(page.screen.getByRole<HTMLButtonElement>("button", { name: "Go to HEAD" }).disabled, true);
		draw(page, (await emptySession("plain")).session);
		await page.screen.findByText(/^No Git repository in /);
	});
});

/** Every control in sight smaller than Pi Roam's least size for a finger, and every row below its own. */
function tooSmall(): string[] {
	const all = document.querySelectorAll<HTMLElement>(
		"[data-git-graph] :is(button, select, input:not([type=checkbox]), label, [data-git-row])",
	);
	return [...all]
		.filter((each) => {
			const { width, height } = each.getBoundingClientRect();
			return seen(each) && Math.min(width, height) < (each.hasAttribute("data-git-row") ? 44 : 24);
		})
		.map((each) => `${each.tagName} ${each.getAttribute("aria-label") ?? each.textContent}`);
}

const NARROW = [
	{ where: "on a phone", viewport: PHONE, width: undefined },
	{ where: "in a narrow pane", viewport: DESKTOP, width: 380 },
];
for (const { where, viewport, width } of NARROW)
	describe(where, () => {
		it("covers the commits with the one picked until the person goes back", async () => {
			const { page, side } = await opened(workSession, { viewport, width });
			await rowsShown(6);
			const facts = [/Add the login/, /Ada/, new RegExp(side.slice(0, 8))];
			for (const fact of facts) assert.ok(seen(within(rowOf(side)).getByText(fact)), `${fact}`);
			await page.user.click(rowOf(side));
			await filesShown("login.ts");
			assert.ok(!seen(rowOf(side)), "covered");
			await page.user.click(within(details()!).getByRole("button", { name: /login\.ts/ }));
			await waitFor(() => assert.ok(document.querySelector('[data-line="added"]') !== null));
			await page.user.click(page.screen.getByRole("button", { name: "Back to the graph" }));
			await waitFor(() => assert.ok(seen(rowOf(side))));
		});

		it("compares by two taps", async () => {
			const { page, base, merge } = await opened(workSession, { viewport, width });
			await rowsShown(6);
			await page.user.click(rowOf(merge));
			await page.user.click(await page.screen.findByRole("button", { name: "Compare with…" }));
			await waitFor(() => assert.ok(seen(rowOf(base))));
			await page.user.click(rowOf(base));
			await page.screen.findByText("Comparison");
			await filesShown("login.ts", "src/app.ts");
		});

		it("is no wider than its frame", async () => {
			const { page, side } = await opened(workSession, { viewport, width });
			await rowsShown(6);
			const fits = () => {
				const frame = document.querySelector("[data-test-frame]")!;
				assert.ok(frame.scrollWidth <= frame.clientWidth, `${frame.scrollWidth} in ${frame.clientWidth}`);
			};
			fits();
			for (const name of ["All branches", "Find a commit"]) {
				await page.user.click(page.screen.getByRole("button", { name }));
				await page.loaded();
				fits();
				if (viewport.phone) assert.deepEqual(tooSmall(), []);
				await page.user.click(page.screen.getByRole("button", { name }));
			}
			await page.user.click(rowOf(side));
			await filesShown("login.ts");
			fits();
			if (viewport.phone) assert.deepEqual(tooSmall(), []);
		});
	});

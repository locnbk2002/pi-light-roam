// The pane in a real page on a real server with real repositories: what a person sees, picks, compares, finds and
// copies, at a desktop's width, in a narrow pane and on a phone.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { DESKTOP, PHONE, ROOT_CONVERSATION, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor, within } from "@testing-library/dom";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { GitGraph, WORKING } from "../contract.ts";
import { GraphPane } from "../pane.tsx";
import {
	commitIn,
	emptySession,
	folderOf,
	gitIn,
	keepMoving,
	longSession,
	moveHistory,
	severalSession,
	sharedSession,
	unseenSession,
	wideSession,
	workSession,
	writeIn,
} from "./pane.node.ts";

const route = { value: undefined, inner: [], go: () => {}, replace: () => {} };

/** The pane of `session`, as wide as the page or `width` pixels. */
function draw(page: ComponentPage, session: SessionId, width?: number, shown = true) {
	page.render(
		<PaneShown value={shown}>
			<div data-test-frame="" style={{ display: "flex", height: "100dvh", width: width ?? "100%" }}>
				<GraphPane conversation={ROOT_CONVERSATION} route={route} session={session} />
			</div>
		</PaneShown>,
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

	it("moves with the arrow keys and picks with Enter, also what to compare with", async () => {
		const { page, merge, base } = await opened(workSession);
		await rowsShown(6);
		const list = page.screen.getByRole("listbox");
		const at = () => document.getElementById(list.getAttribute("aria-activedescendant") ?? "")?.textContent ?? "";
		await page.user.click(rowOf(merge));
		await page.screen.findByText("Merge the login", { selector: "pre bdi" });
		await page.user.click(page.screen.getByRole("button", { name: "Compare with…" }));
		await waitFor(() => assert.equal(document.activeElement, list, "the keyboard is at the commits again"));
		await page.user.keyboard("{ArrowDown}");
		assert.match(at(), /Change two/);
		assert.equal(details(), null, "only moved");
		await page.user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
		await page.screen.findByText("Comparison");
		assert.match(details()?.textContent ?? "", new RegExp(`From${base.slice(0, 8)}To${merge.slice(0, 8)}`));
		assert.equal(document.activeElement, list, "it stays there while both show");
		await page.user.keyboard("{ArrowUp} ");
		await page.screen.findByText(/^Add the login/, { selector: "pre bdi" });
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

	it("brings a commit into sight that was found before the first rows were there", async () => {
		const page = await componentPage({ as: "owner", viewport: DESKTOP });
		const { session } = await longSession(900);
		const first = page.calls.hold(GitGraph, "log");
		draw(page, session);
		await first.made;
		await page.user.click(page.screen.getByRole("button", { name: "Find a commit" }));
		await page.user.type(await page.screen.findByRole("textbox", { name: "Find a commit" }), "commit 765");
		await page.user.keyboard("{Enter}");
		await page.user.click(await page.screen.findByRole("button", { name: /Commit 765/ }));
		first.release();
		await waitFor(() => assert.ok(rows().some((row) => /Commit 765Ada/.test(row.textContent ?? ""))));
	});

	it("goes to a commit once, not again when its branch went and came back", async () => {
		const { page } = await opened(() => longSession(900));
		await page.screen.findByText("Commit 900");
		await gitIn("long", "branch", "old", "HEAD~100");
		await page.user.click(page.screen.getByRole("button", { name: "All branches" }));
		await page.user.click(await page.screen.findByRole("checkbox", { name: "old" }));
		await page.screen.findByText("Commit 800");
		await page.user.click(page.screen.getByRole("button", { name: "Find a commit" }));
		await page.user.type(await page.screen.findByRole("textbox", { name: "Find a commit" }), "commit 650");
		await page.user.keyboard("{Enter}");
		await page.user.click(await page.screen.findByRole("button", { name: /Commit 650/ }));
		await waitFor(() => assert.ok(rows().some((row) => /Commit 650Ada/.test(row.textContent ?? ""))));
		page.screen.getByRole("listbox").scrollTop = 0;
		await waitFor(() => assert.match(texts()[0] ?? "", /Commit 800Ada/));
		await gitIn("long", "branch", "-D", "old");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await page.screen.findByText("No commits yet.");
		await gitIn("long", "branch", "old", "HEAD~100");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await waitFor(() => assert.ok(rows().length > 0));
		await page.loaded();
		assert.equal(page.screen.getByRole("listbox").scrollTop, 0);
		assert.match(texts()[0] ?? "", /Commit 800Ada/);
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

	it("shows another edit of an open file by itself (slow)", async () => {
		const { page } = await opened(workSession);
		await rowsShown(6);
		await page.user.click(rowOf(WORKING));
		await filesShown("src/app.ts");
		await page.user.click(page.screen.getByRole("button", { name: /src\/app\.ts/ }));
		await page.screen.findByText("four");
		await writeIn("work", "src/app.ts", "one\nTWO\nthree\nfive\n");
		await waitFor(() => assert.ok(page.screen.queryByText("five") !== null), { timeout: 8000 });
		assert.equal(page.screen.queryByText("four"), null);
	});

	it("takes everything away when the person may not see it any more, not when Git only fails (slow)", async () => {
		const page = await componentPage({ as: "viewer", viewport: DESKTOP });
		const { session, hash } = await sharedSession(page.team);
		draw(page, session);
		await rowsShown(2);
		await page.user.click(rowOf(hash));
		await filesShown("notes.txt");
		const words = "The machine can't be reached now.";
		page.calls.refuse(GitGraph, "status", new Error(words));
		await page.screen.findByText(/went wrong|can't be reached/i, undefined, { timeout: 8000 });
		assert.ok(rows().length === 2 && files().length === 1, "a failure leaves them");
		await moveHistory("shared");
		await page.screen.findByText(/outside this place's folders/, undefined, { timeout: 12_000 });
		await waitFor(() => assert.deepEqual([rows().length, details()], [0, null]));
		assert.doesNotMatch(document.querySelector("[data-git-graph]")?.textContent ?? "", /Words for the team|notes/);
	});

	it("goes to HEAD without a search when the branches shown do not have it", async () => {
		const { page } = await opened(() => longSession(1500));
		await page.screen.findByText("Commit 1500");
		await gitIn("long", "branch", "old", "HEAD~600");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await page.user.click(page.screen.getByRole("button", { name: "All branches" }));
		await page.user.click(await page.screen.findByRole("checkbox", { name: "old" }));
		await page.screen.findByText("Commit 900");
		await page.loaded();
		const asked = () => page.calls.log.filter(({ method }) => method === "log").length;
		const before = asked();
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await page.screen.findByText("That commit is not in the history of the shown branches.");
		await page.loaded();
		assert.equal(asked(), before);
	});

	it("stops on the way to a commit far down when asked", async () => {
		const { page } = await opened(() => longSession(3500));
		await page.screen.findByText("Commit 3500");
		await gitIn("long", "checkout", "--quiet", "--detach", "HEAD~3400");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await waitFor(() => assert.match(document.querySelector("header")?.textContent ?? "", /detached HEAD/));
		await page.loaded();
		const call = page.calls.hold(GitGraph, "log");
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await call.made;
		await page.screen.findByText("Reading older commits up to that one…");
		await page.user.click(page.screen.getByRole("button", { name: "Cancel" }));
		const asked = () => page.calls.log.filter(({ method }) => method === "log").length;
		const before = asked();
		call.release();
		await page.loaded();
		assert.equal(asked(), before, "no page after the one under way");
		assert.equal(page.screen.queryByText("Reading older commits up to that one…"), null);
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await page.screen.findByText("Commit 100");
	});

	it("stops at once when asked while the history moved on the way", async () => {
		const { page } = await opened(() => longSession(3500));
		await page.screen.findByText("Commit 3500");
		await gitIn("long", "checkout", "--quiet", "--detach", "HEAD~3400");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await waitFor(() => assert.match(document.querySelector("header")?.textContent ?? "", /detached HEAD/));
		await page.loaded();
		const first = page.calls.hold(GitGraph, "log");
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await first.made;
		await gitIn("long", "tag", "moved");
		// The rows from the top again: the first of several pages.
		const again = page.calls.hold(GitGraph, "log");
		first.release();
		await again.made;
		const asked = () => page.calls.log.filter(({ method }) => method === "log").length;
		const before = asked();
		await page.user.click(page.screen.getByRole("button", { name: "Cancel" }));
		again.release();
		await page.loaded();
		assert.equal(asked(), before, "no page after the one under way");
		assert.equal(document.querySelector("[role=alert]"), null, "stopping is no failure");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await waitFor(() => assert.ok(asked() > before, "what moved is read when asked next"));
		await page.screen.findByText("Commit 3500");
	});

	it("gives up on the way to a commit when the history never stands still (slow)", async () => {
		const { page } = await opened(() => longSession(3500));
		await page.screen.findByText("Commit 3500");
		await gitIn("long", "checkout", "--quiet", "--detach", "HEAD~3400");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await waitFor(() => assert.match(document.querySelector("header")?.textContent ?? "", /detached HEAD/));
		await page.loaded();
		const asked = () => page.calls.log.filter(({ method }) => method === "log").length;
		const before = asked();
		await keepMoving("long", true);
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await page.screen.findByText(/^That commit is further down\./, undefined, { timeout: 20_000 });
		assert.ok(asked() - before <= 25, `${asked() - before} pages`);
		await keepMoving("long", false);
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await page.loaded();
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await waitFor(() => assert.ok(page.screen.queryAllByText("Another one").length > 0), { timeout: 20_000 });
	});

	it("reads only so far for a commit far down, and on from there when asked again (slow)", async () => {
		const { page } = await opened(() => longSession(21_500));
		await page.screen.findByText("Commit 21500");
		await gitIn("long", "checkout", "--quiet", "--detach", "HEAD~21400");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await waitFor(() => assert.match(document.querySelector("header")?.textContent ?? "", /detached HEAD/));
		await page.loaded();
		const pages = () => page.calls.log.filter(({ method }) => method === "log");
		const before = pages().length;
		// Reading from the top again takes a part of a page, so what is left is no number of whole ones.
		const first = page.calls.hold(GitGraph, "log");
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await first.made;
		await gitIn("long", "tag", "moved");
		first.release();
		await page.screen.findByText(/^That commit is further down\./, undefined, { timeout: 60_000 });
		const limits = pages().slice(before).map(({ args }) => (args[0] as { readonly limit: number }).limit);
		assert.equal(limits.reduce((sum, limit) => sum + limit, 0), 20_000, limits.join(" "));
		await page.user.click(page.screen.getByRole("button", { name: "Go to HEAD" }));
		await page.screen.findByText("Commit 100", undefined, { timeout: 20_000 });
	});

	it("shows characters nobody can see by a sign, and copies them as they are", async () => {
		const { page, hash } = await opened(unseenSession);
		await page.screen.findByText("Safe ⟨U+202E⟩txt.exe");
		const choice = page.screen.getByRole<HTMLSelectElement>("combobox", { name: "Repository" });
		assert.match(choice.options[0]!.text, /^one⟨U\+200B⟩ · main · .*un⟨U\+202E⟩seen/);
		await page.user.click(rowOf(hash));
		await page.screen.findByText(/Really⟨U\+200B⟩ safe \u{1F469}\u200D\u{1F4BB}$/u);
		await page.user.click(await page.screen.findByRole("button", { name: /a⟨U\+202E⟩b/ }));
		await page.screen.findByText("x⟨U+2066⟩y\ttab", { normalizer: (text) => text });
		assert.doesNotMatch(document.querySelector("[data-git-graph]")?.textContent ?? "", /[\u200B\u202E\u2066]/);
		await page.user.click(page.screen.getByRole("button", { name: "Copy ma⟨U+200B⟩in" }));
		await waitFor(async () => assert.equal(await navigator.clipboard.readText(), "ma\u200Bin"));
	});

	it("says in a row that it has more lines than are drawn apart", async () => {
		const { page } = await opened(() => wideSession(15));
		await rowsShown(16);
		const crowd = () => rows().map((row) => row.querySelector("[data-git-crowd]")?.textContent ?? "");
		// Each branch above adds a line; the last ones and the commit they share have all 15.
		assert.deepEqual(crowd(), [...Array(12).fill(""), "+1", "+2", "+3", "+3"]);
		assert.equal(page.errors.length, 0);
	});

	it("looks for repositories only while the pane shows", async () => {
		const { page, session } = await opened(severalSession);
		await page.screen.findByText("In one");
		const asked = () => page.calls.log.filter(({ method }) => method === "repositories").length;
		await page.loaded();
		const before = asked();
		draw(page, session, undefined, false);
		await page.user.click(page.screen.getByRole("button", { name: "Refresh" }));
		await page.loaded();
		assert.equal(asked(), before, "not while it is hidden");
		draw(page, session);
		await waitFor(() => assert.equal(asked(), before + 1));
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
			// The message above pushes the files down when it comes.
			await page.loaded();
			await page.user.click(within(details()!).getByRole("button", { name: /login\.ts/ }));
			await waitFor(() => assert.ok(document.querySelector('[data-line="added"]') !== null));
			await page.user.click(page.screen.getByRole("button", { name: "Back to the graph" }));
			await waitFor(() => assert.ok(seen(rowOf(side))));
			const list = page.screen.getByRole("listbox");
			await waitFor(() => assert.equal(document.activeElement, list, "the keyboard is back at the commits"));
			await page.user.keyboard("{Enter}");
			await filesShown("login.ts");
			assert.equal(document.activeElement, details(), "and at what covers them");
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

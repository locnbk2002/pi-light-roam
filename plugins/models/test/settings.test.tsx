// The model list's Settings part in a real page: what a person adds, moves and removes reaches the server, what isn't on
// offer is named, and a reader changes nothing.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { MAX_ROLES, type ModelEntry, type ModelListId, ModelListKind, type RoleModels } from "../contract.ts";
import { LIST_READ, ModelListSettings } from "../settings.tsx";
import { connectProviders } from "./settings.node.ts";

const CLAUDE: ModelEntry = { provider: "studio", model: "claude-test", thinking: "high" };
// Named as in a file, without a level.
const GPT: ModelEntry = { provider: "workshop", model: "gpt-test" };
// Picked in Settings; another provider has its name now.
const GONE: ModelEntry = { provider: "01a2-gone", account: "studio", model: "claude-test" };

function Part({ list, workspace }: { readonly list: ModelListId; readonly workspace: WorkspaceId }) {
	const hold = useThing(ModelListKind, workspace, list, LIST_READ);
	if (hold.kind !== "ready") return null;
	const route = { piece: undefined } as never; // the part reads no address
	return (
		<ModelListSettings held={hold.held} kept={null} readOnly={false} route={route} thing={list} workspace={workspace} />
	);
}

/** A page with a list of `models` in Team, shown to a person with role `as`. */
async function listPage(models: ModelEntry[], as: "editor" | "viewer" = "editor", roles: RoleModels = {}) {
	await connectProviders();
	const page = await componentPage({ as });
	const list = await page.make(ModelListKind, { name: "Models", input: { models, roles } });
	page.render(<Part list={list} workspace={page.team} />);
	return page;
}

/** The entries as the page names them, in order. */
const entries = () =>
	[...document.querySelectorAll("[data-model-list-entry]")].map((entry) => entry.getAttribute("aria-label"));

/** Waits until the page shows exactly `names`. */
const showing = (...names: string[]) => waitFor(() => assert.deepEqual(entries(), names));

it("adds, moves and removes models, each saved at once", async () => {
	const page = await listPage([CLAUDE]);
	await showing("1. Preferred claude-test");
	await page.screen.findByText(/no reviewer here/);

	const add = page.screen.getByRole("region", { name: "Add a model" });
	await page.user.click(within(add).getByRole("combobox"));
	await page.user.click(await page.screen.findByRole("option", { name: /GPT Test/ }));
	await showing("1. Preferred claude-test", "2. Fallback gpt-test");
	await page.screen.findByText("Its work is reviewed by GPT Test (workshop).");

	await page.user.click(page.screen.getByRole("button", { name: "Move gpt-test up" }));
	await showing("1. Preferred gpt-test", "2. Fallback claude-test");
	await page.user.click(await page.screen.findByRole("button", { name: "Remove claude-test" }));
	await showing("1. Preferred gpt-test");
	const saved = page.calls.log.filter(({ method }) => method === "setModels");
	assert.equal(saved.length, 3);
});

it("keeps what is not on offer and says why it is skipped", async () => {
	const page = await listPage([GONE, { ...GPT, model: "gpt-old" }]);
	await page.screen.findByText('Skipped: no model provider "studio" is on offer here.');
	await page.screen.findByText('Skipped: "workshop" does not offer this model.');
	await showing("1. Preferred claude-test", "2. Fallback gpt-old");
});

it("says how an entry from the file must name its account", async () => {
	const page = await listPage([{ provider: "compatible", model: "claude-test" }]);
	await page.screen.findByText(/^Skipped: no account here is called "compatible"\. .* as shown in Settings\.$/);
});

it("refuses a model that is in the list already", async () => {
	const page = await listPage([CLAUDE]);
	const add = await page.screen.findByRole("region", { name: "Add a model" });
	for (const _ of [1, 2]) {
		await page.user.click(await within(add).findByRole("combobox"));
		await page.user.click(await page.screen.findByRole("option", { name: /GPT Small/ }));
		await showing("1. Preferred claude-test", "2. Fallback gpt-small");
	}
	await page.screen.findByText('"gpt-small" of this provider is in the list already.');
});

it("gives a role a model of its own", async () => {
	const page = await listPage([CLAUDE]);
	await page.loaded();
	const field = await page.screen.findByRole("textbox", { name: "Role name" });
	await page.user.click(field);
	await page.user.type(field, "counsel");
	const roles = document.querySelector<HTMLElement>("[data-model-list-roles]")!;
	await page.user.click(await within(roles).findByRole("combobox", { name: "Model" }));
	await page.user.click(await page.screen.findByRole("option", { name: /GPT Test/ }));
	await showing("1. Preferred claude-test", "counsel gpt-test");
});

type Page = Awaited<ReturnType<typeof listPage>>;

/** The thinking level's dropdown of the entry called `name`. */
const levelOf = async (page: Page, name: string) =>
	within(await page.screen.findByRole("region", { name })).findByRole("combobox", { name: "Thinking" });

/** Waits until the entry called `name` shows the level `level`. */
const showsLevel = (page: Page, name: string, level: string) =>
	waitFor(async () => assert.equal((await levelOf(page, name)).textContent?.trim(), level));

/** The models as the page saved them last. */
const savedModels = (page: Page) =>
	(page.calls.log.filter(({ method }) => method === "setModels").at(-1)!.args[0] as { to: ModelEntry[] }).to;

it("gives a newly picked model no level, which it shows as Automatic", async () => {
	const page = await listPage([]);
	const add = await page.screen.findByRole("region", { name: "Add a model" });
	await page.user.click(await within(add).findByRole("combobox"));
	await page.user.click(await page.screen.findByRole("option", { name: /GPT Test/ }));
	await showsLevel(page, "1. Preferred gpt-test", "Automatic");
	const [saved] = savedModels(page);
	assert.ok(saved !== undefined && !("thinking" in saved));
});

it("sets a level and goes back to Automatic", async () => {
	const page = await listPage([GPT]);
	const name = "1. Preferred gpt-test";
	await page.user.click(await levelOf(page, name));
	await page.user.click(await page.screen.findByRole("option", { name: "high" }));
	await showsLevel(page, name, "high");
	assert.deepEqual(savedModels(page), [{ ...GPT, thinking: "high" }]);
	await page.user.click(await levelOf(page, name));
	await page.user.click(await page.screen.findByRole("option", { name: "Automatic" }));
	await showsLevel(page, name, "Automatic");
	assert.deepEqual(savedModels(page), [GPT]);
});

it("keeps a medium that was saved before, and says how to change it", async () => {
	const page = await listPage([{ ...GPT, thinking: "medium" }]);
	await showsLevel(page, "1. Preferred gpt-test", "medium");
	await page.screen.findByText(/if you did not choose it, set it to "Automatic"/);
});

it("makes a model that replaces another one automatic", async () => {
	const page = await listPage([CLAUDE]);
	const entry = await page.screen.findByRole("region", { name: "1. Preferred claude-test" });
	await page.user.click(await within(entry).findByRole("combobox", { name: "Model" }));
	await page.user.click(await page.screen.findByRole("option", { name: /GPT Test/ }));
	await showsLevel(page, "1. Preferred gpt-test", "Automatic");
	assert.deepEqual(savedModels(page).map(({ model, thinking }) => [model, thinking]), [["gpt-test", undefined]]);
});

it("keeps the level when the same model is picked again", async () => {
	const page = await listPage([CLAUDE]);
	const name = "1. Preferred claude-test";
	const entry = await page.screen.findByRole("region", { name });
	await page.user.click(await within(entry).findByRole("combobox", { name: "Model" }));
	await page.user.click(await page.screen.findByRole("option", { name: /Claude Test/ }));
	await showsLevel(page, name, "high");
	assert.ok(!page.calls.log.some(({ method }) => method === "setModels"));
});

it("offers no further role once the list has all it takes", async () => {
	const roles = Object.fromEntries(Array.from({ length: MAX_ROLES }, (_, at) => [`role-${at}`, CLAUDE]));
	const page = await listPage([], "editor", roles);
	await page.screen.findByText(`The list takes models for ${MAX_ROLES} roles at most.`);
	assert.ok(page.screen.queryByRole("textbox", { name: "Role name" }) === null);
});

it("shows a reader the list with nothing to press", async () => {
	const page = await listPage([CLAUDE, GPT], "viewer");
	await showing("1. Preferred claude-test", "2. Fallback gpt-test");
	await page.loaded();
	for (const control of ["button", "combobox", "textbox"])
		assert.equal(page.screen.queryAllByRole(control).length, 0, control);
});

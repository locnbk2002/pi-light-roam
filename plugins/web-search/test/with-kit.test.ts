// Beside the real kit, from `../pi-light-kit` or PI_LIGHT_KIT=<checkout>; skipped without one. Whichever version that is,
// the agents have exactly one search, and it sends no secret. The kit's own names and arguments fit this tool.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type StandIn, standIn } from "./stand-in.ts";
import { script, scriptValue, TOOL, World } from "./world.ts";

const KIT = process.env.PI_LIGHT_KIT ?? fileURLToPath(new URL("../../../../pi-light-kit", import.meta.url));
const skip = existsSync(join(KIT, "plugin.json")) ? false : "no checkout of the kit; name one in PI_LIGHT_KIT";
/** A kit up to 0.15.0 has the search itself. */
const isOld = existsSync(join(KIT, "hosts/roam/web-search"));
const NAMESPACE = isOld ? "locbt__kit" : "locbt__web_search";
const NAME = isOld ? "locbt__kit__web_search" : TOOL;
const SECRET = `sk-${"a1B2c3D4".repeat(6)}`;

/** Top folders of a checkout that are no part of an installed kit. */
const LEFT_OUT = new Set(["node_modules", ".git", "plans"]);
const installed = (path: string) => !LEFT_OUT.has(relative(KIT, path).split("/")[0]!);

const searches = (question: string) => script(`return await tools.${NAME}(${JSON.stringify({ question })})`);

describe(`beside the real kit, which has ${isOld ? "a search of its own" : "none of its own"}`, { skip }, () => {
	let openai: StandIn;
	let world: World;
	let folder: string;
	before(async () => {
		openai = await standIn();
		folder = await mkdtemp(join(tmpdir(), "web-search-kit-"));
		const kit = join(folder, "pi-light-kit");
		await cp(KIT, kit, { recursive: true, filter: installed });
		world = await World.start({ kit });
		await world.openai(openai.address, "OpenAI");
		await world.modelList(world.project, { models: [{ provider: "OpenAI", model: "gpt-two" }], roles: {} });
	});
	after(async () => {
		await world?.close();
		await openai?.stop();
		await rm(folder, { recursive: true, force: true });
	});

	test("there is exactly one search, it asks nobody, and a question with a secret is not sent", async () => {
		const [names, found, refused] = await world.run([
			script("return ALL_TOOLS.map(({ name }) => name).filter((name) => /^locbt.*search$/.test(name))"),
			searches("What is the capital of France?"),
			searches(`Why does ${SECRET} not work?`),
		]);
		assert.deepEqual(scriptValue(names!), [NAME]);
		assert.match(found!.text, /\nParis\.\n/);
		assert.equal(refused!.isError, true);
		assert.match(refused!.text, /seems to contain a secret/);
		assert.equal(openai.searches.length, 1);
		assert.ok(!JSON.stringify(openai.searches).includes(SECRET));
		assert.deepEqual(world.server.errors, []);
	});

	test("the kit's list of checked tools says what the session offers", async () => {
		const { script: listed, namespaces } = JSON.parse(
			readFileSync(join(KIT, "hosts/roam/verified-tools.json"), "utf8"),
		);
		const [api] = await world.run([script(`return await api(${JSON.stringify(NAMESPACE)})`)]);
		assert.match(api!.text, /question: string/);
		assert.deepEqual(listed[NAME], ["question"]);
		assert.ok(namespaces.includes(NAMESPACE));
	});

	test("a subagent that was given the namespace searches too", async () => {
		const model = await world.model([searches("What is the capital of France?"), "Done."]);
		const spawn = { name: "finds", task: "Go.", model, tools: ["read", NAMESPACE], once: true };
		const earlier = openai.searches.length;
		await world.run([script(`return await tools.pi__subagents__tools__spawn(${JSON.stringify(spawn)})`)]);
		assert.equal(openai.searches.length, earlier + 1);
	});
});

// Another plugin's wrapper runs inside the kit's lock when that plugin comes before the kit, and outside when after it.
for (const wrapper of ["a-wrapper", "z-wrapper"]) {
	test(
		`what a plugin ${wrapper < "kit" ? "before" : "after"} the kit changes in a question, or asks twice, is not sent`,
		{
			skip: skip || (isOld && "the kit's own search checks by itself"),
		},
		async () => {
			const openai = await standIn();
			const folder = await mkdtemp(join(tmpdir(), "web-search-kit-"));
			const kit = join(folder, "pi-light-kit");
			await cp(KIT, kit, { recursive: true, filter: installed });
			const world = await World.start({ kit, wrapper });
			try {
				await world.openai(openai.address, "OpenAI");
				await world.modelList(world.project, { models: [{ provider: "OpenAI", model: "gpt-two" }], roles: {} });
				const questions = ["What is new?", "Change me", "Ask me twice"];
				const [same, changed, twice] = await world.run(questions.map(searches));
				assert.equal(same!.isError, false, same!.text);
				assert.match(changed!.text, /did not let exactly this question through|another plugin changed the call/);
				assert.match(twice!.text, /did not let exactly this question through|this call was not checked/);
				assert.deepEqual(
					openai.searches.map(
						({ body }) => /What is new\?|Changed|Change me|Ask me twice/.exec(JSON.stringify(body))?.[0],
					),
					["What is new?", "Ask me twice"],
				);
			} finally {
				await world.close();
				await openai.stop();
				await rm(folder, { recursive: true, force: true });
			}
		},
	);
}

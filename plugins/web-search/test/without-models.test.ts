// The web search in a Pi without the plugin `locbt.models`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { PARIS, standIn } from "./stand-in.ts";
import { GATE, searchCode, searches, World } from "./world.ts";

const question = "What is the capital of France?";

test("without the plugin for model lists the session's own model searches, and no other one is made up", async () => {
	const openai = await standIn();
	openai.reply(PARIS);
	const alone = await World.start({ kit: GATE, models: false });
	try {
		const own = await alone.openai(openai.address, "OpenAI");
		openai.script(searchCode({ question }));
		const session = await alone.sessionOn({ provider: own as never, model: ids.model("gpt-one"), thinking: "low" });
		await alone.send(session);
		assert.match((await alone.finished(session))[0]!.text, /\nParis\./);
		assert.equal(openai.searches.at(-1)!.body.model, "gpt-one");
		assert.match(
			(await alone.run([searches({ question })]))[0]!.text,
			/No OpenAI model that can search is there for this session\./,
		);
		assert.deepEqual(alone.server.errors, []);
	} finally {
		await alone.close();
		await openai.stop();
	}
});

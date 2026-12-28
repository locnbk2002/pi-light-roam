// The plugin beside Pi Roam's built-in ones in a real session worker, its agent on a scripted model: no sign-in, no
// network, and a home folder of the test's own.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

let server: TestServer;
let session: TestHarness;
beforeEach(async () => {
	server = await testServer({ plugins: [REPOSITORY, TEST_MODEL_PROVIDER] }, context);
	session = await testHarness(server, { plugins: [REPOSITORY] }, context);
});
afterEach(async () => {
	try {
		await session?.close(context);
	} finally {
		await server?.close(context);
	}
});

it("loads in a session's worker and leaves a run alone", async () => {
	session.respond([fauxAssistantMessage([fauxText("Hello.")])]);
	assert.equal((await session.ask("Say hello.", context)).status, "done");
	assert.deepEqual(server.errors, []);
});

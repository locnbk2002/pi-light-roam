// What the Settings tests set up in the server's process: two providers from `models.json`, never called.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";

export async function connectProviders(): Promise<void> {
	const provider = (...models: [id: string, name: string][]) => ({
		baseUrl: "http://127.0.0.1:9/v1",
		api: "openai-completions",
		apiKey: "none",
		models: models.map(([id, name]) => ({ id, name, reasoning: true })),
	});
	const providers = {
		studio: provider(["claude-test", "Claude Test"]),
		workshop: provider(["gpt-test", "GPT Test"], ["gpt-small", "GPT Small"]),
	};
	await writeFile(join(caseServer().dataDir, "models.json"), JSON.stringify({ providers }), { mode: 0o600 });
}

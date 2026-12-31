// A model provider that says it is OpenAI's, with Pi's own request code for OpenAI. Its requests go to the address it was
// made with.

import { tmpdir } from "node:os";
import { join } from "node:path";
import { bool, editor, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { type ModelId, ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { openaiPlugin } from "./plugin.ts";

export const Input = obj({
	address: str(),
	/** Says it is another vendor's. */
	other: opt(bool()),
	/** Signs only for the models Pi Roam gives the session, as a provider with settings of its own does. */
	configured: opt(bool()),
	/** Its sign-in has expired. */
	expired: opt(bool()),
});

export const OpenaiKind = openaiPlugin.thing("openai", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: Input,
});

/** While this file is there, the request code is not loaded. */
export const HOLD = join(tmpdir(), "locbt-web-search-test-openai-hold");

export const OPENAI = "openai" as ProviderTypeId;
export const OTHER = "elsewhere" as ProviderTypeId;

/** A sign-in with ChatGPT as its token names it. */
export const TOKEN = `x.${btoa(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "account-of-the-test" } }))}.x`;

const model = (id: string, api: string) => ({
	id: id as ModelId,
	name: id,
	api,
	provider: OPENAI,
	baseUrl: "http://127.0.0.1:1",
	reasoning: true,
	input: ["text" as const],
	cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 128_000,
	maxTokens: 16_384,
});

export const MODELS = [
	model("gpt-one", "openai-responses"),
	model("gpt-two", "openai-responses"),
	model("gpt-codex", "openai-codex-responses"),
	model("gpt-old", "openai-completions"),
	model("chat-latest", "openai-responses"),
];

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMPATIBLE_NAME } from "@earendil-works/pi-roam/v1/providers";
import { differentVendors, vendorOf } from "../vendor.ts";

const vendors = (a: [string, string], b: [string, string]) => differentVendors(vendorOf(...a), vendorOf(...b));

describe("a model's vendor", () => {
	it("is told by the model, whoever serves it", () => {
		for (const [model, provider, vendor] of [
			["claude-opus-5-6", "Anthropic", "anthropic"],
			["claude-sonnet-5", "GitHub Copilot", "anthropic"],
			["us.anthropic.claude-opus-5-6-v1", "Amazon Bedrock", "anthropic"],
			["opus", COMPATIBLE_NAME, "anthropic"],
			["gpt-6.2-sol", "OpenAI Codex", "openai"],
			["openai/gpt-oss-120b", "Groq", "openai"],
			["o3", "OpenAI", "openai"],
			["gemini-3-pro", "Google Vertex AI", "google"],
		] as const)
			assert.equal(vendorOf(model, provider).name, vendor, model);
	});

	it("is the id's first part, else the provider", () => {
		assert.equal(vendorOf("deepseek/deepseek-v4", "OpenRouter").name, "deepseek");
		assert.equal(vendorOf("mistral-large", "Mistral").name, "mistral");
		assert.equal(vendorOf("solar-pro", "Upstage").name, "upstage");
	});

	it("is unknown for a compatible endpoint's own names", () => {
		assert.equal(vendorOf("my-model", COMPATIBLE_NAME).name, undefined);
	});
});

describe("different vendors", () => {
	it("are models of two vendors", () => {
		assert.equal(vendors(["claude-opus-5-6", "Anthropic"], ["gpt-6.2-sol", "OpenAI Codex"]), true);
		assert.equal(vendors(["claude-opus-5-6", "GitHub Copilot"], ["gpt-6.2", "GitHub Copilot"]), true);
	});

	it("are not two accounts, providers or spellings of one vendor", () => {
		for (const [a, b] of [
			[["claude-opus-5-6", "Anthropic"], ["claude-haiku-5-5", "Amazon Bedrock"]],
			[["grok-5", "xAI"], ["x-ai/grok-5", "OpenRouter"]],
			[["mistral-large", "Mistral"], ["mistralai/codestral", "OpenRouter"]],
			[["MiniMax-M3", "MiniMax"], ["other-m3", "MiniMax CN"]],
			[["qwen3-coder", "Groq"], ["qwen3-max", "Together"]],
		] as [[string, string], [string, string]][])
			assert.equal(vendors(a, b), false, `${a} / ${b}`);
	});

	it("are never claimed when one is unknown", () => {
		assert.equal(vendors(["my-model", COMPATIBLE_NAME], ["claude-opus-5-6", "Anthropic"]), false);
	});
});

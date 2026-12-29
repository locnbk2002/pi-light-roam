import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { differentVendors, vendorOf } from "../vendor.ts";

describe("a model's vendor", () => {
	it("is told by a brand or a vendor's namespace in its id, whoever serves it", () => {
		for (const [model, vendor] of [
			["claude-opus-5-6", "anthropic"],
			["us.anthropic.claude-opus-5-6-v1:0", "anthropic"],
			["global.anthropic.claude-opus-5-6-v1:0", "anthropic"],
			["in.openai.gpt-5.6-terra", "openai"],
			["~anthropic/claude-opus-latest", "anthropic"],
			["gpt-6.2-sol", "openai"],
			["gpt-4o-mini", "openai"],
			["openai/gpt-oss-120b", "openai"],
			["o3", "openai"],
			["gemini-3-pro", "google"],
			["google.gemma-4-31b", "google"],
			["x-ai/grok-5", "xai"],
			["@cf/meta/llama-4-scout-17b", "meta"],
			["meta.llama3-1-70b-instruct-v1:0", "meta"],
			["mistralai/codestral", "mistral"],
			["accounts/fireworks/models/qwen3p8-max", "qwen"],
			["zai-org/GLM-5.4", "zai"],
			["moonshotai/Kimi-K3", "moonshotai"],
			["amazon.nova-pro-v1:0", "amazon"],
		] as const)
			assert.equal(vendorOf(model), vendor, model);
	});

	it("is unknown for a gateway's alias, a name of one's own, an ARN and a model of two vendors", () => {
		for (const model of [
			"openrouter/auto",
			"openrouter/fusion",
			"my-model",
			"acme/our-best",
			"solar-pro",
			"magnum-opus",
			"team-codebook",
			"arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123",
			"arn:aws:bedrock:us-east-1:123456789012:provisioned-model/claude",
			"deepseek-r1-distill-llama-70b",
			"review-qwen",
			"team/review-qwen",
			"router.fast-gemini",
			"review.qwen",
			"router.qwen.review",
			"us.review.qwen",
			"us.router.qwen.review",
			"meta/router/review",
			"qwen/router/review",
			"my-o3",
			"anthropic</model-list>/x",
			"constructor",
			"",
		])
			assert.equal(vendorOf(model), undefined, model);
	});
});

it("tells two vendors apart only when both are known", () => {
	assert.equal(differentVendors("anthropic", "openai"), true);
	assert.equal(differentVendors("anthropic", "anthropic"), false);
	for (const [a, b] of [["anthropic", undefined], [undefined, "openai"], [undefined, undefined]] as const)
		assert.equal(differentVendors(a, b), false);
});

import { existsSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { loadProvider } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { HOLD, OpenaiKind } from "./contract.ts";

/** Pi's own request code for OpenAI, with that for a sign-in with ChatGPT where a model asks for it. */
async function requests(): Promise<Provider> {
	if (existsSync(HOLD)) writeFileSync(`${HOLD}-reached`, "");
	while (existsSync(HOLD)) await sleep(20);
	const [usual, codex] = (await Promise.all([loadProvider("openai"), loadProvider("openai-codex")])) as [
		Provider,
		Provider,
	];
	const code = (api: string) => (api === "openai-codex-responses" ? codex : usual);
	return {
		...usual,
		stream: (model, context, options) => code(model.api).stream(model, context, options),
		streamSimple: (model, context, options) => code(model.api).streamSimple(model, context, options),
	};
}

export default defineFacet((_host, self) => {
	thingHarness(self, OpenaiKind);
	self.contribute(ModelProviderCode, [{ kind: OpenaiKind.name, load: requests }]);
});

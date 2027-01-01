import { defineFacet } from "@earendil-works/pi-roam/v1";
import { loadProvider } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ProviderKind } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, ProviderKind);
	// Pi's own request code for a provider with OpenAI's chat API.
	self.contribute(ModelProviderCode, [{ kind: ProviderKind.name, load: async () => (await loadProvider("groq"))! }]);
});

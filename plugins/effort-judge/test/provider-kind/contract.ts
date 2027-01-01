// A model provider signed in to plainly, as with a vendor's account: it signs for whoever may use it. One from
// `models.json` signs only for the models Pi Roam gives a session.

import { arr, editor, obj, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { providerPlugin } from "./plugin.ts";

export const Input = obj({ address: str(), models: arr(str()) });

export const ProviderKind = providerPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: Input,
});

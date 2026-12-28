// The model list on the page: a configuration kind, so Settings shows it at every place, with "Override here".

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SmartToyIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ModelListKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { LIST_READ, ModelListMake, ModelListSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ModelListKind, {
		title: messages.message("kindTitle"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		make: { component: ModelListMake },
		settings: { component: ModelListSettings, read: LIST_READ },
		hiddenLine: messages.message("hiddenLine"),
	});
	self.contribute(Translations, messages.translations);
});

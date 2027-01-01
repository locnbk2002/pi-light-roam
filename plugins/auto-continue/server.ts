// The server's side: the question when a session gives up waiting.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { GaveUp } from "./contract.ts";

export default defineFacet((_host, self) => {
	serveRequestTypes(self, [GaveUp]);
});

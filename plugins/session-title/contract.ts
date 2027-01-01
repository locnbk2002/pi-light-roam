// What a session's worker asks the server: only the server may rename a session. Neither for people nor for agents.

import { bool, method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { sessionTitlePlugin } from "./plugin.ts";

/** The name of the worker's own session. */
export const SessionName = sessionTitlePlugin.remote("name", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		/** Whether the session is called `name`. Waits a moment for it: Pi Roam's own naming may be under way. */
		is: method(obj({ name: str() }), bool()),
		/** Renames the session to `to` if it is still called `from`; whether it did. */
		rename: method(obj({ from: str(), to: str({ min: 1 }) }), bool()),
	},
});

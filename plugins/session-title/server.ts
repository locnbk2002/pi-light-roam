// The server's side: it compares and sets the name of the session whose worker asks, and of no other.

import { allow, constant, defineFacet, deny, until, withAbortSignal, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionName } from "./contract.ts";

/** How long Pi Roam's own naming from the first message is waited for, in milliseconds. */
const NAMING_MS = 5000;

export default defineFacet((host) => {
	host.serve(
		SessionName,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				is: ({ name }, ctx) =>
					runtime.value.host.root(async (root) => {
						const here = await root.get(Workspace, { workspace: session });
						const late = AbortSignal.timeout(NAMING_MS);
						try {
							await until(here.info, (info) => info.name === name, withAbortSignal(late, root));
							return true;
						} catch (error) {
							if (late.aborted) return false;
							throw error;
						}
					}, ctx),
				rename: ({ from, to }, ctx) =>
					runtime.value.host.root(async (root) => {
						const here = await root.get(Workspace, { workspace: session });
						if (here.info.value.name !== from) return false;
						// The server's Rename gives `setName`.
						await withTicks(here, "rename")!.setName({ name: to }, root);
						return true;
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("session-title: a session's worker only"),
				),
		},
	);
});

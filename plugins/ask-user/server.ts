// The server's side: the request's type, and the answers for the sessions' workers.

import { allow, checkValue, constant, defineFacet, deny, invalid, SessionRequests } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf, ServerRuntime, serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { Answers, AskUser } from "./contract.ts";
import { ASK } from "./plugin.ts";

export default defineFacet((host, facet) => {
	serveRequestTypes(facet, [AskUser]);
	host.serve(
		Answers,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				read: async ({ request }, ctx) => {
					// As the asking worker: Pi Roam refuses a request that another session raised.
					const { type } = await (await ctx.get(SessionRequests, { session })).read({ request }, ctx);
					if (type !== AskUser.name) throw invalid("args", `ask-user: ${request} was not asked with ${ASK}`);
					return runtime.value.host.root(async (root) => {
						const outcome = (await root.get(RequestOutcomeOf, { request })).outcome.value;
						if (outcome.kind === "gone") return { status: "closed" };
						if (outcome.kind !== "resolved") return { status: outcome.kind };
						// Stored JSON.
						if (checkValue(AskUser.answer, outcome.result) !== undefined) throw new Error("ask-user: the answer can't be read");
						return { status: "resolved", text: (outcome.result as { readonly text: string }).text };
					}, ctx);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker" ? allow({ session: principal.session }) : deny("ask-user: a session's worker only"),
				),
		},
	);
});

// The agents' two tools: ask, and read the answer once the session says that there is one.

import {
	arr,
	contribute,
	defineFacet,
	described,
	invalid,
	obj,
	opt,
	PersonId,
	SessionRequestReceipt,
	str,
} from "@earendil-works/pi-roam/v1";
import { chord, defineExtension, raiseAsAgents } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { headOf } from "./answer.ts";
import { Answers, AskUser, Questions, Reply, Request } from "./contract.ts";
import { ANSWER, ASK, askUserPlugin, NAMESPACE } from "./plugin.ts";

const ask = defineTool({
	name: ASK,
	description:
		"Asks the people in this session one to four questions, each with options to pick from or for a written reply. They can always " +
		"answer in their own words instead of picking. Returns a receipt at once, not the answer: go on with what does not depend on it, " +
		"then end your turn. A message `Request status update (JSON)` with this `request` says when it is settled. On `resolved`, read the " +
		`answer with ${ANSWER}. To take the questions back, use pi__things__workspace__withdraw.`,
	parameters: obj({
		questions: Questions,
		why: opt(described(str({ max: 4000 }), "Context that helps the person understand why you are asking.")),
		to: opt(described(arr(PersonId), "Eligible people in this session to ask. Omit to use the session's recipients.")),
	}),
	structuredOutputSchema: SessionRequestReceipt,
	execute: async ({ questions, why, to }, _api, context) => {
		for (const { question, options = [] } of questions) {
			if (new Set(options.map(({ label }) => label)).size < options.length)
				throw invalid("args", `ask-user: two options of "${question}" have the same label`);
		}
		// They stand before the answers.
		if (new Set(questions.map(headOf)).size < questions.length)
			throw invalid("args", "ask-user: give each question a `header` of its own");
		const input = { questions };
		return answered(await raiseAsAgents(AskUser, { input, why: why ?? "", ...(to === undefined ? {} : { to }) }, context));
	},
});

const answer = defineTool({
	name: ANSWER,
	description:
		"Reads how questions of this session stand. `resolved` has the person's answer in `text`: what they picked or wrote, several " +
		"picks as a list, and `header: answer` for each question when you asked several. Indented lines belong to the line above. Every other status has no answer and permits nothing. " +
		"Call it when a message says that the request is settled, not to wait for it.",
	parameters: obj({ request: Request }),
	structuredOutputSchema: Reply,
	replay: "safe",
	execute: async ({ request }, _api, context) =>
		answered(await chord(async (ctx) => (await ctx.get(Answers, {})).read({ request }, ctx), context)),
});

export default defineFacet((host) => {
	const name = askUserPlugin.id("worker");
	contribute(host, name, (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name,
				namespace: {
					name: NAMESPACE,
					description:
						"Ask the user: up to four questions at once, with explained options and always a free-text answer. Use it instead of pi__things__workspace__ask.",
				},
				tools: [ask, answer],
			}),
		]);
	});
});

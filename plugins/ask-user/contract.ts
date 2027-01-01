// The questions as a request of this plugin's own. Pi Roam's `Question` takes only one of its choices as an answer, and its
// server checks that, so no form of ours could send it other words.
//
// Pi Roam tells the agent only that a request of a plugin was answered. So the worker reads the words through `Answers`.

import {
	arr,
	bool,
	described,
	method,
	obj,
	oneOf,
	opt,
	participant,
	Question,
	type RequestId,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { headOf } from "./answer.ts";
import { askUserPlugin } from "./plugin.ts";

const Option = obj({
	label: described(str({ min: 1, max: 200 }), "What the person picks, in a few words. It is the answer you get."),
	description: opt(described(str({ min: 1, max: 1000 }), "What picking it means: the effect, the cost, the trade-off.")),
});

const Asked = obj({
	question: described(str({ min: 1, max: 4000 }), "The whole question."),
	header: opt(described(str({ min: 1, max: 30 }), "One or two words that name it. They stand before its answer when you ask several.")),
	options: opt(
		described(
			arr(Option, { min: 2, max: 10 }),
			'The offered answers, each label once. Put the one you recommend first and add "(Recommended)" to its label. ' +
				'Never add an "Other": the person can always write one. Omit for a written reply.',
		),
	),
	multiSelect: opt(described(bool(), "True: the person may pick several options.")),
});
export type Asked = Static<typeof Asked>;

export const Questions = described(arr(Asked, { min: 1, max: 4 }), "One to four questions that belong together, answered in one go.");

export const AskUser = askUserPlugin.request("questions", {
	version: 1,
	input: obj({ questions: Questions }),
	// The same as Pi Roam's own: then the card and the transcript show the words.
	answer: Question.answer,
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: participant },
	describe: ({ questions }) => (questions.length === 1 ? questions[0]!.question : questions.map(headOf).join(" · ")),
});

export const Request = described(str<RequestId>({ min: 1 }), "The request id that the question's receipt gave.");

/** How a request stands; `text` once somebody answered. */
export const Reply = obj({ status: oneOf("open", "resolved", "declined", "expired", "closed"), text: opt(str()) });

/** What was answered, for a session's worker. */
export const Answers = askUserPlugin.remote("answers", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: { read: method(obj({ request: Request }), Reply) },
});

// The texts people read. What the agent is told is in `worker.ts`.

import { autoContinuePlugin } from "./plugin.ts";

export const messages = autoContinuePlugin.messages({
	en: {
		limit: (model: string) => `${model} has reached its usage limit.`,
		reset: (time: string) => `It resets ${time}.`,
		resetUnknown: "When it resets is not known.",
		waits: (time: string) => `The work goes on by itself ${time}.`,
		gaveUp: (model: string) =>
			`${model} is still at its usage limit after several tries. The work does not go on by itself any more.`,
		proceed: "Continue now",
		cancel: "Do not continue",
		askTitle: "Continue after a usage limit?",
	},
});

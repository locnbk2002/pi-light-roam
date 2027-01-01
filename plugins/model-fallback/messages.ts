// The texts people read. What the main agent is told of a subagent is in `worker.ts`.

import { modelFallbackPlugin } from "./plugin.ts";

export const messages = modelFallbackPlugin.messages({
	en: {
		limit: (model: string) => `${model} has reached its usage limit.`,
		reset: (time: string) => `It resets ${time}.`,
		resetUnknown: "When it resets is not known.",
		continued: (model: string) => `The work goes on with ${model}.`,
		changed: (model: string) => `This session now runs on ${model}.`,
		begun: "The answer had already begun, so it is not asked for again by itself.",
		unsure: "It came while the conversation was being summarized, so the work does not go on by itself.",
		late: "That was a while ago, so the work does not go on by itself.",
		proceed: (model: string) => `Continue with ${model}`,
		over: "The conversation has gone on since. Nothing was changed.",
		none: "No other model of the model list can be used now.",
		earliest: (time: string) => `The earliest reset is ${time}.`,
		returned: (model: string) => `Back to ${model}: its usage limit has reset.`,
	},
});

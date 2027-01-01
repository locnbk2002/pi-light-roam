// The texts people read.

import { usagePlugin } from "./plugin.ts";

export const messages = usagePlugin.messages({
	en: {
		title: "Usage",
		notLetIn: "You may not see this session's agent.",
		loading: "Loading…",
		readAgain: "Read again",
		intro: "How much of the accounts this session's agents may use is used up.",
		none: "No model account reaches this session's agents.",

		claude: "Claude",
		chatgpt: "ChatGPT",
		inUse: "In use here",
		fiveHour: "5-hour limit",
		week: "Weekly limit",
		ofModel: (limit: string, model: string) => `${limit}, ${model} only`,
		percent: (percent: number) => `${percent} %`,
		notReported: "Not reported",
		startsAgain: (when: string) => `Starts again ${when}`,
		startedAgain: (percent: number) => `Started again since. It was ${percent} %.`,
		noReset: "No reset reported",
		limitReached: "The provider takes no requests now: a limit is reached.",
		limitWasReached: "A limit was reached when this was read.",

		readAt: (when: string) => `Read at ${when}`,
		outOfDate: (when: string) => `Out of date: read at ${when}`,
		unknown: "Usage unknown",
		noUsage: "This account reports no usage.",

		signIn: "The sign-in is missing or no longer valid. Sign in again in Settings, at the model provider.",
		refused: "The provider refused to tell the usage. It is asked again later.",
		unreachable: "The provider could not be reached.",
		unreadable: "The usage can't be read: the answer was not understood, or there is no known way to ask for it.",
		ownSettings: "This provider is set up with an address of its own, so its usage is not read.",

		chipFiveHour: (percent: number) => `5 h ${percent} %`,
		chipWeek: (percent: number) => `week ${percent} %`,
		chipOld: "Usage out of date",
		chipLimit: "Limit reached",
		chipHint: (text: string) => `Usage of this model's account: ${text}`,
	},
});

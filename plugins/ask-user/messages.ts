// The texts people read.

import { askUserPlugin } from "./plugin.ts";

export const messages = askUserPlugin.messages({
	en: {
		title: "Question",
		asked: "Asked a question",
		asking: "Asking a question",
		read: "Read the answer",
		reading: "Reading the answer",
		answer: "Your answer",
		own: "Something else",
		ownHint: "Answer in your own words",
		several: "Pick one or more",
		decline: "Decline",
		submit: "Answer",
		unanswered: (count: number) => (count === 1 ? "Answer the question first." : "Answer every question first."),
		tooLong: (max: number) => `The answer is too long: at most ${max} characters in all.`,
		failed: "The answer could not be sent. Try again.",
	},
});

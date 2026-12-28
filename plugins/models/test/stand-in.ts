// A local stand-in for a provider with OpenAI's chat API: it answers every request and hands over what it was sent.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** A request: its model, and the agent's text about the model list as it stands (`undefined`: it never had one). */
export type Sent = { readonly model: string; readonly list: string | undefined };

/** What the stand-in answers: a text, or a script it asks the agent to run. */
export type Answer = string | { readonly script: string };

/** A running stand-in. */
export type StandIn = {
	readonly url: string;
	/** The next request not yet taken, in order; waits for one. */
	next(): Promise<Sent>;
	/** Answers model `model`'s next request with `answer` instead of "ok". */
	answer(model: string, answer: Answer): void;
	stop(): Promise<void>;
};

type Message = { readonly role: string; readonly content?: unknown };

export async function standIn(): Promise<StandIn> {
	const waiting: ((sent: Sent) => void)[] = [];
	const sent: Sent[] = [];
	const answers = new Map<string, Answer>();
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const part of request) body += part;
		const { model, messages } = JSON.parse(body) as { model: string; messages: Message[] };
		const now = { model, list: listIn(messages) };
		const taker = waiting.shift();
		if (taker === undefined) sent.push(now);
		else taker(now);
		const answer = answers.get(model) ?? "ok";
		answers.delete(model);
		response.writeHead(200, { "content-type": "text/event-stream" });
		const chunk = (delta: object, finish_reason: string | null) =>
			response.write(
				`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
			);
		if (typeof answer === "string") {
			chunk({ role: "assistant", content: answer }, null);
			chunk({}, "stop");
		} else {
			const call = { name: "codemode", arguments: JSON.stringify({ code: answer.script }) };
			chunk({ role: "assistant", tool_calls: [{ index: 0, id: "call-1", type: "function", function: call }] }, null);
			chunk({}, "tool_calls");
		}
		response.end("data: [DONE]\n\n");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
		next: () => {
			const first = sent.shift();
			return first === undefined ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve(first);
		},
		answer: (model, answer) => void answers.set(model, answer),
		stop: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

/** The last text about the model list in the system messages: a changed section is sent again after the old one. */
function listIn(messages: readonly Message[]): string | undefined {
	const system = messages
		.filter(({ role }) => role === "system" || role === "developer")
		.map(({ content }) =>
			typeof content === "string" ? content : (content as { text: string }[]).map(({ text }) => text).join(""),
		)
		.join("\n");
	return [...system.matchAll(/<model-list>\n([\s\S]*?)\n<\/model-list>/g)].at(-1)?.[1];
}

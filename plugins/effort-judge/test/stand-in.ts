// A local stand-in for providers with OpenAI's chat API. It plays the agents and the judge: a request with the judge's
// rules is answered as the test says, one with the mark of a script with that script, any other one with "ok". It keeps what it was sent.
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** A request: its model, the thinking level it asks for, and its messages as one text. */
export type Sent = {
	readonly model: string;
	readonly level: string | undefined;
	readonly text: string;
	/** Everything but the messages, as it was sent. */
	readonly rest: Readonly<Record<string, unknown>>;
};

/** How the judge's model `model` answers: a text, an HTTP status, or never. */
export type JudgeAnswer = (sent: Sent) => string | number | "never" | Promise<string | number | "never">;

export type StandIn = {
	readonly url: string;
	/** What the agents' models were sent, in order. */
	readonly agents: readonly Sent[];
	/** What the judge's models were sent, in order. */
	readonly judged: readonly Sent[];
	/** The judge requests that still have their connection. */
	open(): number;
	/** From now on the judge's models answer so. */
	judge(answer: JudgeAnswer): void;
	/** Requests of the agents to `model` are answered once `until` is done. */
	hold(model: string, until: Promise<void>): void;
	/** The next request of the agents that contains `mark` is answered with this script. */
	script(mark: string, code: string): void;
	/** The first request of the agents to `model` that `matches`; waits for one. */
	seen(model: string, matches?: (sent: Sent) => boolean): Promise<Sent>;
	stop(): Promise<void>;
};

/** How the questions to a small model begin: the judge's, and those of the plugin `session-title`, whose tests use this too. */
const SMALL = /^You (?:classify a task|name a coding-agent session|keep the title of)/;

type Body = { readonly model: string; readonly messages: readonly { readonly content?: unknown }[]; readonly reasoning_effort?: string };

export async function standIn(): Promise<StandIn> {
	const agents: Sent[] = [];
	const judged: Sent[] = [];
	const scripts = new Map<string, string>();
	const waiting = new Set<() => void>();
	const held = new Map<string, Promise<void>>();
	let judge: JudgeAnswer = () => '{"level":"low"}';
	let open = 0;
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const part of request) body += part;
		const { messages, ...rest } = JSON.parse(body) as Body;
		const text = messages.map(({ content }) => (typeof content === "string" ? content : (JSON.stringify(content) ?? ""))).join("\n");
		const sent: Sent = { model: rest.model, level: rest.reasoning_effort, text, rest };
		if (SMALL.test(text)) {
			judged.push(sent);
			open += 1;
			response.on("close", () => {
				open -= 1;
			});
			const answer = await judge(sent);
			if (answer === "never") return;
			if (typeof answer === "number")
				return void response.writeHead(answer, { "content-type": "application/json" }).end('{"error":{"message":"rate limit"}}');
			return says(response, sent.model, answer);
		}
		agents.push(sent);
		for (const look of [...waiting]) look();
		await held.get(sent.model);
		const mark = [...scripts.keys()].find((each) => text.includes(each));
		const code = mark && scripts.get(mark);
		if (mark !== undefined) scripts.delete(mark);
		if (code === undefined) says(response, sent.model, "ok");
		else calls(response, sent.model, code);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
		agents,
		judged,
		open: () => open,
		judge: (answer) => {
			judge = answer;
		},
		hold: (model, until) => void held.set(model, until),
		script: (mark, code) => void scripts.set(mark, code),
		seen: (model, matches = () => true) =>
			new Promise((resolve, reject) => {
				const look = () => {
					const found = agents.find((sent) => sent.model === model && matches(sent));
					if (found === undefined) return;
					waiting.delete(look);
					clearTimeout(late);
					resolve(found);
				};
				const late = setTimeout(() => {
					waiting.delete(look);
					const last = agents.at(-1);
					reject(new Error(`no such request to ${model}; the last one, to ${last?.model}, ends: ${last?.text.slice(-1500)}`));
				}, 40_000);
				waiting.add(look);
				look();
			}),
		stop: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

const says = (response: ServerResponse, model: string, content: string) =>
	stream(response, model, { role: "assistant", content }, "stop");

const calls = (response: ServerResponse, model: string, code: string) => {
	const call = { name: "codemode", arguments: JSON.stringify({ code }) };
	stream(response, model, { role: "assistant", tool_calls: [{ index: 0, id: "call-1", type: "function", function: call }] }, "tool_calls");
};

function stream(response: ServerResponse, model: string, delta: object, finish_reason: string): void {
	response.writeHead(200, { "content-type": "text/event-stream" });
	const chunk = (choice: object, more: object = {}) =>
		response.write(
			`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, ...choice }], ...more })}\n\n`,
		);
	chunk({ delta, finish_reason: null });
	chunk({ delta: {}, finish_reason }, { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } });
	response.end("data: [DONE]\n\n");
}

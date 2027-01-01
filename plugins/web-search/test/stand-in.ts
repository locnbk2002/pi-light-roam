// A stand-in for OpenAI's Responses API on this machine. It answers a request that has OpenAI's web search as the test
// says, and every other one as the model an agent runs on: first a call with the test's script, then "Done.".

import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { zstdDecompressSync } from "node:zlib";

export type Sent = {
	readonly path: string;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly body: Record<string, unknown>;
};
/** What a search answers: OpenAI's items one after another, or a refusal, or nothing at all until the connection ends. */
export type Reply =
	| { readonly items: readonly object[]; readonly ends?: "response.completed" | "response.incomplete" }
	| { readonly status: number; readonly error: object }
	| "hang"
	| "hang up";

export const page = (url: string, title: string) => ({
	type: "url_citation",
	url,
	title,
	start_index: 0,
	end_index: 1,
});
export const searched = (status = "completed") => ({
	type: "web_search_call",
	id: "ws_1",
	status,
	action: { type: "search", query: "q", sources: [{ type: "url", url: "https://found.example/" }] },
});
export const opened = (url: string) => ({
	type: "web_search_call",
	id: "ws_2",
	status: "completed",
	action: { type: "open_page", url },
});
export const says = (text: string, ...annotations: readonly object[]) => ({
	type: "message",
	id: "msg_1",
	role: "assistant",
	status: "completed",
	content: [{ type: "output_text", text, annotations }],
});

export const PARIS: Reply = {
	items: [
		searched(),
		opened("https://opened.example/a"),
		says("Paris.", page("https://paris.example/city", "Paris, the city")),
	],
};

export type StandIn = {
	readonly address: string;
	/** The searches so far. */
	readonly searches: readonly Sent[];
	/** How many of them still have their connection. */
	open(): number;
	reply(next: Reply): void;
	/** What agents that run on a model here call. */
	script(code: string): void;
	stop(): Promise<void>;
};

export async function standIn(): Promise<StandIn> {
	const searches: Sent[] = [];
	let open = 0;
	let reply: Reply = PARIS;
	let code = "";
	const server = createServer(async (request, response) => {
		// Pi tries a WebSocket for an agent's own turns first.
		if (request.method !== "POST") return void response.writeHead(426).end();
		const parts: Buffer[] = [];
		for await (const part of request) parts.push(part as Buffer);
		const bytes = Buffer.concat(parts);
		const body = JSON.parse(
			(request.headers["content-encoding"] === "zstd" ? zstdDecompressSync(bytes) : bytes).toString(),
		) as Record<string, unknown>;
		if (!JSON.stringify(body.tools ?? []).includes('"web_search"')) {
			const called = JSON.stringify(body.input).includes("function_call_output");
			return events(response, [
				called
					? says("Done.")
					: {
							type: "function_call",
							id: "fc_1",
							call_id: "call_1",
							name: "codemode",
							arguments: JSON.stringify({ code }),
							status: "completed",
						},
			]);
		}
		searches.push({ path: request.url ?? "", headers: request.headers, body });
		open += 1;
		response.on("close", () => {
			open -= 1;
		});
		if (reply === "hang") return void response.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
		if (reply === "hang up") return void request.socket.destroy();
		if ("status" in reply)
			return void response
				.writeHead(reply.status, { "content-type": "application/json" })
				.end(JSON.stringify({ error: reply.error }));
		events(response, reply.items, reply.ends);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		searches,
		open: () => open,
		reply: (next) => {
			reply = next;
		},
		script: (next) => {
			code = next;
		},
		stop: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

function events(response: ServerResponse, items: readonly object[], ends = "response.completed"): void {
	response.writeHead(200, { "content-type": "text/event-stream" });
	const send = (event: { readonly type: string } & Record<string, unknown>) =>
		response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
	send({ type: "response.created", response: { id: "resp_1" } });
	items.forEach((item, output_index) => {
		const text = (item as { content?: { text: string }[] }).content?.[0]?.text;
		send({
			type: "response.output_item.added",
			output_index,
			item: text === undefined ? item : { ...item, content: [] },
		});
		if (text !== undefined) {
			send({
				type: "response.content_part.added",
				output_index,
				content_index: 0,
				part: { type: "output_text", text: "", annotations: [] },
			});
			send({ type: "response.output_text.delta", output_index, content_index: 0, delta: text });
		}
		send({ type: "response.output_item.done", output_index, item });
	});
	const usage = {
		input_tokens: 700,
		output_tokens: 70,
		total_tokens: 770,
		input_tokens_details: { cached_tokens: 0 },
	};
	const cut =
		ends === "response.incomplete"
			? { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }
			: { status: "completed" };
	send({ type: ends, response: { id: "resp_1", ...cut, usage } });
	response.end();
}

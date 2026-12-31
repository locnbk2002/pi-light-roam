// The extension in the real CLI (RPC mode), with a config folder of its own and a model served from this process.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { readOn } from "../cli/roam-sync.ts";

const EXTENSION = fileURLToPath(new URL("../cli/roam-sync.ts", import.meta.url));
const TREE = `export default (pi) => pi.registerCommand("test-tree", { handler: (id, ctx) => ctx.navigateTree(id.trim(), {}) });`;
const CLI = join(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "cli.js");

let home: string;
let server: Server;
let pi: ChildProcess;
/** What the model was sent, a request each. */
let requests: string[];
const waiting = new Map<string, (answer: { success: boolean; data?: any; error?: string }) => void>();
let stderr = "";

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), "roam-sync-"));
	requests = [];
	stderr = "";
	server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		requests.push(body);
		response.writeHead(200, { "content-type": "text/event-stream" });
		const chunk = (delta: object, finish: string | null) =>
			response.write(
				`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
			);
		chunk({ role: "assistant", content: `Answer ${requests.length}` }, null);
		chunk({}, "stop");
		response.end("data: [DONE]\n\n");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const { port } = server.address() as AddressInfo;
	const agent = join(home, "agent");
	await mkdir(agent, { recursive: true });
	await writeFile(
		join(agent, "models.json"),
		JSON.stringify({
			providers: {
				local: {
					baseUrl: `http://127.0.0.1:${port}/v1`,
					api: "openai-completions",
					apiKey: "none",
					models: [{ id: "m" }],
				},
			},
		}),
	);
	await writeFile(join(home, "tree.ts"), TREE);
	pi = spawn(process.execPath, [CLI, "--mode", "rpc", "--provider", "local", "--model", "m", "-e", EXTENSION, "-e", join(home, "tree.ts")], {
		cwd: home,
		env: { ...process.env, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: "1", HOME: home },
		stdio: ["pipe", "pipe", "pipe"],
	});
	pi.stderr!.on("data", (data) => {
		stderr += data;
	});
	createInterface({ input: pi.stdout! }).on("line", (line) => {
		const message = JSON.parse(line);
		if (message.type === "response") waiting.get(message.id)?.(message);
	});
});

afterEach(async () => {
	if (pi.exitCode === null) {
		const gone = new Promise((done) => pi.once("exit", done));
		pi.kill();
		await gone;
	}
	server.closeAllConnections();
	server.close();
	await rm(home, { recursive: true, force: true });
});

let count = 0;
async function call(type: string, more: object = {}): Promise<any> {
	const id = `r${++count}`;
	const answer = new Promise<{ success: boolean; data?: any; error?: string }>((done) => waiting.set(id, done));
	pi.stdin!.write(`${JSON.stringify({ id, type, ...more })}\n`);
	const { success, data, error } = await answer;
	assert.ok(success, `${type}: ${error} ${stderr}`);
	return data;
}

async function eventually<T>(what: string, read: () => Promise<T | undefined | false>): Promise<T> {
	const end = Date.now() + 20_000;
	for (;;) {
		const value = await read();
		if (value !== undefined && value !== false) return value;
		if (Date.now() > end) throw new Error(`waited too long for ${what}\n${stderr}`);
		await new Promise((done) => setTimeout(done, 50));
	}
}

const texts = async (): Promise<string[]> =>
	((await call("get_messages")).messages as { role: string; content: string | { text?: string }[] }[])
		.filter(({ role }) => role !== "system")
		.map(
		({ role, content }) =>
			`${role}: ${typeof content === "string" ? content : content.map((part) => part.text ?? "").join("")}`,
	);

/** Asks the CLI and waits until its answer is in the file; answers the file. */
async function ask(message: string, answer: string): Promise<string> {
	await call("prompt", { message });
	return eventually(`"${answer}"`, async () => {
		const file: string = (await call("get_state")).sessionFile;
		return (await readFile(file, "utf8").catch(() => "")).includes(answer) && file;
	});
}

/** Writes a turn into the file, as the plugin does. */
async function roamTurn(file: string): Promise<void> {
	const last = JSON.parse((await readFile(file, "utf8")).trimEnd().split("\n").at(-1)!);
	const timestamp = new Date().toISOString();
	const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	const entries = [
		{ type: "message", id: "roam-abc-1", parentId: last.id, timestamp, message: { role: "user", content: [{ type: "text", text: "Asked in Roam" }], timestamp: 1 } },
		{ type: "message", id: "roam-abc-2", parentId: "roam-abc-1", timestamp, message: { role: "assistant", content: [{ type: "text", text: "Roam said so" }], api: "x", provider: "local", model: "m", usage, stopReason: "stop", timestamp: 2 } },
	];
	await appendFile(file, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
}

it("loads Roam's turns into an open CLI, and the next prompt goes on from them", async () => {
	const file = await ask("Hello", "Answer 1");
	await roamTurn(file);
	const all = ["user: Hello", "assistant: Answer 1", "user: Asked in Roam", "assistant: Roam said so"];
	await eventually("Roam's turn", async () => JSON.stringify(await texts()) === JSON.stringify(all));
	assert.equal(requests.length, 1, "loading them asks no model");
	await ask("Go on", "Answer 2");
	assert.match(requests[1]!, /Roam said so/);
	assert.deepEqual(await texts(), [...all, "user: Go on", "assistant: Answer 2"]);
	assert.equal((await readdir(dirname(file))).length, 1);
});

it("sends a prompt typed before it noticed Roam's turn once, after that turn", async () => {
	const file = await ask("Hello", "Answer 1");
	await roamTurn(file);
	await ask("Right away", "Answer 2");
	assert.match(requests[1]!, /Roam said so/);
	assert.deepEqual(await texts(), [
		"user: Hello",
		"assistant: Answer 1",
		"user: Asked in Roam",
		"assistant: Roam said so",
		"user: Right away",
		"assistant: Answer 2",
	]);
	assert.equal(requests.length, 2);
});

it("tells the file when /tree leaves a branch", async () => {
	const file = await ask("Hello", "Answer 1");
	const first = JSON.parse((await readFile(file, "utf8")).trimEnd().split("\n").at(-1)!).id;
	await ask("More", "Answer 2");
	const left = JSON.parse((await readFile(file, "utf8")).trimEnd().split("\n").at(-1)!).id;
	await call("prompt", { message: `/test-tree ${first}` });
	const move = await eventually("the move", async () => {
		const last = JSON.parse((await readFile(file, "utf8")).trimEnd().split("\n").at(-1)!);
		return last.customType === "locbt.cli-sync.tree" && last;
	});
	assert.deepEqual([move.parentId, move.data], [first, { from: left }]);
});

it("reads whole lines only, and a line written in two parts once it is whole", async () => {
	const file = join(home, "part.jsonl");
	const line = `${JSON.stringify({ type: "message", id: "roam-abc-1" })}\n`;
	await writeFile(file, `{"id":"a"}\n${line.slice(0, 20)}`);
	const first = readOn(file, 0, () => false);
	assert.deepEqual(first, { roam: false, end: 11 });
	await appendFile(file, line.slice(20));
	assert.equal(readOn(file, first.end, () => false).roam, true);
	assert.deepEqual(readOn(file, first.end, () => true), { roam: false, end: 11 + line.length });
	// Roam's first line is whole, its second isn't: opening the file now would break that one.
	await appendFile(file, line.slice(0, 20));
	assert.deepEqual(readOn(file, first.end, () => false), { roam: false, end: first.end });
});

it("leaves a CLI that answers once alone", async () => {
	const file = await ask("Hello", "Answer 1");
	const late = join(home, "late.ts");
	// Roam's turn lands between the CLI's start and its prompt.
	await writeFile(
		late,
		`import { appendFileSync } from "node:fs";
export default (pi) => pi.on("session_start", (_e, ctx) => {
	appendFileSync(ctx.sessionManager.getSessionFile(), JSON.stringify({ type: "message", id: "roam-abc-1", parentId: ctx.sessionManager.getLeafId(), timestamp: new Date().toISOString(), message: { role: "user", content: "Asked in Roam", timestamp: 1 } }) + "\\n");
});`,
	);
	const args = [CLI, "-p", "--session", file, "--provider", "local", "--model", "m", "-e", late, "-e", EXTENSION, "Now?"];
	const env = { ...process.env, PI_CODING_AGENT_DIR: join(home, "agent"), PI_OFFLINE: "1", HOME: home };
	const once = spawn(process.execPath, args, { cwd: home, env, stdio: ["ignore", "pipe", "inherit"] });
	let out = "";
	once.stdout.on("data", (data) => {
		out += data;
	});
	assert.equal(await new Promise((done) => once.once("exit", done)), 0);
	assert.match(out, /Answer 2/);
	assert.doesNotMatch(out, /Answer 1/);
});

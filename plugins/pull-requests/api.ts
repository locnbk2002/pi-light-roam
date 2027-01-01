// The hosts' APIs through `gh api` and `glab api`, and how their answers are read. An answer is anyone's data: what is not
// of the kind expected counts as missing.

import { type Context, type EpochMs, epochOf } from "@earendil-works/pi-roam/v1";
import { type Account, BODY_MAX, type Note } from "./contract.ts";
import { messages } from "./messages.ts";
import { firstLine, type Machine, NO_ACCOUNT, type Output, REQUEST_MAX, refusal } from "./run.ts";

export type Json = { readonly [key: string]: unknown };

/** A host said no. `status` is that of HTTP, 0 when there was none. */
export class HostError extends Error {
	readonly status: number;
	constructor(status: number, words: string) {
		super(words);
		this.status = status;
	}
}

/** One account's way to its host. */
export class Api {
	readonly account: Account;
	readonly #machine: Machine;
	readonly #context: Context;

	constructor(machine: Machine, account: Account, context: Context) {
		this.#machine = machine;
		this.account = account;
		this.#context = context;
	}

	/** Asks the REST API at `path`. */
	async rest(method: "GET" | "POST" | "PUT", path: string, body?: Json): Promise<unknown> {
		const output = await this.#send([path, "--method", method], body);
		if (output.code !== 0) throw failure(output);
		return output.text.trim() === "" ? undefined : parsed(output.text);
	}

	/** As `rest`, without an answer where the host has no such thing or does not show it. */
	async maybe(path: string): Promise<unknown> {
		try {
			return await this.rest("GET", path);
		} catch (error) {
			if (error instanceof HostError && (error.status === 404 || error.status === 403)) return undefined;
			throw error;
		}
	}

	/**
	 * Refuses when the host's program is signed in as another one by now. `glab` has one account for a host and can't be told
	 * which, so this comes right before each write; `gh` is always told.
	 */
	async same(): Promise<void> {
		if (this.account.provider !== "gitlab") return;
		if (record(await this.rest("GET", "user")).username !== this.account.login) throw new HostError(412, "");
	}

	/** The last `most` bytes of the text at `path`. */
	async tail(path: string, most: number): Promise<string> {
		// A log has escape sequences, which `gh` holds back unless told; older ones don't know the option.
		const raw = this.account.provider === "github" ? ["--allow-escape-sequences"] : [];
		let output = await this.#send([path, ...raw], undefined, most);
		if (output.code !== 0 && /unknown flag/.test(output.error)) output = await this.#send([path], undefined, most);
		if (output.code !== 0) throw failure(output);
		return output.text;
	}

	/** Asks the GraphQL API. What it could not find is missing in the answer. */
	async graph(query: string, variables: Json): Promise<Json> {
		const output = await this.#send(["graphql"], { query, variables });
		if (!output.text.trim().startsWith("{")) throw failure(output);
		const answer = record(parsed(output.text));
		const other = list(answer.errors)
			.map(record)
			.find((error) => error.type !== "NOT_FOUND");
		if (other !== undefined) throw new HostError(other.type === "RATE_LIMITED" ? 429 : 0, string(other.message));
		if (typeof answer.data !== "object" || answer.data === null) throw failure(output);
		return record(answer.data);
	}

	#send(args: readonly string[], body: Json | undefined, most = 0): Promise<Output> {
		const { provider, host, login } = this.account;
		const all = ["api", ...args, "--hostname", host];
		if (body !== undefined) all.push("--input", "-");
		const request = body === undefined ? "" : JSON.stringify(body);
		if (Buffer.byteLength(request) > REQUEST_MAX) throw new HostError(413, "");
		const program = provider === "github" ? "gh" : "glab";
		const at = { host, account: provider === "github" ? login : "" };
		return this.#machine.send(program, at, all, request, this.#context, most);
	}
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new HostError(0, "the answer is no JSON");
	}
}

/** Why `output` is a failure. The program ends with a line such as `gh: Not Found (HTTP 404)`. */
function failure({ code, text, error }: Output): HostError {
	if (code === NO_ACCOUNT) return new HostError(401, firstLine(error));
	const status = Number(/\(HTTP (\d{3})\)/.exec(error)?.[1] ?? 0);
	// The host's own words say more than that line: what it does not accept in a new pull request, for one.
	let said: readonly string[] = [];
	try {
		const body = record(JSON.parse(text));
		const errors = list(body.errors).map((each) => string(each) || string(record(each).message));
		said = [...(Array.isArray(body.message) ? body.message : [body.message]).map(string), ...errors].filter(Boolean);
	} catch {
		// The line has to do.
	}
	return new HostError(status, said.join(": ") || firstLine(error).replace(/^(?:gh|glab): /, ""));
}

/** `error` as the person is told of it; what no host said stays as it is. */
export function told(error: unknown, { host, login }: Pick<Account, "host" | "login">): unknown {
	if (!(error instanceof HostError)) return error;
	const { status, message } = error;
	if (status === 401) return refusal(messages.message("signedOut", host));
	if (status === 404) return refusal(messages.message("notThere", login));
	if (status === 409) return refusal(messages.message("changed", message));
	if (status === 412) return refusal(messages.message("otherAccount", host, login));
	if (status === 413) return refusal(messages.message("tooLong"));
	if (status === 429 || /rate limit/i.test(message)) return refusal(messages.message("tooOften", host));
	return refusal(messages.message("hostSays", host, message || String(status)));
}

/** `value` as an object; empty when it is none. */
export function record(value: unknown): Json {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

/** The object below `value` along `path`. */
export function below(value: unknown, ...path: readonly string[]): Json {
	return path.reduce((at, key) => record(at[key]), record(value));
}

export function list(value: unknown): readonly unknown[] {
	return Array.isArray(value) ? value : [];
}

/** The objects in GraphQL's `{ nodes }`. */
export function nodes(value: unknown): readonly Json[] {
	return list(record(value).nodes).map(record);
}

export function string(value: unknown): string {
	return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

export function count(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function time(value: unknown): EpochMs {
	const at = Date.parse(string(value));
	return epochOf(Number.isNaN(at) ? 0 : at);
}

/** An address to open: only one of the web. */
export function link(value: unknown): string {
	const url = URL.parse(string(value));
	// As the browser writes it, so nothing but an address is in it.
	return url !== null && /^https?:$/.test(url.protocol) && url.username === "" ? url.href : "";
}

/** A text no longer than a comment may be here. */
export function short(value: unknown): { readonly body: string; readonly cut: boolean } {
	const text = string(value);
	return { body: text.slice(0, BODY_MAX), cut: text.length > BODY_MAX };
}

/** Comments in the order they were made. */
export function inTime(notes: readonly Note[]): Note[] {
	return [...notes].sort((one, other) => one.at - other.at);
}

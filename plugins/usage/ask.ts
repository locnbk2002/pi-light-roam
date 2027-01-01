// The question to a provider. A sign-in goes to the one address of the provider it belongs to, follows no redirect, and
// is kept nowhere. Of a failure only its kind is told, never the provider's words, which may repeat the request.

import { chatgptAccountOf, chatgptSaid, claudeSaid, failureOf, type Outcome, type Said } from "./readings.ts";

type Question = {
	readonly url: string;
	readonly headers: (token: string) => Readonly<Record<string, string>> | undefined;
	readonly said: (body: unknown) => Said | undefined;
};

const QUESTIONS: Readonly<Record<"claude" | "chatgpt", Question>> = {
	claude: {
		url: "https://api.anthropic.com/api/oauth/usage",
		headers: () => ({ "anthropic-beta": "oauth-2025-04-20" }),
		said: claudeSaid,
	},
	chatgpt: {
		url: "https://chatgpt.com/backend-api/wham/usage",
		// Without the account the numbers of a free one come back.
		headers: (token) => {
			const account = chatgptAccountOf(token);
			return account === undefined ? undefined : { "chatgpt-account-id": account };
		},
		said: chatgptSaid,
	},
};

/** Asks `service` for the usage of the account that `token` signs in. */
export async function ask(service: "claude" | "chatgpt", token: string, signal: AbortSignal): Promise<Outcome> {
	const { url, headers, said } = QUESTIONS[service];
	const more = headers(token);
	if (more === undefined) return { kind: "failed", why: "sign-in" };
	let body: unknown;
	try {
		const response = await fetch(url, {
			headers: { ...more, authorization: `Bearer ${token}`, accept: "application/json" },
			redirect: "error",
			signal,
		});
		if (!response.ok) {
			await response.body?.cancel();
			return failureOf(response.status, response.headers.get("retry-after"), Date.now());
		}
		body = await response.json();
	} catch (error) {
		return { kind: "failed", why: error instanceof SyntaxError ? "unreadable" : "unreachable" };
	}
	const answer = said(body);
	if (answer === undefined) return { kind: "failed", why: "unreadable" };
	return answer.windows.length === 0 && !answer.limitReached ? { kind: "no-usage" } : { kind: "read", said: answer };
}

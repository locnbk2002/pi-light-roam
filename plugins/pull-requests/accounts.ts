// Which hosts and accounts `gh` and `glab` are signed in with on a machine. Neither command shows a token.

import { checkValue, type Context } from "@earendil-works/pi-roam/v1";
import { list, record, string } from "./api.ts";
import { type Account, HostName, Login } from "./contract.ts";
import type { Machine } from "./run.ts";

/** The accounts of a machine; of several on one host, the one `gh` uses itself first. */
export async function accountsOn(machine: Machine, context: Context): Promise<readonly Account[]> {
	const [github, gitlab] = await Promise.all([ofGh(machine, context), ofGlab(machine, context)]);
	return [...github, ...gitlab];
}

/** An account as a program told it; none when its names are no names. */
function account(provider: Account["provider"], host: unknown, login: unknown): Account[] {
	const named = { provider, host: string(host).toLowerCase(), login: string(login) };
	if (checkValue(HostName, named.host) !== undefined || checkValue(Login, named.login) !== undefined) return [];
	return [named];
}

async function ofGh(machine: Machine, context: Context): Promise<readonly Account[]> {
	if (!machine.has("gh")) return [];
	const { text } = await machine.run("gh", ["auth", "status", "--json", "hosts"], context);
	return Object.entries(record(record(parsed(text)).hosts)).flatMap(([host, entries]) => {
		const good = list(entries)
			.map(record)
			.filter((entry) => entry.state !== "error");
		const first = [...good.filter((entry) => entry.active === true), ...good.filter((entry) => entry.active !== true)];
		return first.flatMap((entry) => account("github", host, entry.login));
	});
}

async function ofGlab(machine: Machine, context: Context): Promise<readonly Account[]> {
	if (!machine.has("glab")) return [];
	// It ends with a failure when one host of several can't be reached, and still tells of the others.
	const { text } = await machine.run("glab", ["auth", "status", "--all", "--output", "json"], context);
	return list(record(parsed(text)).hosts)
		.map(record)
		.filter((entry) => entry.state === "success")
		.flatMap((entry) => account("gitlab", entry.host, entry.user));
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

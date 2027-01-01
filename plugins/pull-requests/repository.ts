// What a folder's repository says about its branch and where it came from. All of it is the repository's word: names are
// checked before anything is asked with them.

import { checkValue, type Context, type FolderPath } from "@earendil-works/pi-roam/v1";
import { HostName, REPOSITORIES_MAX, RepoName, type Repository } from "./contract.ts";
import { messages } from "./messages.ts";
import { firstLine, type Machine, refusal } from "./run.ts";

/** A repository on a host, as a remote's address names it. */
export type Place = { readonly host: string; readonly repo: string; readonly ssh: boolean };

export type Checkout = {
	/** Empty for a detached HEAD. */
	readonly branch: string;
	/** HEAD's commit and the first line of its message; empty before the first one. */
	readonly head: string;
	readonly subject: string;
	/** The remotes, the one the branch belongs to first, then `origin`. */
	readonly remotes: readonly Place[];
	/** What the branch follows on that first remote, such as `refs/heads/main`; empty without. */
	readonly follows: string;
};

/** The repositories around and below `folder`, the one whose HEAD moved last first. */
export async function repositoriesIn(machine: Machine, folder: FolderPath, context: Context) {
	// One more than are listed, to know that there are more.
	const parts = await machine.repositories(folder, REPOSITORIES_MAX + 1, context);
	const found = new Map<string, Repository & { readonly moved: number }>();
	for (let at = 0; at + 2 < parts.length; at += 3) {
		const [root, branch, moved] = [parts[at]!, parts[at + 1]!, parts[at + 2]!];
		if (root === "") continue;
		const name = root.startsWith(`${folder}/`) ? root.slice(folder.length + 1) : root.slice(root.lastIndexOf("/") + 1);
		found.set(root, { root, name, branch, moved: Number(/@\{(\d+)\}/.exec(moved)?.[1] ?? 0) });
	}
	const sorted = [...found.values()].sort((one, other) => other.moved - one.moved);
	return {
		repositories: sorted.slice(0, REPOSITORIES_MAX).map(({ root, name, branch }) => ({ root, name, branch })),
		cut: sorted.length > REPOSITORIES_MAX,
	};
}

/** The repository that holds `folder`; none outside any. */
export async function checkoutIn(
	machine: Machine,
	folder: FolderPath,
	context: Context,
): Promise<Checkout | undefined> {
	const git = (...args: string[]) => machine.git(folder, args, context);
	const at = await git("symbolic-ref", "--quiet", "HEAD");
	if (/not a git repository/.test(at.error)) return undefined;
	if (at.code > 1) throw refusal(messages.message("failed", firstLine(at.error)));
	const branch = at.code === 0 ? at.text.trim().replace(/^refs\/heads\//, "") : "";
	const [commit, remotes, settings] = await Promise.all([
		git("log", "-1", "--no-color", "--format=%H%n%s"),
		// Unlike the configuration, this has the person's own short forms of addresses spelled out.
		machine.addresses(folder, ["remote", "--verbose"], context),
		machine.addresses(folder, ["config", "--null", "--get-regexp", "^branch\\."], context),
	]);
	const [head = "", subject = ""] = commit.code === 0 ? commit.text.split("\n") : [];
	const setting = (name: string) => {
		const key = `branch.${branch}.${name}\n`;
		const found = settings.text.split("\0").findLast((line) => line.startsWith(key));
		return found === undefined ? "" : found.slice(key.length);
	};
	const own = setting("remote");
	const named = new Map<string, Place>();
	for (const line of remotes.text.split("\n")) {
		const found = /^([^\t]+)\t(.+) \(fetch\)/.exec(line);
		const place = found === null ? undefined : placeOf(found[2]!);
		if (place !== undefined) named.set(found![1]!, place);
	}
	// A branch checked out of a fork may follow an address without a remote.
	const first = named.get(own) ?? placeOf(own);
	const places = [first, named.get("origin"), ...named.values()].filter((place) => place !== undefined);
	const unique = new Map(places.map((place) => [`${place.host}/${place.repo}`.toLowerCase(), place]));
	return {
		branch,
		head,
		subject: subject.trim(),
		remotes: [...unique.values()],
		follows: first === undefined ? "" : setting("merge"),
	};
}

/** The repository an address leads to; none for a folder or a name that can't be one. */
export function placeOf(address: string): Place | undefined {
	const url = /^(https?|ssh|git\+ssh):\/\/(?:[^@/]*@)?([^/:]+)(:\d+)?\/(.+)$/i.exec(address);
	const short = /^(?:[^@/:]+@)?([^/:]+):(?!\/\/)(.+)$/.exec(address);
	const ssh = url === null || !/^http/i.test(url[1]!);
	// The port of SSH is not that of the host's API.
	const host = url === null ? short?.[1] : `${url[2]}${ssh ? "" : (url[3] ?? "")}`;
	const path = url === null ? short?.[2] : url[4];
	if (host === undefined || path === undefined) return undefined;
	const place = { host: host.toLowerCase(), repo: path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, ""), ssh };
	const wrong = checkValue(HostName, place.host) ?? checkValue(RepoName, place.repo);
	return wrong === undefined ? place : undefined;
}

/** SSH's other way in, for networks that close its port. */
const SAME: Readonly<Record<string, string>> = { "ssh.github.com": "github.com", "altssh.gitlab.com": "gitlab.com" };

/** `place` with the host's real name when its own is one the person gave it in their SSH settings. */
export async function resolved(
	machine: Machine,
	place: Place,
	known: (host: string) => boolean,
	context: Context,
): Promise<Place> {
	const as = (host: string) => ({ ...place, host: SAME[host] ?? host });
	if (known(as(place.host).host) || !place.ssh || !machine.has("ssh")) return as(place.host);
	// Only tells what the settings say; it connects to nothing.
	const { text } = await machine.run("ssh", ["-G", "--", place.host], context);
	const host = /^hostname (.+)$/m.exec(text)?.[1]?.toLowerCase();
	return host === undefined || checkValue(HostName, host) !== undefined ? place : as(host);
}

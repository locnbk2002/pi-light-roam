// What the pane's tests do in the server's process: sessions in real repositories, and commits made beside the page.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { inFolder, longHistory, repository } from "./repos.ts";
import { sessionIn } from "./world.ts";

const at = (name: string) => join(caseServer().home, name);

async function session(name: string): Promise<SessionId> {
	return (await sessionIn(caseServer(), at(name))).session;
}

/** A session in a repository with a merge, a tag, a remote branch, a stash and uncommitted changes. */
export async function workSession() {
	const repo = repository(at("work"));
	const base = repo.commit("Base", { "src/app.ts": "one\ntwo\nthree\n" });
	repo.git("checkout", "--quiet", "-b", "feature/login");
	const side = repo.commit("Add the login\n\nIt asks for a <b>name</b>.", { "login.ts": "<i>login</i>\n" });
	repo.git("checkout", "--quiet", "main");
	repo.commit("Change two", { "src/app.ts": "one\nTWO\nthree\n" });
	repo.git("tag", "v1");
	repo.git("update-ref", "refs/remotes/origin/main", base);
	repo.git("merge", "--quiet", "--no-ff", "-m", "Merge the login", "feature/login");
	const merge = repo.git("rev-parse", "HEAD");
	repo.write({ "src/app.ts": "stashed\n" });
	repo.git("stash", "push", "--quiet", "-m", "for later");
	repo.write({ "src/app.ts": "one\nTWO\nthree\nfour\n" });
	return { session: await session("work"), base, side, merge };
}

/** A session in a repository with `count` commits in one line. */
export async function longSession(count: number) {
	longHistory(repository(at("long")), count);
	return { session: await session("long") };
}

/** A session in a folder with two repositories, the second one with a worktree elsewhere. */
export async function severalSession() {
	repository(at("several/one")).commit("In one");
	const two = repository(at("several/two"));
	two.commit("In two");
	two.git("worktree", "add", "--quiet", "-b", "tree", at("tree"));
	inFolder(at("tree")).commit("In the tree");
	return { session: await session("several") };
}

/** A session in an empty repository, or in a folder without one. */
export async function emptySession(name: "empty" | "plain") {
	if (name === "empty") repository(at(name));
	else mkdirSync(at(name));
	return { session: await session(name) };
}

/** Commits in the repository `name`, as an agent or a terminal does; answers the hash. */
export async function commitIn(name: string, message: string): Promise<string> {
	return inFolder(at(name)).commit(message);
}

/** The repository's folder on the device. */
export async function folderOf(name: string): Promise<string> {
	return at(name);
}

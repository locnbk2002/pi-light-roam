// What the pane's tests do in the server's process: sessions in real repositories, and commits made beside the page.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { inFolder, longHistory, repository } from "./repos.ts";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { sessionIn } from "./world.ts";

const at = (name: string) => join(caseServer().home, name);

async function session(name: string, within?: WorkspaceId): Promise<SessionId> {
	return (await sessionIn(caseServer(), at(name), null, within)).session;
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

/** A session of workspace `within` in a repository with an uncommitted change. */
export async function sharedSession(within: WorkspaceId) {
	const repo = repository(at("shared"));
	const hash = repo.commit("Words for the team", { "notes.txt": "one\n" });
	repo.write({ "notes.txt": "two\n" });
	return { session: await session("shared", within), hash };
}

/** Puts the history of the repository `name` where its session does not reach. */
export async function moveHistory(name: string): Promise<void> {
	const own = inFolder(at(name)).git("rev-parse", "--absolute-git-dir");
	renameSync(own, at("elsewhere"));
	writeFileSync(own, `gitdir: ${at("elsewhere")}\n`);
}

/** A session in a repository whose texts hold characters nobody can see. */
export async function unseenSession() {
	const repo = repository(at("un\u202Eseen/one\u200B"));
	repository(at("un\u202Eseen/two")).commit("Two");
	const message = "Safe \u202Etxt.exe\n\nReally\u200B safe \u{1F469}\u200D\u{1F4BB}";
	const hash = repo.commit(message, { "a\u202Eb": "x\u2066y\ttab\n" });
	repo.git("branch", "ma\u200Bin");
	return { session: await session("un\u202Eseen"), hash };
}

/** A session in a repository with `count` branches side by side. */
export async function wideSession(count: number) {
	const repo = repository(at("wide"));
	const base = repo.commit("Base");
	for (let each = 1; each <= count; each++) {
		repo.git("checkout", "--quiet", "-b", `b${each}`, base);
		repo.commit(`On ${each}`);
	}
	return { session: await session("wide") };
}

/** Writes `text` into the file `path` of the repository `name`. */
export async function writeIn(name: string, path: string, text: string): Promise<void> {
	inFolder(at(name)).write({ [path]: text });
}

const { exec } = NodeExecutionEnv.prototype;

/** From now on the repository `name` gets a commit before each time the server reads its branches, or no longer. */
export async function keepMoving(name: string, on: boolean): Promise<void> {
	const repo = inFolder(at(name));
	NodeExecutionEnv.prototype.exec = !on
		? exec
		: function (this: NodeExecutionEnv, command, options, context) {
				if (command.includes("for-each-ref")) repo.git("commit", "--quiet", "--allow-empty", "-m", "Another one");
				return exec.call(this, command, options, context);
			};
}

/** Runs Git in the repository `name`. */
export async function gitIn(name: string, ...args: string[]): Promise<string> {
	return inFolder(at(name)).git(...args);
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

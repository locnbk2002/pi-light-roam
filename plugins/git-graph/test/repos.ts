// Real repositories for the tests, made with Git itself. Every commit is a minute after the one before, so their order
// is the same on every machine.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const START = Date.UTC(2026, 0, 1) / 1000;

export type Repo = {
	readonly folder: string;
	/** Runs `git <args>` in the repository; answers what it printed, trimmed. */
	git(...args: string[]): string;
	/** Runs `git <args>` with `input`. */
	feed(input: string, ...args: string[]): string;
	/** Writes the files, by path. */
	write(files: Readonly<Record<string, string>>): void;
	/** Commits everything, after writing `files`; answers the commit's hash. */
	commit(message: string, files?: Readonly<Record<string, string>>): string;
};

let minutes = 0;

/** A new repository in `folder`, on branch `main`, without a commit. */
export function repository(folder: string): Repo {
	mkdirSync(folder, { recursive: true });
	const repo = inFolder(folder);
	repo.git("init", "--quiet", "--initial-branch=main");
	return repo;
}

/** The repository or worktree that is in `folder` already. */
export function inFolder(folder: string): Repo {
	const run = (args: readonly string[], input?: string) => {
		const date = `${START + minutes++ * 60} +0000`;
		return execFileSync("git", [...args], {
			cwd: folder,
			encoding: "utf8",
			input: input ?? "",
			stdio: ["pipe", "pipe", "pipe"],
			env: {
				PATH: process.env.PATH,
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_AUTHOR_NAME: "Ada",
				GIT_AUTHOR_EMAIL: "ada@example.com",
				GIT_COMMITTER_NAME: "Ada",
				GIT_COMMITTER_EMAIL: "ada@example.com",
				GIT_AUTHOR_DATE: date,
				GIT_COMMITTER_DATE: date,
			},
		}).trim();
	};
	const write: Repo["write"] = (files) => {
		for (const [path, text] of Object.entries(files)) {
			mkdirSync(dirname(join(folder, path)), { recursive: true });
			writeFileSync(join(folder, path), text);
		}
	};
	return {
		folder,
		git: (...args) => run(args),
		feed: (input, ...args) => run(args, input),
		write,
		commit: (message, files = {}) => {
			write(files);
			run(["add", "--all"]);
			run(["commit", "--quiet", "--allow-empty", "-m", message]);
			return run(["rev-parse", "HEAD"]);
		},
	};
}

/** Puts `count` commits in one line on `main`, each saying its number from 1 on, and checks the last one out. */
export function longHistory(repo: Repo, count: number): void {
	const commits = Array.from({ length: count }, (_, at) => {
		const message = `Commit ${at + 1}`;
		const who = `Ada <ada@example.com> ${START + at * 60} +0000`;
		return `commit refs/heads/main\ncommitter ${who}\ndata ${message.length}\n${message}\n`;
	});
	repo.feed(commits.join("\n"), "fast-import", "--quiet");
	repo.git("reset", "--hard", "--quiet");
}

// Runs Git on a session's machine to read a repository nobody trusts: its configuration may name programs, and Git
// would run them.
//
// Every command runs without a shell, a pager, prompts, hooks, a file system monitor, optional locks (an agent's own
// Git never waits for a look at the graph) or fetching what a partial clone lacks. Commands that show diffs add
// `DIFF_FLAGS`. Commands that read files of the work tree run through `runOnFiles`: Git would run a filter driver's
// program on them. Output and time are bounded.

import { type Context, invalid, type MessageData, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { messages } from "./messages.ts";

/** What a command printed. `cut`: it was stopped at its limit. */
export type Output = { readonly code: number; readonly text: string; readonly error: string; readonly cut: boolean };

/** How long a command may take, in seconds. */
const TIMEOUT = 15;

/** How much of a failure's words is kept. */
const ERROR_MAX = 4096;

const ENV: Record<string, string> = {
	GIT_OPTIONAL_LOCKS: "0",
	GIT_TERMINAL_PROMPT: "0",
	GIT_CONFIG_NOSYSTEM: "1",
	// A partial clone would fetch a missing object with programs its configuration names. Older Git does not know the
	// first of these; the second allows it no protocol at all.
	GIT_NO_LAZY_FETCH: "1",
	GIT_ALLOW_PROTOCOL: "",
	// Failures are recognised by their English words.
	LC_ALL: "C",
};

const OPTIONS = [
	"--no-pager",
	"--no-optional-locks",
	"--literal-pathspecs",
	...[
		"core.fsmonitor=false",
		"core.hooksPath=/dev/null",
		"core.quotePath=false",
		// `git diff` would take the index's lock and write it, optional or not.
		"diff.autoRefreshIndex=false",
		"diff.relative=false",
		"diff.interHunkContext=0",
		"color.ui=false",
	].flatMap((setting) => ["-c", setting]),
];

/**
 * What every diff needs: no program of the configuration, and one form whatever it says. A submodule shows as its
 * commit; looking inside would run Git there, without the settings above.
 */
export const DIFF_FLAGS = [
	"--no-ext-diff",
	"--no-textconv",
	"--no-color",
	"--submodule=short",
	"--ignore-submodules=dirty",
	"--src-prefix=a/",
	"--dst-prefix=b/",
	"-O/dev/null",
	"-M",
];

/** A filter driver that no repository has, set to see whether this Git takes settings from the environment. */
const PROBE = "filter.locbt-git-graph-probe.clean";

/** Git in one folder, for one call from the page. */
export class Git {
	readonly #env: ExecutionEnv;
	readonly #folder: string;
	readonly #context: Context;
	#filters: Promise<Record<string, string>> | undefined;

	constructor(env: ExecutionEnv, folder: string, context: Context) {
		this.#env = env;
		this.#folder = folder;
		this.#context = context;
	}

	/** Runs `git <args>`, its output kept to `limit` characters. */
	run(args: readonly string[], limit: number): Promise<Output> {
		return this.#run(args, limit, ENV);
	}

	/** As `run`, refused with Git's own words when it fails. */
	async must(args: readonly string[], limit: number): Promise<Output> {
		return succeeded(await this.run(args, limit));
	}

	/** As `run`, for a command that reads files of the work tree. */
	async runOnFiles(args: readonly string[], limit: number): Promise<Output> {
		this.#filters ??= this.#withoutFilters();
		return this.#run(args, limit, { ...ENV, ...(await this.#filters) });
	}

	/** As `runOnFiles`, refused with Git's own words when it fails. */
	async mustOnFiles(args: readonly string[], limit: number): Promise<Output> {
		return succeeded(await this.runOnFiles(args, limit));
	}

	/**
	 * Settings that empty every filter driver the configuration names. They go through the environment: `-c` splits at
	 * the first `=`, so a driver with one in its name would escape it. Git before 2.31 ignores them there, and then no
	 * file of the work tree is read at all.
	 */
	async #withoutFilters(): Promise<Record<string, string>> {
		const asked = await this.#run(["config", "--null", "--name-only", "--get-regexp", "^filter\\."], 256 * 1024, {
			...ENV,
			...settings([[PROBE, ""]]),
		});
		if (asked.cut) throw refusal(messages.message("tooManyFilters"));
		const names = asked.text.split("\0");
		if (!names.includes(PROBE)) throw refusal(messages.message("gitTooOld"));
		const drivers = new Set<string>();
		for (const name of names) {
			// A driver's name may hold anything but a line break: also dots and `=`.
			const driver = /^filter\.(.+)\.[^.]+$/.exec(name)?.[1];
			if (driver !== undefined) drivers.add(driver);
		}
		return settings(
			[...drivers].flatMap((driver): [string, string][] => [
				[`filter.${driver}.clean`, ""],
				[`filter.${driver}.smudge`, ""],
				[`filter.${driver}.process`, ""],
				[`filter.${driver}.required`, "false"],
			]),
		);
	}

	async #run(args: readonly string[], limit: number, env: Record<string, string>): Promise<Output> {
		const run = withCancel(this.#context);
		let text = "";
		let error = "";
		let cut = false;
		const result = await this.#env.exec(
			["git", ...OPTIONS, ...args],
			{
				cwd: this.#folder,
				env,
				timeout: TIMEOUT,
				onOutput: (part, _context, { stream }) => {
					if (stream === "stderr") {
						if (error.length < ERROR_MAX) error += part.slice(0, ERROR_MAX);
						return;
					}
					if (cut) return;
					text += part;
					if (text.length <= limit) return;
					text = text.slice(0, limit);
					cut = true;
					run.cancel(new Error("git-graph: enough output"));
				},
			},
			run.context,
		);
		if (cut) return { code: 0, text, error: "", cut };
		if (result.ok) return { code: result.value.exitCode, text, error, cut };
		this.#context.abortSignal?.throwIfAborted();
		if (result.error.code === "timeout") throw refusal(messages.message("tooSlow", TIMEOUT));
		if (result.error.code === "spawn_error") throw refusal(messages.message("noGit"));
		throw refusal(messages.message("failed", result.error.message));
	}
}

function succeeded(output: Output): Output {
	if (output.code !== 0) throw refusal(messages.message("failed", firstLine(output.error)));
	return output;
}

/** The first line of what Git said about a failure. */
export function firstLine(error: string): string {
	return error.trim().split("\n")[0] ?? "";
}

/** `pairs` of a setting and its value, as the environment tells them to Git. */
function settings(pairs: readonly (readonly [string, string])[]): Record<string, string> {
	const env: Record<string, string> = { GIT_CONFIG_COUNT: String(pairs.length) };
	for (const [at, [key, value]] of pairs.entries()) {
		env[`GIT_CONFIG_KEY_${at}`] = key;
		env[`GIT_CONFIG_VALUE_${at}`] = value;
	}
	return env;
}

/** A refusal the page shows in the words of `message`. */
export function refusal(message: MessageData) {
	return invalid("args", `git-graph: ${message.key}`, { message });
}

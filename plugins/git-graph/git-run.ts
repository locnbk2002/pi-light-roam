// Runs Git on a session's machine to read a repository nobody trusts: its configuration may name programs, and Git
// would run them.
//
// Every command runs without a shell, a pager, prompts, hooks, a file system monitor, optional locks (an agent's own
// Git never waits for a look at the graph) or fetching what a partial clone lacks. None inherits an environment,
// because Git takes settings, programs and other repositories from there too. Commands that show diffs add
// `DIFF_FLAGS`. One thing no setting can switch off: a filter's program, which Git runs on files of the work tree. So
// commands that read those run only as `snapshot.ts` sets them up, away from the repository's configuration. Output
// and time are bounded.

import { type Context, invalid, type MessageData, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { messages } from "./messages.ts";

/** What a command printed. `cut`: it was stopped at its limit. */
export type Output = { readonly code: number; readonly text: string; readonly error: string; readonly cut: boolean };

/** A machine as its commands need it. */
export type Host = {
	readonly env: ExecutionEnv;
	/** Where Git is found, and the person's own settings: all a command gets of the machine's environment. */
	readonly around: Readonly<Record<string, string>>;
	/** A folder for the server's own Git folders that no other account can look into. */
	readonly scratch: string;
};

/** Asks for what `Host` has, and makes the folder. The one command that inherits the machine's environment. */
const ASK = `umask 077
scratch="\${XDG_CACHE_HOME:-$HOME/.cache}/pi-git-graph"
mkdir -p "$scratch" && chmod 700 "$scratch" && printf '%s\\0' "$PATH" "$HOME" "$XDG_CONFIG_HOME" "$scratch"`;

/** The machine behind `env`. */
export async function hostOf(env: ExecutionEnv, context: Context): Promise<Host> {
	let text = "";
	let error = "";
	const onOutput = (part: string, _context: Context, { stream }: { readonly stream: string }) => {
		if (stream === "stdout") text += part;
		else error += part;
	};
	const asked = await env.exec(["sh", "-c", ASK], { timeout: TIMEOUT, onOutput }, context);
	context.abortSignal?.throwIfAborted();
	const [path, home, settings, scratch] = text.split("\0");
	if (!asked.ok || scratch === undefined) throw refusal(messages.message("failed", firstLine(error)));
	return {
		env,
		around: {
			// A place relative to where a command runs would be one in the repository.
			PATH: path!.split(":").filter((each) => each.startsWith("/")).join(":"),
			HOME: home!,
			...(settings === "" ? {} : { XDG_CONFIG_HOME: settings! }),
		},
		scratch,
	};
}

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
	// The history as it was committed, the same for every command.
	GIT_NO_REPLACE_OBJECTS: "1",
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

/** What a `Git` adds to each command: variables of its environment, and options before its name. */
type Setup = { readonly env: Readonly<Record<string, string>>; readonly options: readonly string[] };

/** Git in one folder, for one call from the page. */
export class Git {
	readonly #host: Host;
	readonly #folder: string;
	readonly #context: Context;
	readonly #setup: Setup;

	constructor(host: Host, folder: string, context: Context, setup: Setup = { env: {}, options: [] }) {
		this.#host = host;
		this.#folder = folder;
		this.#context = context;
		this.#setup = setup;
	}

	/** Runs `git <args>`, its output kept to `limit` characters. */
	async run(args: readonly string[], limit: number): Promise<Output> {
		const run = withCancel(this.#context);
		let text = "";
		let error = "";
		let cut = false;
		const result = await this.#host.env.exec(
			["git", ...OPTIONS, ...this.#setup.options, ...args],
			{
				cwd: this.#folder,
				env: { ...this.#host.around, ...ENV, ...this.#setup.env },
				inheritEnv: false,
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

	/** As `run`, refused with Git's own words when it fails. */
	async must(args: readonly string[], limit: number): Promise<Output> {
		const output = await this.run(args, limit);
		if (output.code !== 0) throw refusal(messages.message("failed", firstLine(output.error)));
		return output;
	}
}

/** The first line of what Git said about a failure. */
export function firstLine(error: string): string {
	return error.trim().split("\n")[0] ?? "";
}

/** A refusal the page shows in the words of `message`. */
export function refusal(message: MessageData) {
	return invalid("args", `git-graph: ${message.key}`, { message });
}

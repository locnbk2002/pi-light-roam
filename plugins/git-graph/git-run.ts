// Runs Git on a session's machine to read a repository nobody trusts: its configuration may name programs, and Git
// would run them.
//
// Every command runs without a shell, a pager, prompts, hooks, a file system monitor, optional locks (an agent's own
// Git never waits for a look at the graph) or fetching what a partial clone lacks. None inherits an environment,
// because Git takes settings, programs and other repositories from there too. Git is started by its whole path, and is
// never one that lies in the repository or where the session's agents work. Commands that show diffs add `DIFF_FLAGS`.
// One thing no setting can switch off: a filter's program, which Git runs on files of the work tree. So commands that
// read those run only as `snapshot.ts` sets them up, away from the repository's configuration. Output and time are
// bounded.

import { type Context, type FolderPath, invalid, type MessageData, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { inFolders } from "@earendil-works/pi-roam/v1/server/files";
import { messages } from "./messages.ts";

/** What a command printed. `cut`: it was stopped at its limit. */
export type Output = { readonly code: number; readonly text: string; readonly error: string; readonly cut: boolean };

/** A machine as its commands need it. */
export type Host = {
	readonly env: ExecutionEnv;
	/** Where the person's own settings are. With `PATH`, all a command gets of the machine's environment. */
	readonly around: Readonly<Record<string, string>>;
	/** Where programs are: the folders of `PATH` outside the session's, links in them followed. */
	readonly programs: readonly ProgramFolder[];
	/** Where the person's programs keep what can be made again. */
	readonly cache: string;
};

/** `git`: the file that Git there is in the end, where the folder has one. */
type ProgramFolder = { readonly folder: string; readonly git: string | undefined };

/** What runs for one folder: Git by its whole path, and the `PATH` it gets. */
export type Programs = { readonly git: string; readonly path: string };

/** A folder Git runs in, and what runs there. */
export type Workplace = { readonly root: FolderPath; readonly programs: Programs };

/** Asks for what `Host` has. The one command that inherits the machine's environment: it starts no program. */
const ASK = `printf '%s\\0' "$HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
set -f
IFS=:
for folder in $PATH; do
	[ -f "$folder/git" ] && [ -x "$folder/git" ] && has=git || has=
	printf '%s\\0' "$has" "$folder"
done`;

/** The machine behind `env`. No program is taken from `theirs`, the folders the session's agents work in. */
export async function hostOf(env: ExecutionEnv, theirs: readonly string[], context: Context): Promise<Host> {
	let text = "";
	let error = "";
	const onOutput = (part: string, _context: Context, { stream }: { readonly stream: string }) => {
		if (stream === "stdout") text += part;
		else error += part;
	};
	const asked = await env.exec(["/bin/sh", "-c", ASK], { cwd: "/", timeout: TIMEOUT, onOutput }, context);
	context.abortSignal?.throwIfAborted();
	const [home, settings, cache, ...rest] = text.split("\0");
	if (!asked.ok || cache === undefined) throw refusal(messages.message("failed", firstLine(error)));
	const listed: { folder: string; git: boolean }[] = [];
	for (let at = 0; at + 1 < rest.length; at += 2) listed.push({ folder: rest[at + 1]!, git: rest[at] !== "" });
	const real = async (path: string) => {
		const found = await env.canonicalPath(path, context);
		return found.ok && !inFolders(theirs, found.value) ? found.value : undefined;
	};
	const programs = await Promise.all(
		listed
			// A place relative to where a command runs would be one in the repository.
			.filter(({ folder }) => folder.startsWith("/"))
			.map(async ({ folder, git }) => ({
				folder: await real(folder),
				git: git ? await real(`${folder}/git`) : undefined,
			})),
	);
	return {
		env,
		around: { HOME: home!, ...(settings === "" ? {} : { XDG_CONFIG_HOME: settings! }) },
		programs: programs.filter((each): each is ProgramFolder => each.folder !== undefined),
		cache: cache.startsWith("/") ? cache : `${home}/.cache`,
	};
}

/** What runs in `folder`: nothing from in there, nor from the repository around it. An agent can write to both. */
export async function programsFor({ env, programs }: Host, folder: FolderPath, context: Context): Promise<Programs> {
	const above = folder.split("/").map((_name, at, names) => names.slice(0, at + 1).join("/"));
	const git = await Promise.all(above.map((path) => env.fileInfo(`${path}/.git`, context)));
	const theirs = [folder, ...above.filter((_path, at) => git[at]!.ok).map((path) => path || "/")];
	const usable = programs.filter((each) => !inFolders(theirs, each.folder));
	const found = usable.find((each) => each.git !== undefined && !inFolders(theirs, each.git));
	if (found === undefined) throw refusal(messages.message("noGit"));
	return { git: `${found.folder}/git`, path: usable.map((each) => each.folder).join(":") };
}

/** How long a command may take, in seconds. */
export const TIMEOUT = 15;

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
	readonly #place: Workplace;
	readonly #context: Context;
	readonly #setup: Setup;

	constructor(host: Host, place: Workplace, context: Context, setup: Setup = { env: {}, options: [] }) {
		this.#host = host;
		this.#place = place;
		this.#context = context;
		this.#setup = setup;
	}

	/** Runs `git <args>`, its output kept to `limit` characters. */
	async run(args: readonly string[], limit: number): Promise<Output> {
		const run = withCancel(this.#context);
		let text = "";
		let error = "";
		let cut = false;
		const { root, programs } = this.#place;
		const result = await this.#host.env.exec(
			[programs.git, ...OPTIONS, ...this.#setup.options, ...args],
			{
				cwd: root,
				env: { ...this.#host.around, PATH: programs.path, ...ENV, ...this.#setup.env },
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

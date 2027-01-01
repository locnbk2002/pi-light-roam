// Runs the programs this plugin needs on a machine: Git about a repository nobody trusts, and `gh` and `glab`, which hold
// the sign-ins.
//
// Programs are started by their whole path, never one that lies where the session's agents work, and without the
// environment of Pi Roam but for what is named here. `gh` and `glab` run in `/`, so nothing in a repository changes what
// they do. They may renew their sign-in while they run, and one stopped in the middle of that is signed out. So they are
// not stopped when the page goes away: only the waiting ends.

import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	type FolderPath,
	invalid,
	type MessageData,
} from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { inFolders } from "@earendil-works/pi-roam/v1/server/files";
import { messages } from "./messages.ts";

const PROGRAMS = ["git", "gh", "glab", "ssh"] as const;
export type Program = (typeof PROGRAMS)[number];

/** What a command printed. */
export type Output = { readonly code: number; readonly text: string; readonly error: string };

/** What the programs get of the machine's environment: where settings and sign-ins are, and the way out. */
const KEPT = [
	"HOME",
	"USER",
	"XDG_CONFIG_HOME",
	"XDG_RUNTIME_DIR",
	"DBUS_SESSION_BUS_ADDRESS",
	"GH_CONFIG_DIR",
	"GLAB_CONFIG_DIR",
	"HTTPS_PROXY",
	"HTTP_PROXY",
	"NO_PROXY",
	"https_proxy",
	"http_proxy",
	"no_proxy",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
];

/** Tells the values of `KEPT`, then each program that `PATH` leads to, in its order. */
const ASK = `printf '%s\\0' ${KEPT.map((name) => `"$${name}"`).join(" ")}
set -f
# The whole repository around each of their folders is theirs too, but not a home folder that is one.
for folder in "$@"; do
	top=$folder
	while [ "$top" != / ] && [ "$top" != . ] && [ "$top" != "$HOME" ]; do
		if [ -e "$top/.git" ]; then printf '%s\\0' "theirs $top"; break; fi
		top=$(dirname "$top")
	done
done
IFS=:
for program in git gh glab ssh; do
	for folder in $PATH; do
		# A place relative to where a command runs would be one in the repository.
		case $folder in
			/*) if [ -f "$folder/$program" ] && [ -x "$folder/$program" ]; then printf '%s\\0' "$program $folder/$program"; fi ;;
		esac
	done
done`;

/** How long a command on the machine alone may take, and one that asks a host, in seconds. */
const LOCAL = 15;
const REMOTE = 60;

/** The most characters of an answer, and of a failure's words. */
const TEXT_MAX = 16 * 1024 * 1024;
const ERROR_MAX = 4096;

const QUIET = {
	PATH: "/usr/bin:/bin",
	LC_ALL: "C",
	NO_COLOR: "1",
	GH_PROMPT_DISABLED: "1",
	GH_NO_UPDATE_NOTIFIER: "1",
	NO_PROMPT: "1",
	GLAB_CHECK_UPDATE: "false",
	GLAB_SEND_TELEMETRY: "false",
};

/** Git reads what is there, runs nothing the repository names, and fetches nothing. */
const GIT = {
	GIT_OPTIONAL_LOCKS: "0",
	GIT_TERMINAL_PROMPT: "0",
	GIT_NO_LAZY_FETCH: "1",
	GIT_ALLOW_PROTOCOL: "",
};
const GIT_OPTIONS = ["core.fsmonitor=false", "core.hooksPath=/dev/null", "log.showSignature=false"];

/**
 * Lists the repository around folder `$1` and those below it, each with its root, branch and the time its HEAD moved last.
 * `$2` is the most of them, `$3` Git. A home folder is too large to go deep into.
 */
const LIST = `here=$1
most=$2
shift 2
path=$1
shift
git() { "$path" --no-pager ${GIT_OPTIONS.map((option) => `-c ${option}`).join(" ")} "$@"; }
one() {
	printf '%s\\0' "$1" "$(git -C "$1" symbolic-ref --quiet --short HEAD 2>/dev/null)" \\
		"$(git -C "$1" log -g -1 --date=unix --format=%gd HEAD -- 2>/dev/null)"
}
depth=5
set -- -name node_modules
# In a home folder the hidden ones and the system's own are many, slow, and some ask the person for leave.
if [ "$here" = "$HOME" ] || [ "$here" = / ]; then
	depth=3
	set -- "$@" -o -name '.[!g]*'
	for own in Library Applications Desktop Documents Downloads Movies Music Pictures; do set -- "$@" -o -path "$here/$own"; done
fi
top=$(git -C "$here" rev-parse --show-toplevel 2>/dev/null) && one "$top"
find "$here" -maxdepth $depth \\( "$@" \\) -prune -o -name .git -print -prune 2>/dev/null |
	head -n "$most" | while IFS= read -r found; do one "\${found%/.git}"; done`;

/** What a request comes in: Linux takes no more than 128 KiB in one variable. A character is 3 bytes at most. */
const PARTS = Array.from({ length: 16 }, (_each, at) => `PI_REQUEST_${at}`);
const PART_MAX = 40_000;
/** The most bytes of one request: all variables together have a limit too. */
export const REQUEST_MAX = 500_000;

/** `request`, no longer than `REQUEST_MAX`, in the variables of `PARTS`. */
export function inParts(request: string): Record<string, string> {
	const parts: Record<string, string> = {};
	let from = 0;
	for (const name of PARTS) {
		let to = Math.min(from + PART_MAX, request.length);
		// Both halves of a character stay together.
		if (to < request.length && /[\uD800-\uDBFF]/.test(request[to - 1]!)) to--;
		parts[name] = request.slice(from, to);
		from = to;
	}
	return parts;
}

/** The code `SEND` ends with when the account is not signed in. */
export const NO_ACCOUNT = 90;

/**
 * Sends a request, as one of several accounts if one is named. That account's sign-in goes from `gh` to `gh` in here, so
 * it never reaches the server; and the request comes in the environment, because every account of the machine could read
 * a command's arguments. With `PI_MOST` only that many bytes of the answer's end leave the machine.
 */
const SEND = `request=${PARTS.map((name) => `$${name}`).join("")}
most=$PI_MOST
unset ${PARTS.join(" ")} PI_MOST
program=$1
host=$2
account=$3
shift 3
if [ -n "$account" ]; then
	token=$("$program" auth token --hostname "$host" --user "$account") || exit ${NO_ACCOUNT}
	case $host in
		github.com | *.ghe.com) GH_TOKEN=$token; export GH_TOKEN ;;
		*) GH_ENTERPRISE_TOKEN=$token; export GH_ENTERPRISE_TOKEN ;;
	esac
fi
if [ "$most" = 0 ]; then
	printf '%s' "$request" | "$program" "$@"
	exit
fi
# The program's own code goes around \`tail\`, through 3; the answer through 4.
exec 4>&1
code=$({ { printf '%s' "$request" | "$program" "$@"; echo "$?" >&3; } | tail -c "$most" >&4; } 3>&1)
exit "$code"`;

/** A machine's programs, as one call uses them. */
export class Machine {
	readonly #env: ExecutionEnv;
	readonly #around: Readonly<Record<string, string>>;
	readonly #programs: ReadonlyMap<string, string>;

	private constructor(
		env: ExecutionEnv,
		around: Readonly<Record<string, string>>,
		programs: ReadonlyMap<string, string>,
	) {
		this.#env = env;
		this.#around = around;
		this.#programs = programs;
	}

	/** The machine behind `env`. No program is taken from `theirs`, the folders the session's agents work in. */
	static async of(env: ExecutionEnv, theirs: readonly string[], context: Context): Promise<Machine> {
		const asked = await exec(env, ["/bin/sh", "-c", ASK, "sh", ...theirs], { cwd: "/", timeout: LOCAL }, context);
		const parts = asked.text.split("\0");
		if (parts.length <= KEPT.length) throw refusal(messages.message("failed", firstLine(asked.error)));
		const around: Record<string, string> = {};
		for (const [at, name] of KEPT.entries()) if (parts[at] !== "") around[name] = parts[at]!;
		const programs = new Map<string, string>();
		const shut = [...theirs];
		for (const line of parts.slice(KEPT.length)) {
			const program = line.slice(0, line.indexOf(" "));
			if (program === "" || programs.has(program)) continue;
			if (program === "theirs") {
				const top = await env.canonicalPath(line.slice(program.length + 1), context);
				if (top.ok) shut.push(top.value);
				continue;
			}
			const real = await env.canonicalPath(line.slice(program.length + 1), context);
			if (real.ok && !inFolders(shut, real.value)) programs.set(program, real.value);
		}
		return new Machine(env, around, programs);
	}

	has(program: Program): boolean {
		return this.#programs.has(program);
	}

	/** Runs Git in `folder`. */
	git(folder: FolderPath, args: readonly string[], context: Context): Promise<Output> {
		const options = GIT_OPTIONS.flatMap((option) => ["-c", option]);
		const command = [this.#path("git"), "--no-pager", ...options, ...args];
		const env = { ...this.#around, ...QUIET, ...GIT };
		return exec(this.#env, command, { cwd: folder, env, timeout: LOCAL }, context);
	}

	/** As `git`, for an answer with addresses: a name and password in one are cut out before it leaves the machine. */
	addresses(folder: FolderPath, args: readonly string[], context: Context): Promise<Output> {
		const options = GIT_OPTIONS.flatMap((option) => ["-c", option]);
		const cut = `"$@" | LC_ALL=C sed -E 's#://[^/]*@#://#g'`;
		const command = ["/bin/sh", "-c", cut, "sh", this.#path("git"), "--no-pager", ...options, ...args];
		const env = { ...this.#around, ...QUIET, ...GIT };
		return exec(this.#env, command, { cwd: folder, env, timeout: LOCAL }, context);
	}

	/** The repositories around and below `folder`: root, branch and when HEAD moved last, for each in turn. */
	async repositories(folder: FolderPath, most: number, context: Context): Promise<readonly string[]> {
		const command = ["/bin/sh", "-c", LIST, "sh", folder, String(most), this.#path("git")];
		const env = { ...this.#around, ...QUIET, ...GIT };
		return (await exec(this.#env, command, { cwd: "/", env, timeout: LOCAL }, context)).text.split("\0");
	}

	/** Runs `program` for what it says about itself. */
	run(program: Program, args: readonly string[], context: Context): Promise<Output> {
		return this.#away([this.#path(program), ...args], {}, context);
	}

	/**
	 * Runs `gh` or `glab` with `args` and the input `request`, as `account` of `host`; empty: as the one it uses itself.
	 * `most`: only so many bytes of the answer's end; 0: all.
	 */
	send(
		program: "gh" | "glab",
		at: { readonly host: string; readonly account: string },
		args: readonly string[],
		request: string,
		context: Context,
		most = 0,
	): Promise<Output> {
		const command = ["/bin/sh", "-c", SEND, "sh", this.#path(program), at.host, at.account, ...args];
		return this.#away(command, { ...inParts(request), PI_MOST: String(most) }, context);
	}

	#away(command: readonly string[], more: Readonly<Record<string, string>>, context: Context): Promise<Output> {
		const env = { ...this.#around, ...QUIET, ...more };
		const running = exec(this.#env, command, { cwd: "/", env, timeout: REMOTE }, BACKGROUND_CONTEXT);
		// Nobody may be left to hear of its failure.
		running.catch(() => {});
		return awaitWithContext(running, context);
	}

	#path(program: Program): string {
		const path = this.#programs.get(program);
		if (path === undefined) throw refusal(messages.message("noProgram", program));
		return path;
	}
}

type Options = { readonly cwd: string; readonly timeout: number; readonly env?: Record<string, string> };

/** Runs one command; without `env` it inherits the machine's. */
async function exec(
	env: ExecutionEnv,
	command: readonly string[],
	options: Options,
	context: Context,
): Promise<Output> {
	let text = "";
	let error = "";
	const result = await env.exec(
		command,
		{
			...options,
			inheritEnv: options.env === undefined,
			onOutput: (part, _context, { stream }) => {
				if (stream === "stderr") {
					if (error.length < ERROR_MAX) error += part.slice(0, ERROR_MAX);
				} else if (text.length <= TEXT_MAX) text += part;
			},
		},
		context,
	);
	if (text.length > TEXT_MAX) throw refusal(messages.message("tooMuch"));
	if (result.ok) return { code: result.value.exitCode, text, error };
	context.abortSignal?.throwIfAborted();
	if (result.error.code === "timeout") throw refusal(messages.message("tooSlow", options.timeout));
	throw refusal(messages.message("failed", result.error.message));
}

/** The first line of what a program said about a failure. */
export function firstLine(error: string): string {
	return error.trim().split("\n")[0] ?? "";
}

/** A refusal the page shows in the words of `message`. */
export function refusal(message: MessageData) {
	return invalid("args", `pull-requests: ${message.key}`, { message });
}

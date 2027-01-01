// Something that happens between two Git commands of the server, as an agent's own command may.
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";

/**
 * Runs `work` while `happens` is called before each Git command on this device, with its arguments; what it answers runs
 * in the command's place. `service` is what the environment of Pi Roam's own process has besides: a command finds it
 * there unless it asks not to inherit any. Answers the commands' arguments.
 */
export async function between(
	happens: (args: readonly string[]) => readonly string[] | void,
	work: () => Promise<void>,
	service: Readonly<Record<string, string>> = {},
): Promise<(readonly string[])[]> {
	const commands: (readonly string[])[] = [];
	const { prototype } = NodeExecutionEnv;
	const { exec } = prototype;
	prototype.exec = function (command, options, context) {
		const inherited = options?.inheritEnv === false ? {} : service;
		const given = { ...options, env: { ...inherited, ...options?.env } };
		if (typeof command === "string" || !command[0]?.endsWith("/git")) return exec.call(this, command, given, context);
		commands.push(command);
		return exec.call(this, happens(command) ?? command, given, context);
	};
	try {
		await work();
	} finally {
		prototype.exec = exec;
	}
	return commands;
}

/** `happens`, only before the first command that has `word` among its arguments. */
export function onceBefore(word: string, happens: () => void): (args: readonly string[]) => void {
	let done = false;
	return (args) => {
		if (done || !args.includes(word)) return;
		done = true;
		happens();
	};
}

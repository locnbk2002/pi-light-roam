// Something that happens between two Git commands of the server, as an agent's own command may.
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";

/**
 * Runs `work` while `happens` is called before each Git command on this device, with its arguments. `env` is what the
 * commands find in their environment besides what they are given. Answers the commands' arguments.
 */
export async function between(
	happens: (args: readonly string[]) => void,
	work: () => Promise<void>,
	env: Readonly<Record<string, string>> = {},
): Promise<(readonly string[])[]> {
	const commands: (readonly string[])[] = [];
	const { prototype } = NodeExecutionEnv;
	const { exec } = prototype;
	prototype.exec = function (command, options, context) {
		if (typeof command === "string" || command[0] !== "git") return exec.call(this, command, options, context);
		commands.push(command);
		happens(command);
		return exec.call(this, command, { ...options, env: { ...env, ...options?.env } }, context);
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

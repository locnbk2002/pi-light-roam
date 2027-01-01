// `npm test`: every test file in a process of its own, several at a time. It does what `node --test` does, but starts the
// longest files first, so that none is left running alone at the end, and no more at once than the memory has room for: a
// test that runs out of it fails as if the code were wrong.
//
//   npm test                                    all files
//   npm test -- sync mac-install                the files with one of these in their path
//   npm test -- --test-concurrency=1            one file at a time
//   npm test -- --test-name-pattern=guide       only cases with such a name
import { spawn } from "node:child_process";
import { globSync } from "node:fs";
import { availableParallelism } from "node:os";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { parseArgs } from "node:util";
import { MEMORY } from "./memory.mjs";

/** The files that take longest, the longest first. */
const LONG = [
	"scripts/test/mac-install.test.mjs",
	"plugins/effort-judge/test/worker.test.ts",
	"plugins/effort-judge/test/with-kit.test.ts",
	"plugins/cli-sync/test/sync.test.ts",
	"plugins/git-graph/test/server.test.ts",
	"scripts/test/run.test.mjs",
];
/** What a file with a real server takes at its peak, in GB. */
const EACH = 0.8;

/** When a case counts as hanging, in ms. Far more than any takes, as a busy machine makes them many times slower. */
const HANGS = 300_000;

// The run is a process of its own that leads a process group. Whatever a test starts is in that group, also once its parent
// has ended, so nothing of it is left after the run. (Pi Roam's session workers lead groups of their own, and end when their
// server does.)
if (process.send === undefined) {
	const args = [...process.execArgv, ...process.argv.slice(1)];
	const group = spawn(process.execPath, args, { detached: true, stdio: ["ignore", "inherit", "inherit", "ipc"] });
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.kill(-group.pid, "SIGKILL"));
	let result;
	group.once("message", (code) => {
		result = code;
		process.kill(-group.pid, "SIGKILL");
	});
	process.exit(await new Promise((done) => group.once("exit", (code) => done(result ?? code ?? 1))));
}
// When the process above is gone, so is this group. Listening alone must not keep a finished run open.
process.once("disconnect", () => process.kill(-process.pid, "SIGKILL"));
process.channel.unref();
// All is done and written. This process waits to be killed with its group, so that the group's number is still its own.
process.once("beforeExit", () => {
	process.send(process.exitCode ?? 0);
	process.channel.ref();
});

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		"test-concurrency": { type: "string" },
		"test-name-pattern": { type: "string", multiple: true },
		hangs: { type: "string" }, // another limit than HANGS, for the test of this file
	},
});
const place = (file) => (LONG.includes(file) ? LONG.indexOf(file) : LONG.length);
const files = globSync(["plugins/*/test/*.test.ts", "scripts/test/*.test.mjs"])
	.map((file) => file.replaceAll("\\", "/"))
	.filter((file) => positionals.length === 0 || positionals.some((part) => file.includes(part)))
	.sort((one, other) => place(one) - place(other) || one.localeCompare(other));
if (files.length === 0) throw new Error(`no test file has ${positionals.join(" or ")} in its path`);

const fitting = Math.max(1, Math.min(availableParallelism() - 1, Math.floor(MEMORY / EACH)));
const concurrency = Number(values["test-concurrency"] ?? fitting);
if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("--test-concurrency takes a number from 1 on");
console.log(`${files.length} files, ${concurrency} at a time (${MEMORY.toFixed(1)} GB)`);
const hangs = Number(values.hangs ?? HANGS);

// Node ends a case after its time, but waits for ever for a file whose process does not end. No case takes longer than
// `hangs`, so when none has ended for a good while longer, what still runs is asked to stop, and then the whole group is
// killed, this process with it.
const stop = new AbortController();
const watchdog = setTimeout(() => {
	console.error(`No test ended for ${(hangs * 1.2) / 1000} seconds: the files still running are stopped`);
	process.exitCode = 1;
	stop.abort();
	setTimeout(() => process.kill(-process.pid, "SIGKILL"), 5_000);
}, hangs * 1.2);

run({ files, concurrency, timeout: hangs, signal: stop.signal, testNamePatterns: values["test-name-pattern"] })
	.on("test:complete", () => watchdog.refresh())
	.on("test:fail", () => {
		process.exitCode = 1;
	})
	.on("end", () => clearTimeout(watchdog))
	.compose(spec)
	.pipe(process.stdout);

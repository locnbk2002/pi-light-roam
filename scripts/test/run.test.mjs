// That `npm test` fails when a test does, and comes to an end when a file never would.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const RUN = fileURLToPath(new URL("./run.mjs", import.meta.url));
const FILES = {
	passes: 'it("passes", () => {});',
	fails: 'it("fails", () => { throw new Error("no"); });',
	crashes: 'it("crashes", () => process.kill(process.pid, "SIGKILL"));',
	"stays open": 'setInterval(() => {}, 1000); it("passes", () => {});',
	hangs: 'it("hangs", () => new Promise(() => setInterval(() => {}, 1000)));',
	"does not stop when asked": 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); it("passes", () => {});',
	"leaves a process with its output": `
		const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: "inherit" });
		writeFileSync("child", String(child.pid));
		it("passes", () => {});`,
	"ends before a process it left": `
		const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
		writeFileSync("child", String(child.pid));
		it("passes", () => {});
		child.unref();`,
};
/** Those that end by themselves. */
const END = ["passes", "fails", "crashes"];
const HEAD = `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { it } from "node:test";
writeFileSync("file", String(process.pid));
`;

const runs = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

for (const [name, code] of Object.entries(FILES)) {
	it(`ends with ${name === "passes" ? 0 : 1} for a file that ${name}, and leaves no process`, () => {
		const folder = mkdtempSync(join(tmpdir(), "run-"));
		try {
			mkdirSync(join(folder, "scripts/test"), { recursive: true });
			writeFileSync(join(folder, "scripts/test/one.test.mjs"), HEAD + code);
			// With an empty environment: else Node's runner takes itself for a part of this test.
			const options = { cwd: folder, env: {}, encoding: "utf8", timeout: 60_000 };
			const { status, stdout, stderr } = spawnSync(process.execPath, [RUN, "--hangs=3000"], options);
			assert.equal(status, name === "passes" ? 0 : 1, `${stdout}\n${stderr}`);
			assert.equal(/No test ended for/.test(stderr), !END.includes(name), stderr);
			for (const pid of ["file", "child"].map((one) => join(folder, one)).filter((one) => existsSync(one))) {
				assert.equal(runs(Number(readFileSync(pid, "utf8"))), false, "a process is left");
			}
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
}

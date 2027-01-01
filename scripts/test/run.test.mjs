// That `npm test` fails when a test does, and comes to an end when a file never would.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
};

for (const [name, code] of Object.entries(FILES)) {
	it(`ends with ${name === "passes" ? 0 : 1} for a file that ${name}`, () => {
		const folder = mkdtempSync(join(tmpdir(), "run-"));
		try {
			mkdirSync(join(folder, "scripts/test"), { recursive: true });
			writeFileSync(join(folder, "scripts/test/one.test.mjs"), `import { it } from "node:test";\n${code}\n`);
			// With an empty environment: else Node's runner takes itself for a part of this test.
			const options = { cwd: folder, env: {}, encoding: "utf8", timeout: 60_000 };
			const { status, stdout, stderr } = spawnSync(process.execPath, [RUN, "--hangs=3000"], options);
			assert.equal(status, name === "passes" ? 0 : 1, `${stdout}\n${stderr}`);
			assert.equal(/No test ended for/.test(stderr), ["stays open", "hangs"].includes(name), stderr);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
}

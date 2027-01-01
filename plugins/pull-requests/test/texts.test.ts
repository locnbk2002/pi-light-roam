import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plainLog } from "../log.ts";
import { rowsOf } from "../patch.ts";
import { inParts, REQUEST_MAX } from "../run.ts";

describe("rowsOf", () => {
	it("numbers the lines of each side, over several hunks", () => {
		const patch = "@@ -3,3 +3,4 @@ function a() {\n one\n-two\n+2\n+2b\n three\n@@ -20 +21 @@\n-x\n+y\n\\ No newline at end of file";
		assert.deepEqual(rowsOf(patch), [
			{ kind: "hunk", text: "@@ -3,3 +3,4 @@ function a() {" },
			{ kind: "same", old: 3, new: 3, text: "one" },
			{ kind: "remove", old: 4, text: "two" },
			{ kind: "add", new: 4, text: "2" },
			{ kind: "add", new: 5, text: "2b" },
			{ kind: "same", old: 5, new: 6, text: "three" },
			{ kind: "hunk", text: "@@ -20 +21 @@" },
			{ kind: "remove", old: 20, text: "x" },
			{ kind: "add", new: 21, text: "y" },
		]);
	});

	it("takes lines that look like a diff's own as the file's", () => {
		const rows = rowsOf("@@ -1,2 +1,2 @@\n--- a\n+++ b\n @@ -9 +9 @@\n");
		assert.deepEqual(rows.slice(1), [
			{ kind: "remove", old: 1, text: "-- a" },
			{ kind: "add", new: 1, text: "++ b" },
			{ kind: "same", old: 2, new: 2, text: "@@ -9 +9 @@" },
		]);
	});

	it("has nothing for a file without changes of text", () => assert.deepEqual(rowsOf(""), []));
});

describe("plainLog", () => {
	it("leaves out times, colors and sections of GitLab", () => {
		const raw = [
			"2027-01-01T13:40:31.504919Z 00O \x1b[0KRunning\x1b[0;m",
			"2027-01-01T13:40:31.504961Z 00O section_start:1798810831:prepare\r\x1b[0K",
			'2027-01-01T13:40:31.504963Z 00O+\x1b[0K\x1b[36;1mPreparing the "docker" executor\x1b[0;m',
			"section_end:1798810832:prepare\r\x1b[0K",
		].join("\n");
		assert.equal(plainLog(raw), 'Running\nPreparing the "docker" executor');
	});

	it("leaves out times and marks of GitHub, and keeps the last state of a line", () => {
		const raw =
			"\uFEFF2027-01-01T17:27:12.1Z ##[group]Run npm test\r\n2027-01-01T17:27:13.1Z 10%\r50%\r100%\r\n2027-01-01T17:27:14.1Z ##[error]It failed\r\n";
		assert.equal(plainLog(raw), "▸ Run npm test\n100%\nerror: It failed");
	});
});

describe("inParts", () => {
	it("keeps a long request whole, in parts that Linux takes", () => {
		// A character of two halves stands at each place where a part may end.
		for (const text of ["", "a", `a${"😀".repeat(REQUEST_MAX / 4 - 1)}`, "漢".repeat(REQUEST_MAX / 3), "x".repeat(REQUEST_MAX)]) {
			const parts = Object.values(inParts(text)).map((part) => Buffer.from(part));
			assert.equal(Buffer.concat(parts).toString(), text);
			assert.ok(parts.every((part) => part.length < 128 * 1024 - 32));
		}
	});
});

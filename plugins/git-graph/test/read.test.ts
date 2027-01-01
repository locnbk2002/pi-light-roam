// What Git prints, read: also cut in the middle, and with every character a name may have.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changedFiles, logCommits, onDisk, refsOf, timeOf, worktreesOf } from "../git-parse.ts";
import { patchLines } from "../patch.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

describe("commits", () => {
	it("reads each with its parents, also without a subject", () => {
		const text = [A, `${B} ${A}`, "60", "Ada", "One", B, "", "0", "Bo\nb", "", ""].join("\0");
		assert.deepEqual(logCommits(text), [
			{ hash: A, parents: [B, A], at: 60_000, author: "Ada", subject: "One" },
			{ hash: B, parents: [], at: 0, author: "Bo\nb", subject: "" },
		]);
	});

	it("keeps a commit whose subject was cut and drops one without its author", () => {
		assert.equal(logCommits([A, "", "60", "Ada", "On"].join("\0"))[0]?.subject, "On");
		assert.deepEqual(logCommits([A, "", "6"].join("\0")), []);
	});

	it("takes a time no page can show for the start of time", () => {
		assert.deepEqual([timeOf("99999999999999"), timeOf(""), timeOf("-60")], [0, 0, -60_000]);
	});
});

describe("names", () => {
	it("follows a tag to its commit and leaves a remote's alias out", () => {
		const text = [
			`refs/heads/main\0${A}\0\0`,
			`refs/remotes/origin/HEAD\0${A}\0\0refs/remotes/origin/main`,
			`refs/remotes/origin/main\0${A}\0\0`,
			`refs/tags/v1\0${B}\0${A}\0`,
			"",
		].join("\n");
		assert.deepEqual(
			refsOf(text).map(({ target, label }) => [target, label.kind, label.name]),
			[
				[A, "branch", "main"],
				[A, "remote", "origin/main"],
				[A, "tag", "v1"],
			],
		);
	});
});

describe("worktrees", () => {
	it("leaves out bare and lost ones, and reads a detached one", () => {
		const entries = [
			["worktree /r", `HEAD ${A}`, "branch refs/heads/feat/x"],
			["worktree /d", `HEAD ${A}`, "detached"],
			["worktree /b", "bare"],
			["worktree /gone", `HEAD ${A}`, "detached", "prunable gitdir file points to non-existent location"],
		];
		const text = `${entries.map((lines) => lines.join("\0")).join("\0\0")}\0\0`;
		assert.deepEqual(worktreesOf(text, "\0"), [
			{ path: "/r", branch: "feat/x" },
			{ path: "/d", branch: "" },
		]);
	});
});

describe("changed files", () => {
	const raw = (letter: string) => `:100644 100644 ${A} ${B} ${letter}`;

	it("reads counts, a rename, a binary file and odd names", () => {
		const text = [raw("M"), "a\tb\n", raw("R090"), "old", "new", raw("A"), "x.png"];
		const counts = ["1\t2\ta\tb\n", "3\t0\t", "old", "new", "-\t-\tx.png", ""];
		assert.deepEqual(changedFiles([...text, ...counts].join("\0")), [
			{ path: "a\tb\n", status: "modified", additions: 1, deletions: 2 },
			{ path: "new", previous: "old", status: "renamed", additions: 3, deletions: 0 },
			{ path: "x.png", status: "added" },
		]);
	});

	it("keeps a file in conflict once, and drops a cut record", () => {
		const text = [raw("U"), "f", raw("M"), "f", raw("M"), "cu"].join("\0");
		assert.deepEqual(changedFiles(text), [{ path: "f", status: "conflict" }]);
	});
});

describe("the files on disk", () => {
	it("tells new files, conflicts and touched ones apart, and drops a cut path", () => {
		const plain = (letters: string, path: string) => `1 ${letters} N... 100644 100644 100644 ${A} ${B} ${path}`;
		const conflict = (letters: string, path: string) =>
			`u ${letters} N... 100644 100644 100644 100644 ${A} ${B} ${A} ${path}`;
		const staged = plain("M.", "staged");
		const changed = [staged, plain(".M", "on disk"), conflict("UU", "both"), conflict("DU", "is gone")];
		const text = ["? a b", ...changed, "? cu"].join("\0");
		const disk = onDisk(text);
		assert.deepEqual([disk.count, disk.fresh], [5, ["a b"]]);
		assert.deepEqual([...disk.conflicts], ["both", "is gone"]);
		assert.deepEqual([...disk.touched], ["on disk", "both", "is gone"]);
	});
});

describe("a patch", () => {
	it("numbers the lines, also ones that look like a head", () => {
		const patch = [
			"diff --git a/f b/f",
			"--- a/f",
			"+++ b/f",
			"@@ -1,2 +1,2 @@ inside",
			"--- not a head",
			"+++ nor this",
			" same",
			"\\ No newline at end of file",
			"@@ -9 +9,0 @@",
			"-gone",
			"",
		].join("\n");
		assert.deepEqual(patchLines(patch), [
			{ kind: "hunk", text: "@@ -1,2 +1,2 @@ inside" },
			{ kind: "removed", text: "-- not a head", old: 1, new: undefined },
			{ kind: "added", text: "++ nor this", old: undefined, new: 1 },
			{ kind: "same", text: "same", old: 2, new: 2 },
			{ kind: "note", text: "No newline at end of file" },
			{ kind: "hunk", text: "@@ -9 +9,0 @@" },
			{ kind: "removed", text: "gone", old: 9, new: undefined },
		]);
	});

	it("has no lines for a binary file", () => {
		assert.deepEqual(patchLines("diff --git a/x b/x\nBinary files a/x and b/x differ\n"), []);
	});
});

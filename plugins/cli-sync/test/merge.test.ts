// The plans on states that are hard to bring about with real processes: a write between two others, or one cut short.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { access, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-durable";
import {
	appendEntries,
	type CliEntry,
	createSession,
	isInside,
	nameEntry,
	parseSession,
	readSession,
	sessionName,
} from "../cli-file.ts";
import { cliIdOf, Importer, type LinkState, planExport, planImport } from "../merge.ts";
import { TREE_MOVE } from "../contract.ts";

const ROAM = "01a20000-0000-7000-8000-00000000cafe";
const HEADER = { id: "cli", cwd: "/w", timestamp: "2027-01-01T00:00:00.000Z" };
const MODEL = { provider: "p", modelId: "m" };

const cliEntry = (id: string, parentId: string | null, role: string, text: string): CliEntry => ({
	type: "message",
	id,
	parentId,
	timestamp: HEADER.timestamp,
	message: { role, content: [{ type: "text", text }], ...(role === "assistant" ? { ...ANSWERED } : {}) },
});
const ANSWERED = { stopReason: "stop", provider: "p", model: "m" };
const session = (...entries: CliEntry[]) =>
	parseSession([{ type: "session", version: 3, ...HEADER }, ...entries].map((entry) => JSON.stringify(entry)).join("\n"))!;
const roam = (id: number, role: string, text: string, more: object = {}) =>
	({
		id,
		conversationId: 1,
		kind: role === "assistant" ? "pi.assistant" : "pi.user",
		model: [{ role, content: [{ type: "text", text }], timestamp: 1, ...(role === "assistant" ? ANSWERED : {}) }],
		...more,
	}) as unknown as EntryRecord;
const link = (ids: Record<string, number>, from = 0, move = "") => ({ ids, from, move }) as unknown as LinkState;
const ids = (entries: readonly CliEntry[]) => entries.map(({ id }) => id);

const A = [cliEntry("a1", null, "user", "q"), cliEntry("a2", "a1", "assistant", "a")];
const LINE = [roam(1, "user", "q"), roam(2, "assistant", "a"), roam(3, "user", "rq"), roam(4, "assistant", "ra")];
const STATE = link({ a1: 1, a2: 2 });
const R3 = cliIdOf(ROAM, 3 as never);
const R4 = cliIdOf(ROAM, 4 as never);
const ROAMS = [cliEntry(R3, "a2", "user", "rq"), cliEntry(R4, R3, "assistant", "ra")];

describe("planImport", () => {
	const late = [cliEntry("b1", "a2", "user", "late"), cliEntry("b2", "b1", "assistant", "late answer")];

	it("finds a turn the CLI wrote just before Roam's lines were appended", () => {
		const plan = planImport(session(...A, ...late, ...ROAMS), ROAM, STATE, LINE, false);
		assert.deepEqual([ids(plan.entries), plan.rewound], [["b1", "b2"], false]);
	});

	it("waits for such a turn that isn't done", () => {
		const plan = planImport(session(...A, late[0]!, ...ROAMS), ROAM, STATE, LINE, false);
		assert.deepEqual([ids(plan.entries), plan.held], [[], true]);
	});

	it("finds it also when the CLI went on from Roam's lines, and then that turn too, without going back", () => {
		const next = [cliEntry("d1", R4, "user", "next"), cliEntry("d2", "d1", "assistant", "next answer")];
		const file = session(...A, ...late, ...ROAMS, ...next);
		const first = planImport(file, ROAM, STATE, LINE, false);
		assert.deepEqual([ids(first.entries), first.rewound], [["b1", "b2"], false]);
		const state = link({ a1: 1, a2: 2, b1: 5, b2: 6 });
		const line = [...LINE, roam(5, "user", "late"), roam(6, "assistant", "late answer")];
		const second = planImport(file, ROAM, state, line, false);
		assert.deepEqual([ids(second.entries), second.rewound], [["d1", "d2"], false]);
	});

	it("sees the CLI go back from a turn that crossed, also behind a line of Roam's", () => {
		const other = [cliEntry("c1", "a2", "user", "other"), cliEntry("c2", "c1", "assistant", "way")];
		const state = link({ a1: 1, a2: 2, b1: 3, b2: 4 });
		const name = { ...cliEntry("roam-name-1", "b2", "user", ""), type: "session_info" };
		const line = [...LINE.slice(0, 2), roam(3, "user", "late"), roam(4, "assistant", "late answer")];
		for (const between of [[], [name]]) {
			const plan = planImport(session(...A, ...late, ...between, ...other), ROAM, state, line, false);
			assert.deepEqual([ids(plan.entries), plan.rewound], [["a1", "a2", "c1", "c2"], true]);
		}
	});

	it("finds a /tree move behind Roam's lines, also when the CLI loaded those, until something is said there", () => {
		const move: CliEntry = { type: "custom", id: "t", parentId: "a2", timestamp: HEADER.timestamp, customType: TREE_MOVE, data: { from: "b2" } };
		const under = [cliEntry(cliIdOf(ROAM, 5 as never), "b2", "user", "rq"), cliEntry(cliIdOf(ROAM, 6 as never), cliIdOf(ROAM, 5 as never), "assistant", "ra")];
		const model: CliEntry = { type: "model_change", id: "m", parentId: under[1]!.id, timestamp: HEADER.timestamp, ...MODEL };
		const file = session(...A, ...late, move, ...under, model);
		const line = [...LINE.slice(0, 2), roam(3, "user", "late"), roam(4, "assistant", "late answer"), roam(5, "user", "rq"), roam(6, "assistant", "ra")];
		const state = link({ a1: 1, a2: 2, b1: 3, b2: 4 });
		const plan = planImport(file, ROAM, state, line, false);
		assert.deepEqual([ids(plan.entries), plan.rewound], [["a1", "a2"], true]);
		// Once it crossed, the CLI is taken back there too.
		const after = link({ a1: 8, a2: 9, b1: 3, b2: 4 }, 8, "t");
		const again = [roam(8, "user", "q"), roam(9, "assistant", "a")];
		const added = planExport(file, ROAM, after, again, MODEL);
		assert.deepEqual(added.map(({ type, parentId }) => [type, parentId]), [["custom", "a2"]]);
		const moved = session(...file.entries, ...added);
		assert.deepEqual([planExport(moved, ROAM, after, again, MODEL), planImport(moved, ROAM, after, again, false).rewound], [[], false]);
		const talked = [cliEntry("d1", "m", "user", "on"), cliEntry("d2", "d1", "assistant", "there")];
		const on = planImport(session(...file.entries, ...talked), ROAM, state, line, false);
		assert.deepEqual([ids(on.entries), on.rewound], [["d1", "d2"], false]);
	});

	it("leaves a branch alone that the CLI gave up before", () => {
		const other = [cliEntry("c1", "a2", "user", "other"), cliEntry("c2", "c1", "assistant", "way")];
		const state = link({ a1: 1, a2: 2, c1: 5, c2: 6 });
		const line = [...LINE.slice(0, 2), roam(5, "user", "other"), roam(6, "assistant", "way")];
		assert.deepEqual(planImport(session(...A, ...late, ...other), ROAM, state, line, false).entries, []);
	});
});

describe("a compaction of a CLI that hadn't loaded Roam's turns", () => {
	const compaction: CliEntry = { type: "compaction", id: "k", parentId: "a2", timestamp: HEADER.timestamp, summary: "S", firstKeptEntryId: "a2" };
	const draft = (line: EntryRecord[]) => {
		const ids = STATE.ids as unknown as Record<string, never>;
		return new Importer({} as never, [...A, compaction], (id) => ids[id], new Set(), line).draft(compaction);
	};

	it("takes nothing back that Roam compacted, and is only shown", () => {
		const { head, model, kind } = draft([...LINE, roam(5, "user", "sum", { kind: "pi.compaction", head: 4 })]);
		assert.deepEqual([head, model, kind], [undefined, undefined, "locbt.cli-sync.note"]);
	});

	it("keeps Roam's summary, also when the CLI's starts later", () => {
		const state = { a1: 1, a2: 6 } as unknown as Record<string, never>;
		const line = [LINE[0]!, roam(2, "user", "sum", { kind: "pi.compaction", head: 1 }), roam(6, "assistant", "a")];
		const { head } = new Importer({} as never, [...A, compaction], (id) => state[id], new Set(), line).draft(compaction);
		assert.equal(head, undefined);
	});

	it("counts when it cuts nothing unread", () => {
		assert.equal(draft(LINE).head, 2);
	});

	it("drops no turn it says nothing of", () => {
		const before = [LINE[0]!, roam(2, "assistant", "unread"), roam(3, "user", "q2")];
		const state = { a1: 1, a2: 3 } as unknown as Record<string, never>;
		assert.equal(new Importer({} as never, [...A, compaction], (id) => state[id], new Set(), before).draft(compaction).head, undefined);
	});
});

describe("planExport", () => {
	it("sets the CLI's model after a write that was cut short before it", () => {
		const cut = session(...A, ...ROAMS);
		const added = planExport(cut, ROAM, STATE, LINE, MODEL);
		assert.deepEqual(added.map(({ type, provider, parentId }) => [type, provider, parentId]), [["model_change", "p", R4]]);
		assert.deepEqual(planExport(session(...A, ...ROAMS, ...added), ROAM, STATE, LINE, MODEL), []);
	});
});

describe("the session's name", () => {
	const named = (id: string, name: string, more: object = {}): CliEntry => ({ type: "session_info", id, parentId: null, timestamp: HEADER.timestamp, name, ...more });

	it("is the CLI's when it was given just before Roam's was written", () => {
		const raced = session(named("n1", "A"), named("n2", "C"), nameEntry(session(named("n1", "A")), "B", "A", "roam"));
		assert.deepEqual(sessionName(raced), { name: "C", shown: "B", by: "cli" });
		const mended = session(...raced.entries, nameEntry(raced, "C", "C", "cli"));
		assert.deepEqual(sessionName(mended), { name: "C", shown: "C", by: "cli" });
	});

	it("is Roam's when that was written over the CLI's", () => {
		const file = session(named("n1", "A"));
		assert.deepEqual(sessionName(session(...file.entries, nameEntry(file, "B", "A", "roam"))), { name: "B", shown: "B", by: "roam" });
	});
});

describe("the CLI's files", () => {
	it("take a large turn in one write, which no line of the CLI's can tear", async () => {
		const folder = await mkdtemp(join(tmpdir(), "cli-sync-"));
		try {
			const file = join(folder, "t_cli.jsonl");
			for (let run = 0; run < 5; run++) {
				await rm(file, { force: true });
				await createSession(file, HEADER, A);
				const read = (await readSession(file))!;
				const writing = appendEntries(file, read, [cliEntry("big", "a2", "user", "x".repeat(20_000_000))]);
				while ((await stat(file)).size === read.size) await new Promise((done) => setImmediate(done));
				appendFileSync(file, `${JSON.stringify(cliEntry("typed", "a2", "user", "typed"))}\n`);
				assert.equal(await writing, true);
				assert.deepEqual(ids((await readSession(file))!.entries), ["a1", "a2", "big", "typed"]);
			}
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});

	it("are left as they were when a write is cut short, with no space for a line break either", async () => {
		const folder = await mkdtemp(join(tmpdir(), "cli-sync-"));
		try {
			const file = join(folder, "t_cli.jsonl");
			await createSession(file, HEADER, A);
			const before = await readFile(file, "utf8");
			const module = JSON.stringify(new URL("../cli-file.ts", import.meta.url).href);
			const typed = `${JSON.stringify(cliEntry("typed", "a2", "user", "typed"))}\n`;
			const script = `
				const { default: fs } = await import("node:fs");
				const { syncBuiltinESMExports } = await import("node:module");
				const { writeSync } = fs;
				if (process.env.TYPED) {
					fs.writeSync = (...args) => {
						fs.writeSync = writeSync;
						syncBuiltinESMExports();
						fs.appendFileSync(${JSON.stringify(file)}, process.env.TYPED);
						return writeSync(...args);
					};
					syncBuiltinESMExports();
				}
				const { appendEntries, readSession } = await import(${module});
				const file = ${JSON.stringify(file)};
				const big = { type: "custom", id: "big", parentId: null, timestamp: "", text: "x".repeat(200_000) };
				const error = await appendEntries(file, await readSession(file), [big]).then(() => undefined, (error) => error);
				console.log(error?.message);`;
			const args = ["--import", "@earendil-works/pi-roam/v1/testing/register", "--input-type=module", "-e", script];
			// The system's own limit on a file's size cuts the write as a full disk does.
			// With a line of the CLI's that lands after the size was checked and before the write, and without.
			for (const line of ["", typed]) {
				const { stdout } = spawnSync("sh", ["-c", 'ulimit -f 16; exec "$0" "$@"', process.execPath, ...args], {
					encoding: "utf8",
					env: { ...process.env, TYPED: line },
				});
				assert.match(stdout, /only [1-9]\d* of \d+ bytes could be written/);
				assert.equal(await readFile(file, "utf8"), before + line);
			}
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});

	it("are only those in the CLI's folder, and an append reaches no other that took a file's place", async () => {
		const folder = await mkdtemp(join(tmpdir(), "cli-sync-"));
		try {
			const sessions = join(folder, "sessions");
			await mkdir(join(sessions, "--w--"), { recursive: true });
			await mkdir(join(folder, "elsewhere"));
			await symlink(join(folder, "elsewhere"), join(sessions, "--x--"));
			assert.equal(await isInside(sessions, join(sessions, "--w--", "t_cli.jsonl")), true);
			assert.equal(await isInside(sessions, join(sessions, "--new--", "t_cli.jsonl")), true);
			assert.equal(await isInside(sessions, join(sessions, "--x--", "t_cli.jsonl")), false);
			const file = join(sessions, "--w--", "t_cli.jsonl");
			await createSession(file, HEADER, A);
			const read = (await readSession(file))!;
			await createSession(`${file}2`, HEADER, A);
			await rename(`${file}2`, file);
			assert.equal(await appendEntries(file, read, ROAMS), false);
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});

	it("are made whole and never replaced, appended to only as they were read, and never made again or through a link", async () => {
		const folder = await mkdtemp(join(tmpdir(), "cli-sync-"));
		try {
			const file = join(folder, "t_cli.jsonl");
			await createSession(file, HEADER, A);
			await assert.rejects(createSession(file, HEADER, []), { code: "EEXIST" });
			assert.deepEqual(await readdir(folder), ["t_cli.jsonl"]);
			const read = (await readSession(file))!;
			assert.equal(await appendEntries(file, read, ROAMS), true);
			assert.equal(await appendEntries(file, read, ROAMS), false, "it grew since");
			const linked = join(folder, "t_link.jsonl");
			await symlink(file, linked);
			await assert.rejects(readSession(linked), { code: "ELOOP" });
			await assert.rejects(appendEntries(linked, read, ROAMS), { code: "ELOOP" });
			await rm(file);
			assert.equal(await appendEntries(file, read, ROAMS), false);
			await assert.rejects(access(file));
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});
});

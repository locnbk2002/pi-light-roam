// The sync end to end: a real server and session workers with a scripted model, and the CLI's own session code.
import assert from "node:assert/strict";
import { appendFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { type FolderPath, type SessionId, sessionOf, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { nameEntry, readSession } from "../cli-file.ts";
import { TREE_MOVE } from "../contract.ts";
import { PairStore } from "../store.ts";
import { type Cli, eventually, type World, world } from "./world.ts";

/** How many cases of a group run at a time: they mostly wait, for the files to settle and for the workers. */
const AT_ONCE = { concurrency: 2 };

/** A case in a world of its own, whose model answers with `script`; beside `all` of Pi Roam's own plugins if asked. */
const inWorld = (title: string, script: readonly string[], run: (w: World) => Promise<void>, all = false) =>
	it(title, async () => {
		const w = await world(script, all);
		const failures: unknown[] = [];
		const noted = (error: unknown) => void failures.push(error);
		await run(w).catch(noted);
		failures.push(...w.t.errors.map((error) => new Error("the server reported a failure", { cause: error })));
		await w.close().catch(noted);
		if (failures.length > 1) throw new AggregateError(failures, "the case, its server or its end failed");
		if (failures.length === 1) throw failures[0];
	});

const quiet = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Waits until a session says exactly `lines`. */
const says = (w: World, session: SessionId, lines: string[]) =>
	settles(() => w.said(session), lines);

/** Waits until the CLI, started now on `file`, reads exactly `lines`. */
const cliReads = (w: World, file: string, lines: string[]) => settles(async () => w.cli(file).reads(), lines);

async function settles(read: () => Promise<string[]>, lines: string[]): Promise<void> {
	let last: string[] = [];
	await eventually(JSON.stringify(lines), async () => {
		last = await read();
		return JSON.stringify(last) === JSON.stringify(lines);
	}).catch(() => assert.deepEqual(last, lines));
}

/** Makes a session in Roam that works in the CLI's folder. */
const roamSession = (w: World, name: string) =>
	w.asServer(async (ctx) => {
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
		const input = {
			location: { kind: "folder", location: { machine: machine as never, folder: w.work as never } },
		} as const;
		const by = { kind: "person", person: w.owner.person } as const;
		const things = await ctx.get(Things, {});
		return sessionOf((await makeWorkspace(things, SessionWorkspace, { workspace: w.pi, name, input, by }, ctx)).workspace);
	});

/** Makes a project of the person's for `folder`. */
const projectFor = (w: World, name: string, folder: string) =>
	w.asServer(async (ctx) => {
		const by = { kind: "person", person: w.owner.person } as const;
		const input = { folder: folder as FolderPath };
		return (await makeWorkspace(await ctx.get(Things, {}), Project, { workspace: w.pi, name, input, by }, ctx)).workspace;
	});

describe("a session begun in the CLI", AT_ONCE, () => {
	inWorld("goes on in Roam, and then in the CLI again, with every turn on both sides", ["Roam's answer."], async (w) => {
		const cli = w.cli();
		cli.user("Fix the login\nIt is broken");
		cli.call("c1");
		cli.result("c1", "login.ts");
		cli.answer("Fixed.");
		const session = await w.sessionOfCli(cli.id);
		const begun = ["user: Fix the login\nIt is broken", "assistant: [toolCall]", "toolResult: login.ts", "assistant: Fixed."];
		await says(w, session, begun);
		assert.equal(await w.nameOf(session), "Fix the login");
		const info = await w.asServer(async (ctx) => (await ctx.get(Workspace, { workspace: session })).info.value);
		assert.equal(info.present && info.private, true, "nobody else reads it until the owner shares it");

		await w.ask(session, "Add a test");
		const both = [...begun, "user: Add a test", "assistant: Roam's answer."];
		await cliReads(w, cli.file, both);

		const resumed = w.cli(cli.file);
		assert.deepEqual(resumed.manager.buildSessionContext().model, { provider: "claude-bridge", modelId: "claude-opus-5-6" });
		resumed.user("Thanks");
		resumed.answer("You're welcome.");
		await says(w, session, [...both, "user: Thanks", "assistant: You're welcome."]);
	}, true);

	inWorld("crosses a turn only once it is done", ["-"], async (w) => {
		const cli = w.cli();
		cli.user("One");
		cli.answer("1");
		const session = await w.sessionOfCli(cli.id);
		await says(w, session, ["user: One", "assistant: 1"]);
		cli.user("Two");
		cli.call("c2");
		await quiet(2500);
		assert.deepEqual(await w.said(session), ["user: One", "assistant: 1"]);
		cli.result("c2", "ok");
		cli.answer("2");
		await says(w, session, ["user: One", "assistant: 1", "user: Two", "assistant: [toolCall]", "toolResult: ok", "assistant: 2"]);
	});

	inWorld("keeps both sides' turns when a CLI that was open all along goes on without Roam's", ["From Roam."], async (w) => {
		const open = w.cli();
		open.user("One");
		open.answer("1");
		const session = await w.sessionOfCli(open.id);
		await says(w, session, ["user: One", "assistant: 1"]);
		await w.ask(session, "Asked in Roam");
		await cliReads(w, open.file, ["user: One", "assistant: 1", "user: Asked in Roam", "assistant: From Roam."]);

		open.user("Two");
		open.answer("2");
		const merged = ["user: One", "assistant: 1", "user: Asked in Roam", "assistant: From Roam.", "user: Two", "assistant: 2"];
		await says(w, session, merged);
		await cliReads(w, open.file, merged);
		open.user("Three");
		open.answer("3");
		await says(w, session, [...merged, "user: Three", "assistant: 3"]);
		await cliReads(w, open.file, [...merged, "user: Three", "assistant: 3"]);
		// Each entry stands in the file at most twice: where the CLI wrote it, and on the merged branch.
		const text = await readFile(open.file, "utf8");
		assert.equal(text.split("Asked in Roam").length - 1, 1);
		assert.ok(text.split('"text":"2"').length - 1 <= 2, text);
	});

	inWorld("follows the CLI back to an earlier turn", ["From Roam."], async (w) => {
		const cli = w.cli();
		cli.user("One");
		const first = cli.answer("1");
		cli.user("Wrong way");
		cli.answer("Oops");
		const session = await w.sessionOfCli(cli.id);
		await says(w, session, ["user: One", "assistant: 1", "user: Wrong way", "assistant: Oops"]);
		cli.manager.branch(first);
		cli.user("Right way");
		cli.answer("Good");
		const branch = ["user: One", "assistant: 1", "user: Right way", "assistant: Good"];
		await says(w, session, ["user: One", "assistant: 1", "user: Wrong way", "assistant: Oops", ...branch]);
		await cliReads(w, cli.file, branch);
		await w.ask(session, "And now?");
		await cliReads(w, cli.file, [...branch, "user: And now?", "assistant: From Roam."]);
	});

	inWorld("follows a /tree move over Roam's own turns, told by the CLI's extension, before anything is said there", ["First.", "Second.", "Not rewound."], async (w) => {
		const session = await roamSession(w, "Tree");
		await w.ask(session, "One");
		await w.ask(session, "Two");
		const file = await eventually("the file", async () => (await w.files())[0]);
		await cliReads(w, file, ["user: One", "assistant: First.", "user: Two", "assistant: Second."]);
		const cli = w.cli(file);
		const left = cli.manager.getLeafId()!;
		const first = cli.manager.getEntries().find((entry) => JSON.stringify(entry).includes("First."))!;
		cli.manager.branch(first.id);
		cli.manager.appendCustomEntry(TREE_MOVE, { from: left });
		const line = ["user: One", "assistant: First.", "user: Two", "assistant: Second."];
		await says(w, session, [...line, "user: One", "assistant: First."]);
		await w.ask(session, "Instead");
		// The scripted model answers by how many answers it reads: one, so the turn that was left is out of its context.
		await cliReads(w, file, ["user: One", "assistant: First.", "user: Instead", "assistant: Second."]);
	});

	inWorld("loses and doubles no turn when both sides write at once", ["roam-answer."], async (w) => {
		const rounds = 6;
		const cli = w.cli();
		cli.user("Begin");
		cli.answer("Begun");
		const session = await w.sessionOfCli(cli.id);
		await says(w, session, ["user: Begin", "assistant: Begun"]);
		const typing = (async () => {
			for (let at = 0; at < 60; at++) {
				cli.user(`cli-ask-${at}.`);
				await quiet(Math.random() * 40);
				cli.answer(`cli-answer-${at}.`);
				await quiet(Math.random() * 120);
			}
		})();
		for (let at = 0; at < rounds; at++) await w.ask(session, `roam-ask-${at}.`);
		await typing;
		const wanted = [
			...Array.from({ length: 60 }, (_, at) => [`user: cli-ask-${at}.`, `assistant: cli-answer-${at}.`]).flat(),
			...Array.from({ length: rounds }, (_, at) => [`user: roam-ask-${at}.`, "assistant: roam-answer."]).flat(),
			"user: Begin",
			"assistant: Begun",
		].sort();
		await settles(async () => (await w.said(session)).sort(), wanted);
		await settles(async () => w.cli(cli.file).reads().sort(), wanted);
		assert.deepEqual(w.cli(cli.file).reads(), await w.said(session), "both sides hold one order");
	});

	inWorld("carries a compaction over, and the turns after it", ["From Roam."], async (w) => {
		const cli = w.cli();
		cli.user("Long ago");
		cli.answer("Yes");
		const kept = cli.user("Recent");
		cli.answer("Sure");
		cli.manager.appendCompaction("They talked long ago.", kept, 1000);
		cli.user("Next");
		cli.answer("Done");
		const session = await w.sessionOfCli(cli.id);
		await eventually("the last turn", async () => (await w.said(session)).at(-1) === "assistant: Done");
		await w.ask(session, "More");
		await cliReads(w, cli.file, [
			"summary: They talked long ago.",
			"user: Recent",
			"assistant: Sure",
			"user: Next",
			"assistant: Done",
			"user: More",
			"assistant: From Roam.",
		]);
	});

	inWorld("gets no session for a subagent's run, a folder that is gone, or a session without an answer", ["-"], async (w) => {
		const subagent = w.cli();
		subagent.user(`<file name="${w.home}/.pi/agent/sessions/x/artifacts/1/task.md">\nDo it`);
		subagent.answer("Done");
		const unanswered = w.cli();
		unanswered.user("Hello?");
		const other = w.cli();
		other.user("Hi");
		other.answer("Hello");
		await w.sessionOfCli(other.id);
		await quiet(1500);
		const pairs = await Promise.all(
			[subagent, unanswered].map((cli) =>
				w.asServer(async (ctx) => (await ctx.get((await import("../store.ts")).PairStore, {})).byCli({ cli: cli.id }, ctx)),
			),
		);
		assert.deepEqual(pairs, [null, null]);
	});

	inWorld("lands in the project of its folder", ["-"], async (w) => {
		const project = await projectFor(w, "Work", w.work);
		const cli = w.cli();
		cli.user("Hi");
		cli.answer("Hello");
		const session = await w.sessionOfCli(cli.id);
		const parent = await w.asServer(async (ctx) => (await ctx.get(Workspace, { workspace: session })).info.value.parent);
		assert.equal(parent, project);
	});
});

describe("the place of a session begun in the CLI", AT_ONCE, () => {
	const place = (w: World, session: SessionId) =>
		w.asServer(async (ctx) => {
			const parent = (await ctx.get(Workspace, { workspace: session })).info.value.parent!;
			return { parent, info: (await ctx.get(Workspace, { workspace: parent })).info.value };
		});

	inWorld("is one project for its folder, not one of a folder above that the plugin made, nor two", ["-"], async (w) => {
		const above = w.cli();
		above.user("Hi");
		above.answer("Hello");
		const top = await place(w, await w.sessionOfCli(above.id));
		assert.deepEqual([top.info.name, top.info.present && top.info.private], ["work", true]);
		const inner = await Promise.all(
			[1, 2, 3].map(async () => {
				const cli = w.cli(undefined, "inner");
				cli.user("Hi");
				cli.answer("Hello");
				return place(w, await w.sessionOfCli(cli.id));
			}),
		);
		assert.deepEqual(inner.map(({ info }) => info.name), ["inner", "inner", "inner"]);
		assert.equal(new Set(inner.map(({ parent }) => parent)).size, 1);
		assert.equal((await place(w, await w.sessionOfCli(above.id))).parent, top.parent);
	});

	/** A session in Global paired with `cli`, as 0.1.0 left it. */
	const flat = async (w: World, cli: Cli) => {
		const session = await roamSession(w, "Flat");
		await w.asServer(async (ctx) => {
			const pair = { cli: cli.id, session, file: cli.file, size: 0, name: "Flat", gone: false };
			await (await ctx.get(PairStore, {})).add(pair, ctx);
		});
		return session;
	};
	const imported = async (w: World, below = "") => {
		const cli = w.cli(undefined, below);
		cli.user("Hi");
		cli.answer("Hello");
		return (await place(w, await w.sessionOfCli(cli.id))).parent;
	};

	inWorld("is the person's project once there is one, and a restored one of the plugin's takes no folder below", ["-"], async (w) => {
		const first = await imported(w);
		const archive = (archived: boolean) =>
			w.asOwner(async (ctx) => {
				const top = await ctx.get(Workspace, { workspace: w.pi });
				await withTicks(top, "move")!.archiveWorkspace({ workspace: first, archived }, ctx);
			});
		await archive(true);
		assert.notEqual(await imported(w), first);
		await archive(false);
		const inner = await imported(w, "inner");
		assert.equal(await w.nameOf(inner as string as SessionId), "inner");
		const own = await projectFor(w, "Mine", w.work);
		assert.equal(await imported(w), own);
	});

	inWorld("doesn't move an earlier session to where someone else could read it, and syncs it all the same", ["-"], async (w) => {
		const stays = async (below: string) => {
			const cli = w.cli(undefined, below);
			const session = await flat(w, cli);
			cli.user("Hi");
			cli.answer("Hello");
			await says(w, session, ["user: Hi", "assistant: Hello"]);
			assert.equal((await place(w, session)).parent, w.pi);
		};
		await imported(w, "made");
		await stays("made");
		await projectFor(w, "Mine", w.work);
		await stays("");
	});

	inWorld("doesn't hold up an earlier session whose folder is gone", ["-"], async (w) => {
		const cli = w.cli(undefined, "gone");
		const session = await flat(w, cli);
		await rm(join(w.work, "gone"), { recursive: true });
		cli.user("Hi");
		cli.answer("Hello");
		await says(w, session, ["user: Hi", "assistant: Hello"]);
		assert.equal((await place(w, session)).parent, w.pi);
	});

	inWorld("is given once to one an earlier version left in Global, and then is the person's to change", ["-"], async (w) => {
		const cli = w.cli();
		const session = await flat(w, cli);
		cli.user("Hi");
		cli.answer("Hello");
		const project = await eventually("its project", async () => {
			const { parent, info } = await place(w, session);
			return parent !== w.pi && info.name === "work" && parent;
		});
		await says(w, session, ["user: Hi", "assistant: Hello"]);
		await w.asOwner(async (ctx) => {
			await withTicks(await ctx.get(Workspace, { workspace: project }), "move")!.moveWorkspace({ workspace: session, to: w.pi }, ctx);
		});
		cli.user("More");
		cli.answer("Sure");
		await says(w, session, ["user: Hi", "assistant: Hello", "user: More", "assistant: Sure"]);
		assert.equal((await place(w, session)).parent, w.pi);
	});
});

describe("a session begun in Roam", AT_ONCE, () => {
	inWorld("is there for the CLI to resume, on the CLI's own model, and goes on in Roam", ["Hello from Roam.", "Again."], async (w) => {
		const session = await roamSession(w, "Errands");
		assert.deepEqual(await w.files(), []);
		await w.ask(session, "Hi");
		const [file] = await eventually("the file", async () => {
			const files = await w.files();
			return files.length > 0 && files;
		});
		await cliReads(w, file!, ["user: Hi", "assistant: Hello from Roam."]);
		await eventually("its name", async () => w.cli(file).manager.getSessionName() === "Errands");
		const cli = w.cli(file);
		assert.equal(cli.id, session);
		assert.equal(cli.manager.getCwd(), w.work);
		cli.user("From the CLI");
		cli.answer("Right.");
		const all = ["user: Hi", "assistant: Hello from Roam.", "user: From the CLI", "assistant: Right."];
		await says(w, session, all);
		await w.ask(session, "Back");
		await cliReads(w, file!, [...all, "user: Back", "assistant: Again."]);
	});
});

describe("names, removal and what is left alone", AT_ONCE, () => {
	inWorld("carries a new name over from either side", ["-"], async (w) => {
		const cli = w.cli();
		cli.user("One");
		cli.answer("1");
		const session = await w.sessionOfCli(cli.id);
		await says(w, session, ["user: One", "assistant: 1"]);
		cli.manager.appendSessionInfo("Named in the CLI");
		await eventually("the CLI's name", async () => (await w.nameOf(session)) === "Named in the CLI");
		await w.asOwner(async (ctx) => {
			await withTicks(await ctx.get(Workspace, { workspace: session }), "rename")!.setName({ name: "Named in Roam" }, ctx);
		});
		cli.user("Two");
		cli.answer("2");
		await eventually("Roam's name", async () => w.cli(cli.file).manager.getSessionName() === "Named in Roam");
		await quiet(1500);
		assert.equal(await w.nameOf(session), "Named in Roam");
	});

	inWorld("lets a newer name of Roam's stand when an earlier one lands in the file late", ["-"], async (w) => {
		const cli = w.cli();
		cli.user("One");
		cli.answer("1");
		const session = await w.sessionOfCli(cli.id);
		await eventually("both in step", async () => (await w.pairOf(session))!.size > 0);
		await w.asOwner(async (ctx) => {
			await withTicks(await ctx.get(Workspace, { workspace: session }), "rename")!.setName({ name: "Newer" }, ctx);
		});
		const read = (await readSession(cli.file))!;
		await appendFile(cli.file, `${JSON.stringify(nameEntry(read, "Earlier", undefined, "roam"))}\n`);
		await eventually("the newer name", async () => w.cli(cli.file).manager.getSessionName() === "Newer");
		await quiet(1000);
		assert.equal(await w.nameOf(session), "Newer");
	});

	inWorld("carries a rename in Roam over while nothing else changes", ["-"], async (w) => {
		const cli = w.cli();
		cli.user("One");
		cli.answer("1");
		const session = await w.sessionOfCli(cli.id);
		await eventually("both in step", async () => (await w.pairOf(session))!.size > 0);
		await w.asOwner(async (ctx) => {
			await withTicks(await ctx.get(Workspace, { workspace: session }), "rename")!.setName({ name: "Idle" }, ctx);
		});
		await eventually("the name", async () => w.cli(cli.file).manager.getSessionName() === "Idle");
	});

	inWorld("doesn't write a file again that was deleted, nor grow one that is in step", ["Still here."], async (w) => {
		const cli = w.cli();
		cli.user("One");
		cli.answer("1");
		const session = await w.sessionOfCli(cli.id);
		await says(w, session, ["user: One", "assistant: 1"]);
		await eventually("both in step", async () => (await w.pairOf(session))!.size > 0);
		const before = await readFile(cli.file, "utf8");
		// A line the CLI skips: the file changed, its turns didn't.
		await appendFile(cli.file, "\n");
		await quiet(2500);
		assert.equal(await readFile(cli.file, "utf8"), `${before}\n`);
		await rm(cli.file);
		await w.ask(session, "Are you there?");
		await quiet(1500);
		assert.deepEqual(await w.files(), []);
	});
});

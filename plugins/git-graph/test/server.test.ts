// The graph on a real server, about real repositories on its device: what each question answers, who may ask it, and
// that a repository's configuration runs nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type PiRoamPrincipal,
	type Reference,
	type Rung,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	person,
	refused,
	type TestServer,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { UNUSED_BUILT_INS } from "../../../scripts/test/unused-built-ins.ts";
import { GitGraph, LABELS_MAX, PATCH_MAX, REPOSITORIES_MAX, type Row, type Span, WORKING } from "../contract.ts";
import { between, onceBefore } from "./between.ts";
import { inFolder, longHistory, type Repo, repository } from "./repos.ts";
import { ROOT, sessionIn, thisDevice } from "./world.ts";

let server: TestServer;
let machine: MachineId;
let home: { readonly workspace: WorkspaceId; readonly session: SessionId };
/** The graph of a session at home, as the owner asks it. */
let graph: Reference<typeof GitGraph>;

before(async () => {
	server = await testServer({ plugins: [ROOT], leaveOut: UNUSED_BUILT_INS }, context);
	machine = await thisDevice(server);
	home = await sessionIn(server, server.home);
	graph = await graphOf(await owner(server, context), home.session);
});
after(() => server.close(context));

async function graphOf(principal: PiRoamPrincipal, session: SessionId) {
	return (await server.client(principal, context)).get(GitGraph, { session }, context);
}

type Written = Parameters<NodeExecutionEnv["writeFile"]>;
type Executed = Parameters<NodeExecutionEnv["exec"]>;

let folders = 0;

/** A new, empty folder on the device. */
function folder(): string {
	const path = join(server.home, `case-${++folders}`);
	mkdirSync(path);
	return path;
}

/** The questions about the repository in `path`. */
function about(path: string, of: Reference<typeof GitGraph> = graph) {
	const at = { machine, root: path as FolderPath };
	const page = async (branches?: string[], skip = 0, limit = 1000) => {
		const { mark } = await of.status(at, context);
		const ask = { ...at, mark, skip, limit, ...(branches === undefined ? {} : { branches }) };
		const answer = await of.log(ask, context);
		if (answer.kind !== "rows") throw new Error("the branches moved");
		return answer;
	};
	return {
		at,
		status: () => of.status(at, context),
		page,
		rows: async (branches?: string[]) => (await page(branches)).rows,
		commit: (hash: string) => of.commit({ ...at, hash }, context),
		files: async (span: Span) => (await of.files({ ...at, span }, context)).files,
		patch: async (span: Span, path: string, previous?: string) =>
			(await of.patch({ ...at, span, path, ...(previous === undefined ? {} : { previous }) }, context)).text,
		find: async (text: string, branches?: string[]) =>
			(await of.find({ ...at, text, ...(branches === undefined ? {} : { branches }) }, context)).found,
	};
}

const subjects = (rows: readonly Row[]) => rows.map(({ subject }) => subject);
const labels = (row: Row | undefined) => row?.labels.map(({ kind, name }) => `${kind} ${name}`);

describe("the rows", () => {
	it("tells an octopus merge with all its parents, children first", async () => {
		const repo = repository(folder());
		const base = repo.commit("Base", { a: "a\n" });
		const tips = ["one", "two", "three"].map((name) => {
			repo.git("checkout", "--quiet", "-b", name, base);
			return repo.commit(`On ${name}`, { [name]: "x\n" });
		});
		repo.git("checkout", "--quiet", "main");
		repo.commit("On main", { main: "x\n" });
		const main = repo.git("rev-parse", "HEAD");
		repo.git("merge", "--quiet", "--no-ff", "-m", "All of them", "one", "two", "three");
		const rows = await about(repo.folder).rows();
		assert.deepEqual(subjects(rows), ["All of them", "On main", "On three", "On two", "On one", "Base"]);
		assert.deepEqual(rows[0]?.parents, [main, ...tips]);
		assert.deepEqual(labels(rows[0]), ["head HEAD", "branch main"]);
		assert.equal(rows[0]?.author, "Ada");
	});

	it("tells branches without a common start", async () => {
		const repo = repository(folder());
		repo.commit("First root", { a: "a\n" });
		repo.git("checkout", "--quiet", "--orphan", "other");
		repo.commit("Second root");
		const rows = await about(repo.folder).rows();
		assert.deepEqual(subjects(rows), ["Second root", "First root"]);
		assert.deepEqual(
			rows.map(({ parents }) => parents),
			[[], []],
		);
	});

	it("shows a detached HEAD, also on a commit no branch has", async () => {
		const repo = repository(folder());
		repo.commit("Base");
		repo.git("checkout", "--quiet", "--detach");
		const alone = repo.commit("Alone");
		const of = about(repo.folder);
		const [status, rows] = [await of.status(), await of.rows()];
		assert.deepEqual([status.head, status.branch], [alone, ""]);
		assert.deepEqual(rows.map(labels), [["head HEAD"], ["branch main"]]);
		assert.equal((await of.page(["refs/heads/main"])).head, false, "it is not in main's history");
	});

	it("shows an empty repository, and its first files", async () => {
		const repo = repository(folder());
		const of = about(repo.folder);
		const status = await of.status();
		assert.deepEqual([status.head, status.branch, status.changes], ["", "main", 0]);
		assert.deepEqual(await of.page(), { kind: "rows", rows: [], head: false });
		assert.deepEqual((await graph.branches(of.at, context)).branches, []);
		assert.deepEqual(await of.find("x"), []);
		repo.write({ a: "a\n", b: "b\n" });
		repo.git("add", "a");
		assert.equal((await of.status()).changes, 2);
		const files = await of.files({ to: WORKING });
		assert.deepEqual(
			files.map(({ path, status }) => [path, status]),
			[
				["a", "added"],
				["b", "added"],
			],
		);
		assert.match(await of.patch({ to: WORKING }, "a"), /\+a/);
	});

	it("labels branches, remote branches, tags and HEAD, and puts stashes on their commits", async () => {
		const repo = repository(folder());
		const base = repo.commit("Base", { a: "a\n" });
		repo.git("tag", "light");
		repo.git("tag", "-a", "-m", "Heavy", "heavy");
		repo.git("update-ref", "refs/remotes/origin/main", base);
		repo.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
		repo.write({ a: "stashed\n", fresh: "new\n" });
		repo.git("stash", "push", "--quiet", "--include-untracked", "-m", "for later");
		repo.commit("Next", { b: "b\n" });
		const of = about(repo.folder);
		const rows = await of.rows();
		assert.deepEqual(
			rows.map(({ kind, subject }) => [kind, subject]),
			[
				["commit", "Next"],
				["stash", "On main: for later"],
				["commit", "Base"],
			],
		);
		assert.deepEqual(rows[1]?.parents, [base]);
		assert.deepEqual(labels(rows[2]), ["remote origin/main", "tag heavy", "tag light"]);
		const files = await of.files({ to: rows[1]!.hash });
		assert.deepEqual(
			files.map(({ path, status }) => [path, status]),
			[
				["a", "modified"],
				["fresh", "added"],
			],
		);
		assert.match(await of.patch({ to: rows[1]!.hash }, "fresh"), /\+new/);
	});

	it("bounds the labels of one commit and counts the rest", async () => {
		const repo = repository(folder());
		const hash = repo.commit("Base");
		const tags = Array.from({ length: LABELS_MAX + 5 }, (_, at) => `create refs/tags/t${at} ${hash}\n`);
		repo.feed(tags.join(""), "update-ref", "--stdin");
		const [row] = await about(repo.folder).rows();
		assert.deepEqual([row?.labels.length, row?.more], [LABELS_MAX, 7]);
	});

	it("shows only the chosen branches, by names the repository has", async () => {
		const repo = repository(folder());
		repo.commit("Base");
		repo.git("checkout", "--quiet", "-b", "side");
		repo.commit("Side");
		repo.git("checkout", "--quiet", "main");
		repo.commit("Main");
		const of = about(repo.folder);
		assert.deepEqual(subjects(await of.rows(["refs/heads/side"])), ["Side", "Base"]);
		assert.deepEqual(subjects(await of.rows(["refs/heads/main", "refs/heads/side"])), ["Main", "Side", "Base"]);
		assert.deepEqual(await of.rows(["refs/heads/gone"]), []);
		assert.deepEqual(await of.rows(["refs/heads/main..side"]), []);
		await refused(of.rows(["--all"]), "invalid");
	});
});

describe("a large history", () => {
	it("comes in pages without a gap, and says when the branches moved", async () => {
		const repo = repository(folder());
		longHistory(repo, 2500);
		const of = about(repo.folder);
		const first = await of.page(undefined, 0, 1000);
		assert.equal(first.next, 1000);
		const second = await of.page(undefined, 1000, 1000);
		const third = await of.page(undefined, second.next, 1000);
		assert.equal(third.next, undefined);
		const all = subjects([...first.rows, ...second.rows, ...third.rows]);
		assert.deepEqual(
			all,
			Array.from({ length: 2500 }, (_, at) => `Commit ${2500 - at}`),
		);
		const { mark } = await of.status();
		repo.commit("One more");
		const late = await graph.log({ ...of.at, mark, skip: 1000, limit: 1000 }, context);
		assert.equal(late.kind, "moved");
	});

	it("says that a shallow history moved when more of it was fetched", async () => {
		const origin = repository(folder());
		longHistory(origin, 5);
		const path = join(folder(), "shallow");
		origin.git("clone", "--quiet", "--depth=1", `file://${origin.folder}`, path);
		const of = about(path);
		const { mark } = await of.status();
		assert.deepEqual(subjects(await of.rows()), ["Commit 5"]);
		// While the rows are read: they are still those of the state before.
		const deepens = onceBefore("--date-order", () => void inFolder(path).git("fetch", "--quiet", "--deepen=2"));
		const ask = { ...of.at, mark, skip: 0, limit: 10 };
		await between(deepens, async () => {
			const page = await graph.log(ask, context);
			assert.deepEqual(page.kind === "rows" && subjects(page.rows), ["Commit 5"]);
		});
		assert.equal((await graph.log(ask, context)).kind, "moved");
		assert.deepEqual(subjects(await of.rows()), ["Commit 5", "Commit 4", "Commit 3"]);
	});

	it("tells the rows of one state, also when a branch moves while it reads them", async () => {
		const repo = repository(folder());
		longHistory(repo, 6);
		const of = about(repo.folder);
		const { mark } = await of.status();
		const ask = { ...of.at, mark, skip: 2, limit: 2 };
		const moves = onceBefore("--date-order", () => repo.commit("Late"));
		await between(moves, async () => {
			const page = await graph.log(ask, context);
			assert.deepEqual(page.kind === "rows" && subjects(page.rows), ["Commit 4", "Commit 3"]);
		});
		assert.equal(repo.git("log", "-n1", "--format=%s"), "Late", "it moved meanwhile");
		assert.equal((await graph.log(ask, context)).kind, "moved");
	});

	it("refuses more rows than a page has", async () => {
		const repo = repository(folder());
		await refused(about(repo.folder).page(undefined, 0, 1001), "invalid");
	});
});

describe("a commit and a comparison", () => {
	it("tells a commit whole", async () => {
		const repo = repository(folder());
		const base = repo.commit("Base");
		const hash = repo.commit("Subject\n\nFirst line\nSecond line");
		const commit = await about(repo.folder).commit(hash);
		assert.equal(commit.message, "Subject\n\nFirst line\nSecond line");
		assert.deepEqual(
			[commit.parents, commit.author, commit.email, commit.cut],
			[[base], "Ada", "ada@example.com", false],
		);
		assert.deepEqual(
			commit.labels.map(({ name }) => name),
			["HEAD", "main"],
		);
	});

	it("compares a merge with its first parent, a first commit with nothing, two commits, and one with the disk", async () => {
		const repo = repository(folder());
		const base = repo.commit("Base", { kept: "1\n2\n3\n4\n5\n", moved: "a\nb\nc\nd\n" });
		repo.git("checkout", "--quiet", "-b", "side");
		repo.commit("Side", { side: "s\n" });
		repo.git("checkout", "--quiet", "main");
		repo.git("mv", "moved", "there");
		const main = repo.commit("Main", { kept: "1\n2\nthree\n4\n5\n" });
		repo.git("merge", "--quiet", "--no-ff", "-m", "Merge", "side");
		const merge = repo.git("rev-parse", "HEAD");
		repo.write({ kept: "1\n2\nthree\n4\nfive\n", fresh: "f\n" });
		const of = about(repo.folder);
		const names = async (span: Span) => (await of.files(span)).map(({ path, status }) => `${status} ${path}`);
		assert.deepEqual(await names({ to: merge }), ["added side"]);
		assert.deepEqual(await names({ to: base }), ["added kept", "added moved"]);
		assert.deepEqual(await of.files({ from: base, to: main }), [
			{ path: "kept", status: "modified", additions: 1, deletions: 1 },
			{ path: "there", previous: "moved", status: "renamed", additions: 0, deletions: 0 },
		]);
		assert.deepEqual(await names({ from: base, to: WORKING }), [
			"added fresh",
			"modified kept",
			"added side",
			"renamed there",
		]);
		assert.deepEqual(await names({ to: WORKING }), ["added fresh", "modified kept"]);
		assert.match(await of.patch({ to: WORKING }, "kept"), /-5\n\+five/);
		assert.match(await of.patch({ to: WORKING }, "fresh"), /new file mode[^]*\+f/);
		assert.match(await of.patch({ from: base, to: main }, "there", "moved"), /rename from moved\nrename to there/);
		await refused(of.files({ from: WORKING, to: base }), "invalid");
	});

	it("shows a conflict once", async () => {
		const repo = repository(folder());
		repo.commit("Base", { f: "base\n" });
		repo.git("checkout", "--quiet", "-b", "side");
		repo.commit("Side", { f: "side\n" });
		repo.git("checkout", "--quiet", "main");
		repo.commit("Main", { f: "main\n" });
		assert.throws(() => repo.git("merge", "side"));
		const files = await about(repo.folder).files({ to: WORKING });
		assert.deepEqual(
			files.map(({ path, status }) => [path, status]),
			[["f", "conflict"]],
		);
	});

	it("shows a file that Git no longer has, but the disk does, once and against the commit", async () => {
		const repo = repository(folder());
		const base = repo.commit("Base", { f: "one\n", moved: "a\nb\nc\nd\n" });
		repo.git("rm", "--quiet", "--cached", "f");
		repo.git("mv", "moved", "there");
		repo.git("commit", "--quiet", "-m", "Without them");
		repo.write({ f: "two\n", moved: "a\nb\nc\ne\n" });
		const of = about(repo.folder);
		assert.deepEqual(
			(await of.files({ from: base, to: WORKING })).map(({ path, status }) => [path, status]),
			[
				["f", "modified"],
				["moved", "modified"],
				["there", "renamed"],
			],
		);
		assert.match(await of.patch({ from: base, to: WORKING }, "f"), /-one\n\+two/);
		assert.match(await of.patch({ from: base, to: WORKING }, "moved"), /-d\n\+e/);
		assert.match(await of.patch({ to: WORKING }, "f"), /new file mode[^]*\+two/);
	});

	it("tells another edit that was staged again", async () => {
		const repo = repository(folder());
		repo.commit("Base", { f: "one\n" });
		const of = about(repo.folder);
		const marks = [];
		for (const text of ["two\n", "six\n"]) {
			repo.write({ f: text });
			repo.git("add", "f");
			marks.push((await of.status()).changesMark);
			assert.ok((await of.patch({ to: WORKING }, "f")).includes(`+${text}`));
		}
		assert.notEqual(marks[0], marks[1]);
	});

	it("tells another edit of a file that was changed already", async () => {
		const repo = repository(folder());
		repo.commit("Base", { f: "one\n" });
		repo.write({ f: "two\n", fresh: "one\n" });
		const of = about(repo.folder);
		const marks = [(await of.status()).changesMark];
		for (const file of ["f", "fresh"]) {
			writeFileSync(join(repo.folder, file), "six\n");
			utimesSync(join(repo.folder, file), 1000, 1000);
			marks.push((await of.status()).changesMark);
		}
		assert.equal(new Set(marks).size, 3);
		assert.equal((await of.status()).changesMark, marks[2], "the same while nothing changes");
	});

	it("cuts a very large patch at a line and says so", async () => {
		const repo = repository(folder());
		const hash = repo.commit("Large", { f: "0123456789\n".repeat(PATCH_MAX / 8) });
		const patch = await graph.patch({ ...about(repo.folder).at, span: { to: hash }, path: "f" }, context);
		assert.equal(patch.cut, true);
		assert.ok(patch.text.length <= PATCH_MAX && patch.text.endsWith("+0123456789\n"));
	});

	it("shows where an untracked link leads, never what is there", async () => {
		const repo = repository(folder());
		const base = repo.commit("Base", { was: "a file\n" });
		const outside = folder();
		// To a folder Git would add the other side's name, `null`.
		for (const name of ["secret", "null"]) writeFileSync(join(outside, name), "hidden words\n");
		repo.git("rm", "--quiet", "--cached", "was");
		rmSync(join(repo.folder, "was"));
		const links = { link: join(outside, "secret"), "to-folder": outside, nowhere: "/not/there", was: outside };
		const of = about(repo.folder);
		for (const [name, target] of Object.entries(links)) {
			symlinkSync(target, join(repo.folder, name));
			const patch = await of.patch({ to: WORKING }, name);
			assert.ok(patch.includes(`+${target}\n`) && !patch.includes("hidden words"), patch);
			assert.ok(!(await of.patch({ from: base, to: WORKING }, name)).includes("hidden words"));
		}
	});

	it("shows in a diff the one file alone where the other side has a folder of its name", async () => {
		const repo = repository(folder());
		const name = "[a]*?";
		// Long enough that no two of them are like each other.
		const text = (word: string) => `${word}\n`.repeat(5);
		const from = repo.commit("Base", {
			"up/in": text("up in"),
			"up/deep/in": text("up deep"),
			down: text("down"),
			[`${name}/in`]: text("odd in"),
			[`${name}/deep/in`]: text("odd deep"),
			"moves/a": text("moves"),
			"moves/b": text("stays behind"),
			goes: text("goes"),
		});
		for (const path of ["up", "down", name, "moves", "goes"]) rmSync(join(repo.folder, path), { recursive: true });
		repo.write({ up: text("now up"), "down/in": text("down in"), [name]: text("odd"), moves: text("moves") });
		repo.write({ "goes/in": text("goes"), "goes/other": text("other") });
		const of = about(repo.folder);
		const shown = async (span: Span, path: string, previous?: string) =>
			(await of.patch(span, path, previous)).match(/^(?:diff --git .*|[-+](?![-+]).*)$/gm)?.join("|");
		const one = (path: string, sign: string, word: string) =>
			[`diff --git a/${path} b/${path}`, ...Array<string>(5).fill(sign + word)].join("|");
		const look = async (span: Span) => {
			assert.equal(await shown(span, "up"), one("up", "+", "now up"));
			assert.equal(await shown(span, "up/in"), one("up/in", "-", "up in"));
			assert.equal(await shown(span, "down"), one("down", "-", "down"));
			assert.equal(await shown(span, "down/in"), one("down/in", "+", "down in"));
			assert.equal(await shown(span, name), one(name, "+", "odd"));
			assert.equal(await shown(span, "moves", "moves/a"), one("moves", "+", "moves"));
			assert.equal(await shown(span, "goes/in", "goes"), one("goes/in", "+", "goes"));
			for (const path of ["up/", "up/.", "down/", "./up", "moves/../up", "."])
				assert.equal(await of.patch(span, path), "", `${path} is no file`);
		};
		await look({ from, to: WORKING });
		const to = repo.commit("Turned around");
		await look({ from, to });
		await look({ from, to: WORKING });
	});

	it("shows a new file as Git will once it is added, and adds nothing", async () => {
		const repo = repository(folder());
		repo.commit("Base", { ".gitattributes": "*.bin -diff\n", f: "f\n" });
		repo.write({ "a/-": "dash\n", "x.bin": "text\n", empty: "", run: "#!/bin/sh" });
		chmodSync(join(repo.folder, "run"), 0o755);
		const objects = () => repo.git("count-objects");
		const before = [objects(), repo.git("status", "--porcelain")];
		const names = ["a/-", "x.bin", "empty", "run"];
		const shown: string[] = [];
		for (const name of names) shown.push(await about(repo.folder).patch({ to: WORKING }, name));
		assert.deepEqual([objects(), repo.git("status", "--porcelain")], before);
		repo.git("add", "--all");
		const added = names.map((name) => repo.git("diff", "--cached", "--src-prefix=a/", "--dst-prefix=b/", "--", name));
		assert.deepEqual(
			shown.map((patch) => patch.trim()),
			added,
		);
	});

	it("refuses a hash the repository does not have, and what is no hash", async () => {
		const repo = repository(folder());
		const hash = repo.commit("Base", { f: "f\n" });
		const of = about(repo.folder);
		await refused(of.commit("0".repeat(40)), "invalid");
		await refused(of.commit(repo.git("rev-parse", "HEAD^{tree}")), "invalid");
		await refused(of.commit("HEAD"), "invalid");
		await refused(of.files({ to: "--output=x" }), "invalid");
		await refused(of.patch({ to: hash }, "f\0g"), "invalid");
	});
});

describe("the search", () => {
	it("finds by message, author, hash and name, whatever the text looks like", async () => {
		const repo = repository(folder());
		const base = repo.commit("Fix the [parser].*");
		repo.git("checkout", "--quiet", "-b", "feature/login");
		repo.git("commit", "--quiet", "--allow-empty", "-m", "Door", "--author=Grace Hopper <g@example.com>");
		repo.git("checkout", "--quiet", "main");
		const of = about(repo.folder);
		const found = async (text: string, branches?: string[]) =>
			(await of.find(text, branches)).map(({ by, subject }) => `${by} ${subject}`);
		assert.deepEqual(await found("[PARSER].*"), ["text Fix the [parser].*"]);
		assert.deepEqual(await found("hopper"), ["text Door"]);
		assert.deepEqual(await found(base.slice(0, 7)), ["hash Fix the [parser].*"]);
		assert.deepEqual(await found("login"), ["name Door"]);
		assert.deepEqual(await found("hopper", ["refs/heads/main"]), []);
		assert.deepEqual(await found("--all"), []);
	});
});

describe("odd names", () => {
	it("tells paths, branches and messages as they are", async () => {
		const repo = repository(folder());
		const paths = ["-n", ":(top)x", "a b\tc", "line\nbreak", "ünï.txt", "*"];
		const files = Object.fromEntries(paths.map((path) => [path, `in ${path}`]));
		const hash = repo.commit("<b>not bold</b> \u202Eback", files);
		repo.git("update-ref", "refs/heads/-x=<i>", hash);
		repo.git("update-ref", "refs/heads/HEAD", hash);
		const of = about(repo.folder);
		assert.deepEqual(
			(await of.files({ to: hash })).map(({ path }) => path),
			[...paths].sort(),
		);
		for (const path of paths) {
			const patch = await of.patch({ to: hash }, path);
			assert.equal(patch.match(/^diff --git/gm)?.length, 1, `the diff of ${JSON.stringify(path)} alone`);
		}
		const [row] = await of.rows(["refs/heads/-x=<i>"]);
		assert.equal(row?.subject, "<b>not bold</b> \u202Eback");
		assert.deepEqual(labels(row), ["head HEAD", "branch main", "branch -x=<i>", "branch HEAD"]);
		repo.write({ "-": "dash\n", "*": "changed\n" });
		assert.match(await of.patch({ to: WORKING }, "-"), /\+dash/);
		assert.match(await of.patch({ to: WORKING }, "*"), /\+changed/);
	});
});

describe("a repository nobody trusts", () => {
	/** A repository whose configuration names a program that leaves a mark wherever Git could run one. */
	function hostile(): { readonly repo: Repo; readonly mark: string; readonly base: string; readonly head: string } {
		const repo = repository(folder());
		const mark = join(folder(), "ran");
		const program = join(folder(), "program");
		writeFileSync(program, `#!/bin/sh\necho "$0 $*" >> '${mark}'\ncat\n`);
		chmodSync(program, 0o755);
		const base = repo.commit("Base", { f: "one\n", g: "one\n" });
		repo.commit("Next", {
			f: "two\n",
			g: "two\n",
			".gitattributes": "* filter=a=b.c diff=evil\ng filter=x\n",
		});
		// Signed, so that Git could ask a program about it.
		const signature = "gpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----";
		const signed = `${repo.git("cat-file", "commit", "HEAD").replace("\n\n", `\n${signature}\n\n`)}\n`;
		const head = repo.feed(signed, "hash-object", "-t", "commit", "-w", "--stdin");
		repo.git("update-ref", "refs/heads/main", head);
		const hooks = folder();
		for (const hook of ["post-index-change", "reference-transaction", "post-checkout"])
			symlinkSync(program, join(hooks, hook));
		const settings: [string, string][] = [
			["core.fsmonitor", program],
			["core.hooksPath", hooks],
			["core.pager", program],
			["pager.log", program],
			["pager.diff", program],
			["pager.status", program],
			["diff.external", program],
			["diff.evil.command", program],
			["diff.evil.textconv", program],
			["filter.a=b.c.clean", program],
			["filter.a=b.c.smudge", program],
			["filter.a=b.c.required", "true"],
			["filter.x.process", program],
			["gpg.program", program],
			["log.showSignature", "true"],
			["core.sshCommand", program],
			["alias.log", `!${program}`],
			["credential.helper", program],
			["core.editor", program],
		];
		for (const [name, value] of settings) repo.git("config", name, value);
		return { repo, mark, base, head };
	}

	it("runs no program its configuration names", async () => {
		const { repo, mark, base, head } = hostile();
		rmSync(mark, { force: true });
		// As long as before: Git has to read them to know whether they changed.
		repo.write({ f: "xxx\n", g: "yyy\n", fresh: "f\n" });
		const of = about(repo.folder);
		assert.equal((await of.status()).changes, 3);
		assert.equal((await of.rows()).length, 2);
		await of.commit(head);
		await of.find("Base");
		await graph.branches(of.at, context);
		await graph.repositories({ at: { machine, folder: repo.folder } }, context);
		for (const span of [{ to: head }, { from: base, to: head }, { to: WORKING }, { from: base, to: WORKING }]) {
			await of.files(span);
			assert.match(await of.patch(span, "f"), /^@@/m);
			assert.match(await of.patch(span, "g"), /^@@/m);
		}
		assert.match(await of.patch({ to: WORKING }, "fresh"), /\+f/);
		assert.equal(existsSync(mark) ? readFileSync(mark, "utf8") : "", "", "nothing ran");
		// The same configuration runs them for a plain Git, so the check above means something.
		repo.git("diff", "--", "f");
		assert.equal(existsSync(mark), true);
	});

	/** A program that leaves a mark when it runs. */
	function marking() {
		const home = folder();
		const mark = join(home, "ran");
		const program = join(home, "program");
		writeFileSync(program, `#!/bin/sh\necho ran >> '${mark}'\ncat\n`);
		chmodSync(program, 0o755);
		return { home, mark, program };
	}

	it("takes nothing about Git from the environment of Pi Roam", async () => {
		const [repo, other] = [repository(folder()), repository(folder())];
		repo.commit("Base", { f: "one\n", ".gitattributes": "* filter=late\n" });
		other.commit("Other");
		repo.write({ f: "two\n" });
		const { mark, program } = marking();
		const look = async () => {
			const of = about(repo.folder);
			assert.equal((await of.status()).changes, 1);
			assert.match(await of.patch({ to: WORKING }, "f"), /\+two/);
			assert.deepEqual(subjects(await of.rows()), ["Base"]);
			const { repositories } = await graph.repositories({ at: { machine, folder: repo.folder } }, context);
			assert.deepEqual(
				repositories.map(({ root }) => root),
				[repo.folder],
			);
		};
		await between(() => {}, look, {
			GIT_CONFIG_COUNT: "1",
			GIT_CONFIG_KEY_0: "filter.late.clean",
			GIT_CONFIG_VALUE_0: program,
			GIT_DIR: other.git("rev-parse", "--absolute-git-dir"),
			GIT_WORK_TREE: other.folder,
			GIT_ATTR_SOURCE: "HEAD",
			GIT_NAMESPACE: "other",
		});
		await between(() => {}, look, { GIT_CONFIG_PARAMETERS: `'filter.late.clean=${program}'` });
		assert.equal(existsSync(mark), false, "nothing ran");
	});

	it("follows the attributes that only this repository has, and runs nothing they name", async () => {
		const repo = repository(folder());
		repo.commit("Base", { f: "one\n", g: "one\n" });
		const { mark, program } = marking();
		const attributes = "f -diff\ng filter=late diff=late merge=late\n";
		writeFileSync(join(repo.git("rev-parse", "--absolute-git-dir"), "info", "attributes"), attributes);
		for (const name of ["filter.late.clean", "filter.late.process", "diff.late.command", "diff.late.textconv"])
			repo.git("config", name, program);
		rmSync(mark, { force: true });
		repo.write({ f: "two\n", g: "two\n" });
		const of = about(repo.folder);
		assert.equal((await of.status()).changes, 2);
		assert.match(await of.patch({ to: WORKING }, "f"), /^Binary files/m);
		assert.match(await of.patch({ to: WORKING }, "g"), /-one\n\+two/);
		assert.equal(existsSync(mark), false, "nothing ran");
		repo.git("diff", "--", "g");
		assert.equal(existsSync(mark), true, "a plain Git runs them");
	});

	it("tells of a sparse checkout what Git tells", async () => {
		const repo = repository(folder());
		repo.commit("Base", { "in/f": "one\n", "out/f": "one\n", "out/g": "one\n", "away/f": "one\n" });
		repo.git("sparse-checkout", "set", "--cone", "--sparse-index", "in");
		repo.write({ "in/f": "two\n" });
		const of = about(repo.folder);
		// Git's own report of what it does, and whether it had to unfold the index, which takes long in a large repository.
		const trace = join(folder(), "trace");
		const traced = (args: readonly string[]) =>
			args.includes("status") ? ["env", `GIT_TRACE2_PERF=${trace}`, ...args] : undefined;
		await between(traced, async () => assert.equal((await of.status()).changes, 1));
		assert.match(readFileSync(trace, "utf8"), /status/);
		assert.doesNotMatch(readFileSync(trace, "utf8"), /ensure_full_index/);
		// A file outside what is checked out, put there all the same.
		repo.write({ "out/f": "two\n" });
		const files = (await of.files({ to: WORKING })).map(({ path, status }) => `${status} ${path}`);
		assert.deepEqual(files, ["modified in/f", "modified out/f"]);
		assert.deepEqual(repo.git("status", "--porcelain").split("\n").length, (await of.status()).changes);
	});

	for (const [where, scope] of [
		["the repository's", "--local"],
		["the person's", "--file"],
	] as const)
		it(`runs no filter that comes into ${where} configuration while it looks`, async () => {
			const repo = repository(folder());
			repo.commit("Base", { f: "one\n", ".gitattributes": "* filter=late\n" });
			const { home, mark, program } = marking();
			repo.write({ f: "two\n", fresh: "f\n" });
			const place = scope === "--file" ? [scope, join(home, ".gitconfig")] : [scope];
			const add = (args: readonly string[]) => {
				if (args.includes("status") || args.includes("diff"))
					repo.git("config", ...place, "filter.late.clean", program);
			};
			const look = async () => {
				const of = about(repo.folder);
				assert.equal((await of.status()).changes, 2);
				assert.equal((await of.files({ to: WORKING })).length, 2);
				assert.match(await of.patch({ to: WORKING }, "f"), /\+two/);
				assert.match(await of.patch({ to: WORKING }, "fresh"), /\+f/);
			};
			await between(add, look, { HOME: home, XDG_CONFIG_HOME: home });
			assert.equal(existsSync(mark), false, "nothing ran");
			assert.equal(repo.git("config", ...place, "filter.late.clean"), program, "it was there");
		});

	it("ignores what the repository and the person ignore", async () => {
		const repo = repository(folder());
		repo.commit("Base", { ".gitignore": "one\n" });
		const ignored = join(folder(), "ignored");
		writeFileSync(ignored, "three\n");
		repo.git("config", "core.excludesFile", ignored);
		appendFileSync(join(repo.git("rev-parse", "--absolute-git-dir"), "info", "exclude"), "two\n");
		repo.write({ one: "1\n", two: "2\n", three: "3\n", four: "4\n" });
		assert.deepEqual(await about(repo.folder).files({ to: WORKING }), [{ path: "four", status: "added" }]);
	});

	describe("the server's own folder", () => {
		/** Runs `work` with the server's folders in a new home; answers what is in it then. */
		async function inHome(work: (scratch: string) => Promise<void>, home = folder()): Promise<string[]> {
			const scratch = join(home, ".cache", "pi-git-graph");
			await between(
				() => {},
				() => work(scratch),
				{ HOME: home, XDG_CACHE_HOME: "" },
			);
			return existsSync(scratch) ? readdirSync(scratch) : ["no such folder"];
		}

		it("is private, holds only what the question needs, and goes after the answer", async (t) => {
			const repo = repository(folder());
			repo.commit("Base", { f: "one\n" });
			const of = about(repo.folder);
			const written = new Set<string>();
			const { writeFile } = NodeExecutionEnv.prototype;
			t.mock.method(NodeExecutionEnv.prototype, "writeFile", function (this: NodeExecutionEnv, ...given: Written) {
				written.add(basename(given[0]));
				return writeFile.apply(this, given);
			});
			const names = async (work: () => Promise<unknown>) => {
				written.clear();
				const left = await inHome(async (scratch) => {
					await work();
					if (existsSync(scratch)) assert.equal(statSync(scratch).mode & 0o777, 0o700);
				});
				assert.deepEqual(left, []);
				return [...written].sort();
			};
			const { mark } = await of.status();
			const log = await names(() => graph.log({ ...of.at, mark, skip: 0, limit: 10 }, context));
			assert.ok(log.includes("packed-refs"), "the branches, where they are walked");
			assert.ok(!(await names(of.status)).includes("packed-refs"));
			assert.ok(!(await names(() => of.patch({ to: WORKING }, "f"))).includes("packed-refs"));
			assert.deepEqual(await inHome(() => graph.branches(of.at, context).then(() => {})), ["no such folder"]);
		});

		it("goes also when a file could not be written while another one still is", async (t) => {
			const repo = repository(folder());
			repo.commit("Base");
			const { writeFile } = NodeExecutionEnv.prototype;
			const late: Promise<unknown>[] = [];
			t.mock.method(NodeExecutionEnv.prototype, "writeFile", function (this: NodeExecutionEnv, ...given: Written) {
				if (basename(given[0]) === "config") return writeFile.call(this, "/dev/null/none", "", context);
				const writing = new Promise((done) => setTimeout(done, 300)).then(() => writeFile.apply(this, given));
				late.push(writing);
				return writing;
			});
			const left = await inHome(async (scratch) => {
				await refused(about(repo.folder).files({ to: WORKING }), "invalid");
				await Promise.all(late);
				assert.deepEqual(readdirSync(scratch), []);
			});
			assert.deepEqual([left, late.length > 0], [[], true]);
		});

		it("goes at the next question when a server ended before it could, and nothing else does", async (t) => {
			const repo = repository(folder());
			repo.commit("Base");
			const home = folder();
			const status = () => about(repo.folder).status();
			const remove = t.mock.method(NodeExecutionEnv.prototype, "remove", async () => ({ ok: true, value: undefined }));
			const [dead] = await inHome(() => status().then(() => {}), home);
			remove.mock.restore();
			const other = (end: number) => `snapshot-00000000-0000-4000-8000-00000000000${end}`;
			const kept = folder();
			writeFileSync(join(kept, "pi-git-graph"), other(3));
			const left = await inHome(async (scratch) => {
				const old = (name: string) => utimesSync(join(scratch, name), 1000, 1000);
				cpSync(join(scratch, dead!), join(scratch, "work"), { recursive: true });
				writeFileSync(join(scratch, "work", "pi-git-graph"), "work");
				mkdirSync(join(scratch, other(1)));
				mkdirSync(join(scratch, other(2)));
				symlinkSync(join(kept, "pi-git-graph"), join(scratch, other(2), "pi-git-graph"));
				writeFileSync(join(kept, "pi-git-graph"), other(2));
				writeFileSync(join(scratch, "notes"), "");
				for (const name of ["work", "notes", other(1), other(2)]) old(name);
				await status();
				assert.ok(existsSync(join(scratch, dead!)), "one that a server may still use stays");
				// The link's own time can't be told from its folder's: both are old.
				writeFileSync(join(kept, "pi-git-graph"), other(3));
				symlinkSync(kept, join(scratch, other(3)));
				execFileSync("touch", ["-h", "-t", "200001010000", join(scratch, other(3))]);
				utimesSync(kept, 1000, 1000);
				old(dead!);
				await status();
			}, home);
			assert.deepEqual(left, ["notes", other(1), other(2), other(3), "work"].sort());
			assert.deepEqual(readdirSync(kept), ["pi-git-graph"]);
		});

		it("is no link and no other thing in its place, and is made private again", async () => {
			const repo = repository(folder());
			repo.commit("Base");
			const status = () => about(repo.folder).status();
			const [home, elsewhere] = [folder(), folder()];
			writeFileSync(join(elsewhere, "mine"), "");
			mkdirSync(join(home, ".cache"));
			const scratch = join(home, ".cache", "pi-git-graph");
			symlinkSync(elsewhere, scratch);
			await inHome(() => refused(status(), "invalid", "noScratch"), home);
			assert.deepEqual(readdirSync(elsewhere), ["mine"]);
			rmSync(scratch);
			writeFileSync(scratch, "");
			const environment = { HOME: home, XDG_CACHE_HOME: "" };
			await between(() => {}, () => refused(status(), "invalid", "noScratch"), environment);
			rmSync(scratch);
			mkdirSync(scratch);
			chmodSync(scratch, 0o755);
			await inHome(() => status().then(() => {}), home);
			assert.equal(statSync(scratch).mode & 0o777, 0o700);
		});
	});

	it("starts only a Git from outside the repository and the session's folders, by its whole path", async (t) => {
		const repo = repository(folder());
		repo.commit("Base", { "inside/f": "f\n" });
		const inside = join(repo.folder, "inside");
		const { mark, program } = marking();
		// One in the repository, one where the session works, and a folder outside whose `git` leads into the repository.
		const [theirs, here, linked] = [join(repo.folder, "bin"), join(inside, "bin"), folder()];
		const names = ["git", "mkdir", "chmod", "sh"];
		for (const each of [theirs, here]) {
			mkdirSync(each);
			for (const name of names) cpSync(program, join(each, name));
		}
		for (const name of names) symlinkSync(join(theirs, name), join(linked, name));
		const through = join(folder(), "bin");
		symlinkSync(theirs, through);
		const bad = [theirs, here, linked, through, ".", "", "bin"];
		const session = await sessionIn(server, inside);
		const of = about(repo.folder, await graphOf(await owner(server, context), session.session));
		const good = process.env.PATH!;
		const given = new Set<string | undefined>();
		const { exec } = NodeExecutionEnv.prototype;
		t.mock.method(NodeExecutionEnv.prototype, "exec", function (this: NodeExecutionEnv, ...args: Executed) {
			if (args[1]?.inheritEnv === false) given.add(args[1].env?.PATH);
			return exec.apply(this, args);
		});
		const [first, ...more] = await between(
			() => {},
			async () => assert.equal((await of.status()).changes, 8),
			{ PATH: [...bad, good].join(":") },
		);
		assert.match(first![0]!, /^\/.+\/git$/);
		const real = good.split(":").map((path) => join(path, "git")).find((path) => existsSync(path));
		assert.equal(first![0], realpathSync(real!));
		assert.deepEqual([...given], ["/usr/bin:/bin", undefined], "nor is another program of theirs found");
		for (const [command] of more) assert.equal(command, first![0]);
		for (const path of ["", bad.join(":")]) {
			const ran = await between(() => {}, () => refused(of.status(), "invalid", "noGit"), { PATH: path });
			assert.deepEqual(ran, []);
		}
		// Another repository, which has nothing to do with where the session works.
		const other = repository(folder());
		other.commit("Other");
		const elsewhere = about(other.folder, await graphOf(await owner(server, context), session.session));
		await between(() => {}, () => refused(elsewhere.status(), "invalid", "noGit"), { PATH: here });
		assert.equal(existsSync(mark), false, "nothing of theirs ran");
	});

	it("reads a repository with another kind of hash, a sparse one and a shallow one", async () => {
		const wide = folder();
		const repo = inFolder(wide);
		repo.git("init", "--quiet", "--initial-branch=main", "--object-format=sha256");
		const base = repo.commit("Base", { "a/f": "one\n", "b/f": "one\n" });
		repo.commit("Next", { "a/f": "two\n" });
		repo.git("sparse-checkout", "set", "a");
		repo.write({ "a/f": "six\n" });
		const of = about(wide);
		assert.deepEqual(subjects(await of.rows()), ["Next", "Base"]);
		assert.deepEqual(
			(await of.files({ to: WORKING })).map(({ path }) => path),
			["a/f"],
		);
		assert.equal((await of.files({ to: base })).length, 2);
		repo.write({ "c/new": "new\n" });
		assert.match(await of.patch({ to: WORKING }, "c/new"), /^\+new$/m, "one outside the sparse folders");
		rmSync(join(wide, "c"), { recursive: true });
		repo.git("sparse-checkout", "disable");
		repo.commit("Attributes", { "b/.gitattributes": "deep/x -diff\n" });
		repo.git("sparse-checkout", "set", "a");
		repo.write({ "b/deep/x": "x\n", "b/deep/y": "y\n" });
		assert.ok(!existsSync(join(wide, "b", ".gitattributes")));
		assert.match(await of.patch({ to: WORKING }, "b/deep/x"), /^Binary files/m);
		assert.match(await of.patch({ to: WORKING }, "b/deep/y"), /^\+y$/m);
		rmSync(join(wide, "b"), { recursive: true });
		repo.write({ "a/f": "ten\n" });
		repo.git("update-index", "--split-index");
		assert.equal((await of.status()).changes, 1, "also with its index in two files");
		const shallow = join(folder(), "shallow");
		repo.git("clone", "--quiet", "--depth=1", `file://${wide}`, shallow);
		assert.deepEqual(subjects(await about(shallow).rows()), ["Attributes"]);
	});

	it("waits for no lock and leaves none", async () => {
		const repo = repository(folder());
		repo.commit("Base", { f: "one\n", "x.bin": "\0one" });
		const internal = repo.git("rev-parse", "--absolute-git-dir");
		const index = () => readFileSync(join(internal, "index"));
		writeFileSync(join(internal, "index.lock"), "");
		// The same file with another time, which Git would note in the index.
		for (const file of ["f", "x.bin"]) utimesSync(join(repo.folder, file), 1000, 1000);
		const of = about(repo.folder);
		const before = index();
		assert.equal((await of.status()).changes, 0);
		assert.equal((await of.rows()).length, 1);
		rmSync(join(internal, "index.lock"));
		await of.status();
		assert.deepEqual(await of.files({ to: WORKING }), [], "another time is no change");
		await of.patch({ to: WORKING }, "f");
		assert.ok(index().equals(before), "the index is as it was");
	});
});

describe("the choice of repositories", () => {
	const found = async (path: string) =>
		(await graph.repositories({ at: { machine, folder: path } }, context)).repositories;

	it("offers the ones right below a folder and their worktrees, not deeper ones", async () => {
		const top = folder();
		const [one, two] = [repository(join(top, "one")), repository(join(top, "two"))];
		repository(join(top, "plain", "deep"));
		one.commit("One");
		two.commit("Two");
		one.git("worktree", "add", "--quiet", "-b", "feature", join(top, "tree"));
		const away = join(folder(), "away");
		two.git("worktree", "add", "--quiet", "--detach", away);
		assert.deepEqual(await found(top), [
			{ root: join(top, "one"), kind: "below", branch: "main" },
			{ root: join(top, "tree"), kind: "below", branch: "feature" },
			{ root: join(top, "two"), kind: "below", branch: "main" },
			{ root: away, kind: "worktree", branch: "" },
		]);
	});

	it("puts the one that holds the folder first, and shows each worktree's own HEAD", async () => {
		const repo = repository(folder());
		repo.commit("Base", { "src/a": "a\n" });
		repository(join(repo.folder, "inner"));
		const tree = join(folder(), "tree");
		repo.git("worktree", "add", "--quiet", "-b", "feature", tree);
		assert.deepEqual(
			(await found(repo.folder)).map(({ root, kind }) => [root, kind]),
			[
				[repo.folder, "here"],
				[join(repo.folder, "inner"), "below"],
				[tree, "worktree"],
			],
		);
		assert.equal((await found(join(repo.folder, "src")))[0]?.root, repo.folder);
		assert.equal((await about(tree).status()).branch, "feature");
		assert.equal((await about(repo.folder).status()).branch, "main");
	});

	it("asks each repository once for its worktrees, however many of them are there", async () => {
		const top = folder();
		const repo = repository(join(top, "main"));
		repo.commit("Base");
		const trees = Array.from({ length: 12 }, (_, at) => join(top, `tree-${10 + at}`));
		for (const tree of trees) repo.git("worktree", "add", "--quiet", "--detach", tree);
		const commands = await between(
			() => {},
			async () => assert.deepEqual((await found(top)).map(({ root }) => root), [repo.folder, ...trees]),
		);
		assert.equal(commands.filter((args) => args.includes("worktree")).length, 1);
		assert.ok(commands.length < 20, `${commands.length} commands`);
	});

	it("stops at a number of repositories and says so", async () => {
		const top = folder();
		const template = repository(folder());
		for (let at = 0; at < REPOSITORIES_MAX + 50; at++)
			cpSync(template.folder, join(top, `r${100 + at}`), { recursive: true });
		const commands = await between(
			() => {},
			async () => {
				const answer = await graph.repositories({ at: { machine, folder: top } }, context);
				assert.deepEqual([answer.repositories.length, answer.cut], [REPOSITORIES_MAX, true]);
			},
		);
		assert.ok(commands.length < 2.2 * REPOSITORIES_MAX, `${commands.length} commands`);
	});

	it("answers what it has when looking takes too long, and stops what still runs", async (t) => {
		const top = folder();
		for (const name of ["a", "b", "c"]) repository(join(top, name)).commit("Base");
		const { setTimeout } = globalThis;
		// Ten seconds are half a second here.
		t.mock.method(globalThis, "setTimeout", (work: () => void, ms?: number) =>
			setTimeout(work, ms === 10_000 ? 500 : ms),
		);
		let asked = 0;
		// The folder itself and two of the three answer.
		const stalls = (args: readonly string[]) =>
			args.includes("--show-toplevel") && ++asked === 4 ? ["sleep", "8"] : undefined;
		const started = performance.now();
		await between(stalls, async () => {
			const answer = await graph.repositories({ at: { machine, folder: top } }, context);
			assert.deepEqual([answer.repositories.length, answer.cut], [2, true]);
		});
		assert.ok(performance.now() - started < 4000, "it did not wait for the last one");
	});

	it("looks at a number of entries of a folder, whatever they are", async () => {
		const top = folder();
		for (let at = 0; at < 10_500; at++) writeFileSync(join(top, `file-${at}`), "");
		const answer = await graph.repositories({ at: { machine, folder: top } }, context);
		assert.deepEqual(answer, { repositories: [], cut: true });
	});

	it("finds none in a folder without one, and refuses to look at it", async () => {
		const plain = folder();
		assert.deepEqual(await graph.repositories({ at: { machine, folder: plain } }, context), {
			repositories: [],
			cut: false,
		});
		await refused(about(plain).status(), "invalid");
		await refused(found(join(plain, "gone")), "invalid");
	});
});

describe("who may look", () => {
	/** A person with `role` in the session. */
	const withRole = (role: Rung, workspace: WorkspaceId) =>
		person(server, { name: "Ann", in: [workspace], role }, context);

	it("lets a Viewer see the session's repository alone, an Editor any on the device", async () => {
		const [mine, other] = [repository(folder()), repository(folder())];
		mine.commit("Mine");
		other.commit("Other");
		const { workspace, session } = await sessionIn(server, mine.folder);
		const viewer = await graphOf(await withRole("viewer", workspace), session);
		assert.equal((await about(mine.folder, viewer).rows()).length, 1);
		await refused(about(other.folder, viewer).status());
		await refused(viewer.repositories({ at: { machine, folder: other.folder } }, context));
		const editor = await graphOf(await withRole("editor", workspace), session);
		assert.equal((await about(other.folder, editor).rows()).length, 1);
	});

	it("shows a Viewer no repository that reaches out of the session's folder", async () => {
		const outer = repository(folder());
		outer.commit("Outer", { "inside/a": "a\n" });
		const inside = join(outer.folder, "inside");
		const { workspace, session } = await sessionIn(server, inside);
		const below = await graphOf(await withRole("viewer", workspace), session);
		await refused(about(inside, below).status());
		await refused(below.repositories({ at: { machine, folder: inside } }, context));

		// Its history is in the session's folder, its work tree is not.
		const around = folder();
		const kept = join(around, "kept");
		mkdirSync(kept);
		const split = repository(around);
		split.git("init", "--quiet", `--separate-git-dir=${join(kept, "history")}`);
		const part = await sessionIn(server, kept);
		const partial = await graphOf(await withRole("viewer", part.workspace), part.session);
		await refused(about(kept, partial).status());

		// Its work tree is in the session's folder, its history is not.
		const tree = join(folder(), "tree");
		outer.git("worktree", "add", "--quiet", "--detach", tree);
		const linked = await sessionIn(server, tree);
		const viewer = await graphOf(await withRole("viewer", linked.workspace), linked.session);
		await refused(about(tree, viewer).status());
		await refused(viewer.repositories({ at: { machine, folder: tree } }, context));
	});

	it("shows a Viewer no history that is kept elsewhere", async () => {
		const outer = repository(folder());
		const secret = outer.commit("Outer", { f: "hidden words\n" });
		const top = folder();
		const objects = (repo: Repo) => repo.git("rev-parse", "--path-format=absolute", "--git-path", "objects");
		const lead = (repo: Repo, line: string) =>
			writeFileSync(join(objects(repo), "info", "alternates"), `# a note\n${line}\n`);
		const [near, far] = [repository(join(top, "near")), repository(join(top, "far"))];
		far.commit("Far");
		near.commit("Near");
		const { workspace, session } = await sessionIn(server, top);
		const viewer = await graphOf(await withRole("viewer", workspace), session);
		lead(near, objects(far));
		assert.equal((await about(near.folder, viewer).rows()).length, 1, "one in the session's folder is fine");
		// Through the other one, by a path from there.
		lead(far, relative(objects(far), objects(outer)));
		assert.equal(near.git("cat-file", "-t", secret), "commit", "Git follows it");
		await refused(about(near.folder, viewer).status());
		await refused(viewer.repositories({ at: { machine, folder: near.folder } }, context));
		const all = await graph.repositories({ at: { machine, folder: top } }, context);
		assert.equal(all.repositories.length, 2, "the owner sees both");
	});

	it("shows a Viewer no branches that are kept elsewhere, though the commits are here", async () => {
		const mine = repository(folder());
		mine.commit("Mine");
		const own = mine.git("rev-parse", "--absolute-git-dir");
		const away = join(folder(), "away");
		renameSync(own, away);
		writeFileSync(own, `gitdir: ${away}\n`);
		renameSync(join(away, "objects"), join(mine.folder, "objects"));
		symlinkSync(join(mine.folder, "objects"), join(away, "objects"));
		const { workspace, session } = await sessionIn(server, mine.folder);
		assert.equal((await about(mine.folder).rows()).length, 1, "it is a working repository");
		const viewer = await graphOf(await withRole("viewer", workspace), session);
		await refused(viewer.branches(about(mine.folder).at, context));
	});

	/** A packed repository in a folder a Viewer may see, and a way to lead a part of its Git folder elsewhere. */
	async function linking() {
		const top = folder();
		const repo = repository(join(top, "repo"));
		repo.commit("Base", { f: "one\n" });
		repo.git("repack", "-adq");
		repo.git("branch", "packed");
		repo.git("pack-refs", "--all");
		repo.commit("Loose", { f: "two\n" });
		repo.write({ f: "three\n" });
		repo.git("stash", "push", "--quiet");
		const own = repo.git("rev-parse", "--absolute-git-dir");
		const { workspace, session } = await sessionIn(server, top);
		const viewer = about(repo.folder, await graphOf(await withRole("viewer", workspace), session));
		const lead = (part: string, to: string) => {
			const place = join(to, "moved");
			renameSync(join(own, part), place);
			symlinkSync(place, join(own, part));
		};
		const loose = repo.git("rev-parse", "HEAD").slice(0, 2);
		const pack = readdirSync(join(own, "objects", "pack")).find((name) => name.endsWith(".pack"))!;
		return { top, repo, viewer, lead, loose, pack };
	}

	it("shows a Viewer no repository with a link in its Git folder that leads out, an Editor all", async () => {
		type Part = string | ((of: { readonly loose: string; readonly pack: string }) => string);
		const parts: Part[] = [
			"objects/pack",
			"objects/info",
			({ pack }) => `objects/pack/${pack}`,
			({ loose }) => `objects/${loose}`,
			"index",
			"packed-refs",
			"refs",
			"refs/heads/main",
			"logs/refs",
			"info",
		];
		for (const part of parts) {
			const { repo, viewer, lead, ...names } = await linking();
			const path = typeof part === "string" ? part : part(names);
			assert.equal((await viewer.rows()).length, 3);
			lead(path, folder());
			assert.equal((await about(repo.folder).rows()).length, 3, `Git follows ${path}`);
			await refused(viewer.status());
		}
	});

	it("shows a Viewer a repository whose links stay in the session's folder, however many steps they take", async () => {
		const { top, viewer, lead } = await linking();
		const inside = join(top, "kept");
		mkdirSync(inside);
		lead("objects/pack", inside);
		assert.equal((await viewer.rows()).length, 3);
		// The folder it leads to is in reach, a file in there is not.
		const pack = join(inside, "moved", readdirSync(join(inside, "moved"))[0]!);
		const away = join(folder(), "away");
		renameSync(pack, away);
		symlinkSync(away, pack);
		await refused(viewer.status());
	});

	it("shows a Viewer nothing of a repository that takes the place of theirs while it looks", async () => {
		const outer = repository(folder());
		outer.commit("Outer");
		const mine = repository(folder());
		mine.commit("Mine");
		const { workspace, session } = await sessionIn(server, mine.folder);
		const viewer = await graphOf(await withRole("viewer", workspace), session);
		const place = mine.git("rev-parse", "--absolute-git-dir");
		const from = outer.git("rev-parse", "--absolute-git-dir");
		const swap = onceBefore("for-each-ref", () => {
			renameSync(place, `${place}.old`);
			symlinkSync(from, place);
		});
		await between(swap, () => refused(viewer.branches(about(mine.folder).at, context)));
		assert.ok(existsSync(`${place}.old`), "it was replaced");
	});

	describe("files on disk behind a link", () => {
		/** A repository a Viewer looks at, with `dir/f` changed and `dir/new` untracked, and the same names outside. */
		async function beside() {
			const repo = repository(folder());
			repo.commit("Base", { "dir/f": "one\n", g: "one\n" });
			repo.write({ "dir/f": "two\n", "dir/new": "new\n" });
			const outside = folder();
			for (const name of ["f", "new"]) writeFileSync(join(outside, name), "hidden words\n".repeat(7));
			const { workspace, session } = await sessionIn(server, repo.folder);
			const viewer = about(repo.folder, await graphOf(await withRole("viewer", workspace), session));
			const dir = join(repo.folder, "dir");
			const lead = (path = dir, to = outside) => {
				renameSync(path, join(folder(), "before"));
				symlinkSync(to, path);
			};
			return { repo, outside, viewer, lead };
		}

		it("shows nothing of a folder that became a link out", async () => {
			const { viewer, lead, outside } = await beside();
			lead();
			assert.match(await viewer.patch({ to: WORKING }, "dir/f"), /^deleted file[^]*-one\n$/m);
			assert.equal(await viewer.patch({ to: WORKING }, "dir/new"), "");
			assert.match(await viewer.patch({ to: WORKING }, "dir"), new RegExp(`\\+${outside}\n`));
			const files = await viewer.files({ to: WORKING });
			assert.deepEqual(
				files.map(({ path, status }) => `${status} ${path}`),
				["added dir", "deleted dir/f"],
			);
			const { changesMark } = await viewer.status();
			appendFileSync(join(outside, "f"), "more\n");
			assert.equal((await viewer.status()).changesMark, changesMark, "nor that something changed there");
		});

		for (const name of ["f", "new"])
			for (const part of ["the folder", "the file"])
				it(`refuses dir/${name} when ${part} becomes a link out while Git reads it`, async () => {
					const { repo, outside, viewer, lead } = await beside();
					let read = false;
					// Git has looked at the file already, and opens it after the change.
					const late = (args: readonly string[]) => {
						if (!args.includes("--unified=3")) return;
						if (part === "the folder") lead();
						else lead(join(repo.folder, "dir", name), join(outside, name));
						read = true;
						return ["cat", join(outside, name)];
					};
					const looks = () => viewer.patch({ to: WORKING }, `dir/${name}`);
					await between(late, () => refused(looks(), "invalid", "fileMoved"));
					assert.ok(read);
					// Before Git looks: it finds the link itself.
					const again = await beside();
					const early = onceBefore("--unified=3", () => again.lead());
					const answer = again.viewer.patch.bind(undefined, { to: WORKING }, `dir/${name}`);
					await between(early, () => refused(answer(), "invalid"));
				});

		it("reads no file behind a link for a deleted one above it", async () => {
			const { repo, outside, viewer, lead } = await beside();
			repo.write({ "top/sub/f": "one\n" });
			repo.commit("A folder more");
			rmSync(join(repo.folder, "g"));
			repo.write({ "g/sub/f": "new\n" });
			repo.git("add", "--all");
			// What Git would read of g/sub/f comes from outside from now on.
			const change = onceBefore("--unified=3", () => lead(join(repo.folder, "g", "sub")));
			await between(change, async () => {
				const patch = await viewer.patch({ to: WORKING }, "g");
				assert.match(patch, /^deleted file[^]*-one\n$/m);
				assert.doesNotMatch(patch, /sub|hidden/);
			});
			assert.match(await viewer.patch({ to: WORKING }, "top"), /^$/);
			assert.ok(existsSync(join(outside, "f")));
		});

		it("refuses an untracked file whose folder led out before, and does again", async () => {
			const { repo, outside, viewer, lead } = await beside();
			const dir = join(repo.folder, "dir");
			const own = join(folder(), "own");
			lead();
			const change = (args: readonly string[]) => {
				if (args.includes("--others")) {
					renameSync(dir, `${own}-link`);
					repo.write({ "dir/new": "new\n" });
				}
				if (!args.includes("--unified=3")) return;
				renameSync(dir, own);
				symlinkSync(outside, dir);
				return ["cat", join(outside, "new")];
			};
			await between(change, () => refused(viewer.patch({ to: WORKING }, "dir/new"), "invalid", "fileMoved"));
			assert.ok(existsSync(own));
		});

		it("counts no lines of a file that became a link out while Git read it", async () => {
			const { viewer, lead } = await beside();
			const count = async () => (await viewer.files({ to: WORKING })).find(({ path }) => path === "dir/f")?.additions;
			assert.equal(await count(), 1);
			let changed = false;
			const late = (args: readonly string[]) => {
				if (!args.includes("--numstat")) return;
				lead();
				changed = true;
				return ["printf", ":100644 100644 1111111 0000000 M\\0dir/f\\0007\\t1\\tdir/f\\0"];
			};
			await between(late, async () => assert.equal(await count(), undefined));
			assert.ok(changed);
		});
	});

	it("shows a Viewer only commits the graph has, an Editor any", async () => {
		const repo = repository(folder());
		const base = repo.commit("Base", { f: "one\n" });
		const gone = repo.commit("Taken back", { f: "hidden words\n" });
		repo.git("reset", "--quiet", "--hard", base);
		repo.write({ f: "stashed\n" });
		repo.git("stash", "push", "--quiet");
		const stash = repo.git("rev-parse", "refs/stash");
		const { workspace, session } = await sessionIn(server, repo.folder);
		const viewer = about(repo.folder, await graphOf(await withRole("viewer", workspace), session));
		// As a hash that is not there at all: the answer does not tell which it is.
		await refused(viewer.commit(gone), "invalid");
		await refused(viewer.files({ to: gone }), "invalid");
		await refused(viewer.files({ from: gone, to: base }), "invalid");
		await refused(viewer.patch({ from: gone, to: WORKING }, "f"), "invalid");
		assert.deepEqual(await viewer.find(gone.slice(0, 10)), []);
		assert.equal((await viewer.find(base.slice(0, 10))).length, 1);
		assert.equal((await viewer.commit(stash)).hash, stash);
		assert.equal((await viewer.files({ from: base, to: stash })).length, 1);
		const editor = await graphOf(await withRole("editor", workspace), session);
		assert.equal((await about(repo.folder, editor).commit(gone)).message, "Taken back");
	});

	it("keeps out whom the session does not have, and its agents", async () => {
		const outsider = await person(server, { name: "Out" }, context);
		await refused(graphOf(outsider, home.session));
		await refused(graphOf({ kind: "worker", session: home.session }, home.session));
	});

	it("ends with the right, also while the page holds it", async () => {
		const repo = repository(folder());
		repo.commit("Base");
		const { workspace, session } = await sessionIn(server, repo.folder);
		const ann = await withRole("viewer", workspace);
		const held = await graphOf(ann, session);
		await about(repo.folder, held).status();
		const things = await thingsStore(server.host, context);
		await things.unsetRole({ workspace, party: { kind: "person", person: ann.person } }, context);
		await assert.rejects(about(repo.folder, held).status());
	});
});

it("leaves no error on the server", () => {
	assert.deepEqual(server.errors, []);
});

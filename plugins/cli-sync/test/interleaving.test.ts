// Every order in which one CLI and Pi Roam can write, by chance: the plans run on a file and a line in memory, with the
// CLI writing between any two steps of a sync. No finished turn may be lost, doubled or taken out of the agents' sight.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EntryDraft, EntryRecord } from "@earendil-works/pi-durable";
import { activePath, type CliEntry, parseSession, pathTo, roleOf, textOf } from "../cli-file.ts";
import { TREE_MOVE } from "../contract.ts";
import { Importer, linker, type LinkState, openCalls, planExport, planImport, roamEntryOf } from "../merge.ts";

const ROAM = "01a20000-0000-7000-8000-00000000cafe";
const AT = "2027-01-01T00:00:00.000Z";
const HEADER = { type: "session", version: 3, id: "cli", cwd: "/w", timestamp: AT };
const ANSWERED = { stopReason: "stop", provider: "p", model: "m" };

/** Numbers from 0 to 1, the same ones for the same `seed`. */
function chance(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
	};
}

function run(seed: number, moving: boolean): void {
	const random = chance(seed);
	const file: CliEntry[] = [];
	const line: EntryRecord[] = [];
	const state = { ids: {}, from: 0, move: "" } as unknown as LinkState;
	const said: string[] = [];
	let count = 0;
	let leaf: string | null = null;
	let asked = false;
	/** What the CLI went back from last, until it says something. */
	let left: string[] = [];

	const read = () => parseSession([HEADER, ...file].map((entry) => JSON.stringify(entry)).join("\n"))!;
	const cli = (role: "user" | "assistant") => {
		const text = `cli ${role} ${++count}`;
		said.push(text);
		left = [];
		const message = { role, content: [{ type: "text", text }], ...(role === "assistant" ? ANSWERED : {}) };
		file.push({ type: "message", id: `c${count}`, parentId: leaf, timestamp: AT, message });
		leaf = `c${count}`;
		asked = role === "user";
	};
	const append = ({ head, ...draft }: EntryDraft) => {
		const id = (line.length + 1) as EntryRecord["id"];
		const entry = { ...draft, id, ...(head === undefined ? {} : { head: head === "self" ? id : head }) };
		line.push(entry as unknown as EntryRecord);
		return id;
	};
	const roam = () => {
		for (const role of ["user", "assistant"] as const) {
			const text = `roam ${role} ${++count}`;
			said.push(text);
			const message = { role, content: [{ type: "text", text }], timestamp: 1, ...(role === "assistant" ? ANSWERED : {}) };
			append({ kind: role === "user" ? "pi.user" : "pi.assistant", model: [message as never] });
		}
	};
	const spoken = (path: readonly CliEntry[]) =>
		path.flatMap((entry) => (entry.type === "message" ? [textOf((entry.message as { content: unknown }).content)] : []));
	/** Goes to another answer, before or on a branch beside, as `/tree` with the extension. */
	const move = () => {
		const session = read();
		const path = pathTo(session, session.byId.get(leaf!));
		const back = path.filter((entry) => roleOf(entry) === "assistant").slice(0, -1);
		const beside = session.entries.filter((entry) => roleOf(entry) === "assistant" && !path.includes(entry));
		const answers = random() < 0.5 ? back : beside;
		const to = answers[Math.floor(random() * answers.length)];
		if (to === undefined) return;
		const stays = pathTo(session, to);
		const kept = spoken(stays);
		left = spoken(path).filter((text) => !kept.includes(text));
		const id = `t${++count}`;
		file.push({ type: "custom", id, parentId: to.id, timestamp: AT, customType: TREE_MOVE, data: { from: leaf } });
		leaf = id;
	};
	/** What the CLI does meanwhile: a step of a turn, or, at rest, opening the file again when Roam wrote last. */
	const meanwhile = () => {
		while (random() < 0.35) {
			if (moving && !asked && random() < 0.3) move();
			else if (!asked && file.at(-1)?.id.startsWith("roam-") && random() < 0.5) leaf = file.at(-1)!.id;
			else cli(asked ? "assistant" : "user");
		}
	};
	/** Roam's line as it counts now. */
	const now = () => line.filter(({ id }) => id >= state.from);
	/** One round of the worker's sync; whether nothing was left to do. */
	const round = (between: () => void): boolean => {
		const session = read();
		between();
		const plan = planImport(session, ROAM, state, now(), false);
		if (!moving) assert.equal(plan.rewound, false, "the CLI never went back");
		if (plan.entries.length > 0 || plan.rewound) {
			if (plan.move !== undefined) state.move = plan.move;
			if (plan.rewound) state.from = (append({ kind: "pi.reset", head: "self" }) + 1) as typeof state.from;
			const known = (id: string) => roamEntryOf(state, ROAM, id);
			const importer = new Importer({ kind: "person", person: "p", name: "P" } as never, plan.path, known, openCalls(now()), now());
			const relink = linker(session, ROAM, state);
			for (const entry of plan.entries) relink(entry.id, append(importer.draft(entry)));
			return false;
		}
		if (plan.held) return true;
		const added = planExport(session, ROAM, state, now(), { provider: "p", modelId: "m" });
		// The size is checked before the write, and the CLI can still write between the two.
		if (file.length !== session.entries.length) return false;
		if (random() < 0.5) between();
		file.push(...added);
		return added.length === 0;
	};

	cli("user");
	cli("assistant");
	for (let step = 0; step < 25; step++) {
		meanwhile();
		if (random() < 0.3) roam();
		if (random() < 0.7) round(meanwhile);
	}
	if (asked) cli("assistant");
	let rounds = 0;
	while (!round(() => {})) assert.ok(++rounds < 60, "the sync comes to rest");
	const inRoam = now().map((entry) => textOf(entry.model?.[0]?.content).replace(/^[^]*(?=(cli|roam) (user|assistant) )/, ""));
	if (!moving) assert.deepEqual(inRoam.toSorted(), said.toSorted());
	assert.equal(new Set(inRoam).size, inRoam.length, "no turn is there twice");
	assert.deepEqual(spoken(activePath(read())), inRoam, "both sides hold one line");
	assert.deepEqual(inRoam.filter((text) => left.includes(text)), [], "what the CLI left is left in Roam");
}

function runs(moving: boolean): void {
	for (let seed = 1; seed <= 4000; seed++) {
		try {
			run(seed, moving);
		} catch (error) {
			throw new Error(`seed ${seed}`, { cause: error });
		}
	}
}

it("loses, doubles and reorders no turn, whatever comes between", () => runs(false));
it("follows every /tree move, whatever comes between", () => runs(true));

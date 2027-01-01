// Where the lines run: straight branches, merges with several parents, histories without a common start.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lanesOf } from "../lanes.ts";

/** Rows from `"commit parent parent"` lines. */
const lay = (...rows: string[]) =>
	lanesOf(
		rows.map((row) => {
			const [hash, ...parents] = row.split(" ");
			return { hash: hash!, parents };
		}),
	);
const at = (turns: readonly { readonly lane: number }[]) => turns.map(({ lane }) => lane);

describe("the lanes of a history", () => {
	it("keeps one line straight, in one colour", () => {
		const { rows, width } = lay("c b", "b a", "a");
		assert.equal(width, 1);
		assert.deepEqual(
			rows.map(({ lane, color }) => [lane, color]),
			[
				[0, 0],
				[0, 0],
				[0, 0],
			],
		);
		assert.deepEqual([rows[0]!.above, rows[2]!.below], [[], []], "it starts at the first and ends at the last");
	});

	it("leads a branch out of its merge and back into the commit it left", () => {
		const { rows, width } = lay("m a b", "b base", "a base", "base");
		assert.equal(width, 2);
		assert.deepEqual(at(rows[0]!.below), [0, 1]);
		assert.deepEqual([rows[1]!.lane, at(rows[1]!.passing)], [1, [0]]);
		assert.deepEqual([rows[2]!.lane, at(rows[2]!.passing)], [0, [1]]);
		assert.deepEqual([rows[3]!.lane, at(rows[3]!.above)], [0, [0, 1]]);
		assert.notEqual(rows[1]!.color, rows[2]!.color);
	});

	it("gives each parent of a merge of four a line", () => {
		const { rows, width } = lay("m a b c d", "d base", "c base", "b base", "a base", "base");
		assert.equal(width, 4);
		assert.deepEqual(at(rows[0]!.below), [0, 1, 2, 3]);
		assert.equal(new Set(rows[0]!.below.map(({ color }) => color)).size, 4);
		assert.deepEqual(at(rows[5]!.above), [0, 1, 2, 3]);
	});

	it("draws histories without a common start apart, and takes a free lane again", () => {
		const { rows, width } = lay("b2 b1", "a2 a1", "b1", "c1", "a1");
		assert.equal(width, 2);
		assert.deepEqual(
			rows.map(({ lane }) => lane),
			[0, 1, 0, 0, 1],
		);
		assert.deepEqual(rows[2]!.below, []);
		assert.notEqual(rows[3]!.color, rows[2]!.color, "another history, another colour");
	});

	it("joins a parent another line waits for already", () => {
		const { rows } = lay("x base", "m a base", "a base", "base");
		assert.deepEqual(at(rows[1]!.below), [1, 0]);
		assert.deepEqual(at(rows[3]!.above), [0, 1]);
	});

	it("draws a parent named twice as one line", () => {
		assert.deepEqual(at(lay("m a a", "a").rows[0]!.below), [0]);
	});

	it("leaves the lines of rows not loaded yet open", () => {
		const { rows } = lay("m a b");
		assert.deepEqual(at(rows[0]!.below), [0, 1]);
	});
});

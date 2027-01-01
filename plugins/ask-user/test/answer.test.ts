import assert from "node:assert/strict";
import test from "node:test";
import { answerText, NOTHING } from "../answer.ts";

const store = { question: "Which store?", header: "Store", options: [{ label: "SQLite" }, { label: "Postgres" }] };
const name = { question: "What is it called?" };

test("one question gives the words alone, picked or written", () => {
	assert.equal(answerText([store], [{ ...NOTHING, picked: [1] }]), "Postgres");
	assert.equal(answerText([store], [{ picked: [], own: true, text: " DuckDB \n" }]), "DuckDB");
	assert.equal(answerText([name], [{ ...NOTHING, text: "Roam" }]), "Roam");
});

test("several picks keep the order of the options, with the own words last", () => {
	assert.equal(answerText([store], [{ picked: [1, 0], own: true, text: "DuckDB" }]), "- SQLite\n- Postgres\n- DuckDB");
});

test("there is no answer while a question has none", () => {
	assert.equal(answerText([store], [NOTHING]), undefined);
	assert.equal(answerText([store], [{ picked: [0], own: true, text: " " }]), undefined);
	assert.equal(answerText([store, name], [{ ...NOTHING, picked: [0] }]), undefined);
});

test("words left behind when an option was picked instead are not sent", () => {
	assert.equal(answerText([store], [{ picked: [0], own: false, text: "DuckDB" }]), "SQLite");
});

test("several questions give a line each, named", () => {
	const drafts = [{ ...NOTHING, picked: [0] }, { ...NOTHING, text: "Roam" }];
	assert.equal(answerText([store, name], drafts), "Store: SQLite\nWhat is it called?: Roam");
});

test("no pick and no written line passes for another one", () => {
	const colors = { question: "Colors?", options: [{ label: "Red, Blue" }, { label: "Red" }, { label: "Blue" }] };
	assert.equal(answerText([colors], [{ ...NOTHING, picked: [0] }]), "Red, Blue");
	assert.equal(answerText([colors], [{ ...NOTHING, picked: [1, 2] }]), "- Red\n- Blue");
	assert.equal(
		answerText([name, store], [{ ...NOTHING, text: "Roam\nStore: SQLite" }, { ...NOTHING, picked: [0, 1] }]),
		"What is it called?: Roam\n  Store: SQLite\nStore: \n  - SQLite\n  - Postgres",
	);
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_MODELS } from "../contract.ts";
import { modelsProblem, moved, rolesProblem, withoutRole } from "../list.ts";

const entry = (model: string, provider = "p") => ({ provider, model });

describe("a list's value", () => {
	it("takes one model id of two providers, not one model twice", () => {
		assert.equal(modelsProblem([]), undefined);
		assert.equal(modelsProblem([entry("a"), entry("a", "q")]), undefined);
		assert.deepEqual(modelsProblem([entry("a"), { ...entry("a", "P"), thinking: "low" }]), {
			kind: "duplicate",
			model: "a",
		});
	});

	it("is bounded", () => {
		const many = Array.from({ length: MAX_MODELS + 1 }, (_, at) => entry(`m${at}`));
		assert.deepEqual(modelsProblem(many), { kind: "full", max: MAX_MODELS });
	});

	it("names roles as role files are named", () => {
		assert.equal(rolesProblem({ counsel: entry("a"), "code-reviewer": entry("a"), Explore: entry("a") }), undefined);
		assert.deepEqual(rolesProblem({ "a role`": entry("a") }), { kind: "role", role: "a role`" });
	});
});

it("moves an entry and leaves the list alone at its ends", () => {
	const list = [entry("a"), entry("b"), entry("c")];
	const names = (from: number, to: number) => moved(list, from, to).map(({ model }) => model).join("");
	assert.deepEqual([names(2, 0), names(0, 1), names(0, -1), names(2, 3)], ["cab", "bac", "abc", "abc"]);
});

it("removes one role", () => {
	assert.deepEqual(withoutRole({ a: entry("x"), b: entry("y") }, "a"), { b: entry("y") });
});

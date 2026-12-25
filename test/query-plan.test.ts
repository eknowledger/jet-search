/**
 * The search a reading runs, with scopes: the scopes the whole search is in are where it runs, a scope in an
 * or-choice is a filter of the choice, and a name several scopes share is any of them.
 */
import { describe, expect, it } from "vitest";
import type { Filter } from "../src/filters/filter";
import { type Plan, planOf, whereOf } from "../src/query/plan";
import { ALL, read } from "./query-fixture";
import type { ReaderContext } from "../src/query/read";

const plan = (text: string, ctx?: ReaderContext): Extract<Plan, { t: "query" }> => {
	const p = planOf(read(text, ctx), (f) => f);
	if (p.t !== "query") throw new Error(`${text}: ${p.says}`);
	return p;
};
const atlas: Filter = { kind: "scope", ids: ["atlas"], name: "Atlas" };
const home: Filter = { kind: "tag", tag: "#home" };

describe("where a search runs", () => {
	it("the scopes the whole search is in, any of them or all", () => {
		expect(plan("in:atlas tiles").where).toEqual({ ids: ["atlas"], all: false });
		expect(plan("in:atlas in:cobalt tiles").where).toEqual({ ids: ["atlas", "cobalt"], all: false });
		expect(plan("in:atlas in:cobalt", ALL).where).toEqual({ ids: ["atlas", "cobalt"], all: true });
		expect(plan("in:atlas and in:cobalt").where).toEqual({ ids: ["atlas", "cobalt"], all: true });
		expect(plan("in:atlas or in:cobalt").where).toEqual({ ids: ["atlas", "cobalt"], all: false });
		// Scopes side by side, or another: any of all three.
		expect(plan("in:atlas in:cobalt or in:nebula ").where).toEqual({
			ids: ["atlas", "cobalt", "nebula"],
			all: false,
		});
		expect(plan("tiles").where).toBeUndefined();
		expect(plan("in:atlas tiles ").text).toBe("tiles ");
	});

	it("a name two scopes share: any of them, never the biggest", () => {
		expect(plan("in:photography tiles").where).toEqual({
			ids: ["photography-area", "photography-resource"],
			all: false,
		});
		expect(plan('in:"Photography Area"').where).toEqual({ ids: ["photography-area"], all: false });
		// In all of them: the shared name is a choice of its own, the other scope where it runs, still all of them.
		const p = plan("in:photography and in:atlas");
		expect(p.where).toEqual({ ids: ["atlas"], all: true });
		expect(p.filters).toEqual([
			{
				kind: "either",
				choices: [
					{
						filter: {
							kind: "scope",
							ids: ["photography-area", "photography-resource"],
							name: "Photography",
						},
					},
				],
			},
		]);
	});

	it("a shared name beside scopes joined by and and a choice of scopes: any of its scopes, none dropped", () => {
		const p = plan("in:photography and in:atlas and (in:cobalt or in:nebula) tiles ");
		expect(p.where).toEqual({ ids: ["atlas"], all: true });
		const scopeChoices = p.filters.flatMap((f) =>
			f.kind === "either"
				? [f.choices.map((c) => ("filter" in c && c.filter.kind === "scope" ? c.filter.ids : []))]
				: [],
		);
		expect(scopeChoices).toEqual([[["photography-area", "photography-resource"]], [["cobalt"], ["nebula"]]]);
		// Side by side with the setting at all, the same.
		expect(plan("in:photography in:atlas tiles ", ALL).where).toEqual({ ids: ["atlas"], all: true });
	});

	it("as the host takes it", () => {
		expect(whereOf(undefined)).toBeUndefined();
		expect(whereOf({ ids: ["a"], all: false })).toBe("a");
		expect(whereOf({ ids: ["a", "b"], all: false })).toEqual(["a", "b"]);
		expect(whereOf({ ids: ["a", "b"], all: true })).toEqual({ all: ["a", "b"] });
	});
});

describe("a scope inside an or-choice", () => {
	it("is a filter of the choice, alone or with words and filters", () => {
		expect(plan("(in:atlas or #home) tiles").filters).toEqual([
			{ kind: "either", choices: [{ filter: atlas }, { filter: home }] },
		]);
		expect(plan("(in:atlas invoice) or receipt").filters).toEqual([
			{ kind: "either", choices: [{ all: [atlas], words: "invoice" }, { text: "receipt" }] },
		]);
		expect(plan("(in:atlas #home) or receipt").filters).toEqual([
			{ kind: "either", choices: [{ all: [home, atlas] }, { text: "receipt" }] },
		]);
		expect(plan("(in:atlas or #home) tiles").where).toBeUndefined();
	});

	it("an Auto name in brackets is searched as its scope, not dropped", () => {
		expect(plan("(invoice or cobalt)").filters).toEqual([
			{
				kind: "either",
				choices: [{ text: "invoice" }, { filter: { kind: "scope", ids: ["cobalt"], name: "Cobalt" } }],
			},
		]);
	});
});

import { describe, expect, it } from "vitest";
import { joinNames, notesIn, whereAll, whereIds, wireScope } from "../src/scopes/where";

const members: Record<string, Set<string>> = {
	home: new Set(["a.md", "b.md"]),
	cooking: new Set(["b.md", "c.md"]),
};
const of = (id: string): ReadonlySet<string> => members[id] ?? new Set();

describe("where a search runs", () => {
	it("keeps the notes in any of several scopes, or in all of them", () => {
		expect([...notesIn(["home", "cooking"], of)].sort()).toEqual(["a.md", "b.md", "c.md"]);
		expect([...notesIn({ all: ["home", "cooking"] }, of)]).toEqual(["b.md"]);
		expect(notesIn("home", of)).toBe(members.home);
	});

	it("names the scopes of either join, first added first", () => {
		expect(whereIds({ all: ["home", "cooking"] })).toEqual(["home", "cooking"]);
		expect(whereAll({ all: ["home", "cooking"] })).toBe(true);
		expect(whereAll(["home", "cooking"])).toBe(false);
	});

	it("says the join in words", () => {
		expect(joinNames(["Home", "Cooking"])).toBe("Home or Cooking");
		expect(joinNames(["Home", "Cooking", "Finances"])).toBe("Home, Cooking or Finances");
		expect(joinNames(["Home", "Cooking"], true)).toBe("Home and Cooking");
		expect(joinNames(["Home"])).toBe("Home");
	});

	it("goes to the worker as its scopes, and whether a note must be in all of them", () => {
		expect(wireScope(undefined)).toEqual({});
		expect(wireScope("home")).toEqual({ scope: "home" });
		expect(wireScope(["home", "cooking"])).toEqual({ scope: ["home", "cooking"] });
		expect(wireScope({ all: ["home", "cooking"] })).toEqual({ scope: ["home", "cooking"], scopeAll: true });
	});
});

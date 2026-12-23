import { describe, expect, it } from "vitest";
import {
	goneFrom,
	holdsNote,
	joinNames,
	noneHeld,
	noneHeldSaid,
	notesIn,
	whereAll,
	whereIds,
	wireScope,
} from "../src/scopes/where";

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

	it("knows a scope holds a note only while the vault still has one, looking no further than the first", () => {
		const looked: string[] = [];
		const exists = (p: string) => (looked.push(p), p !== "Hazel/Gone.md");
		expect(holdsNote(new Set(["Hazel/Gone.md"]), exists)).toBe(false);
		expect(holdsNote(new Set<string>(), exists)).toBe(false);
		looked.length = 0;
		expect(holdsNote(new Set(["Atlas/Maps.md", "Atlas/Pace notes.md"]), exists)).toBe(true);
		expect(looked).toEqual(["Atlas/Maps.md"]);
		expect(holdsNote(new Set(["Hazel/Gone.md", "Atlas/Maps.md"]), exists)).toBe(true);
	});

	it("counts the scopes of an and join deleted meanwhile, once each, only while one is left to name", () => {
		const named = (id: string) => id !== "gone" && id !== "gone2";
		expect(goneFrom({ all: ["atlas", "gone"] }, named)).toBe(1);
		expect(goneFrom({ all: ["atlas", "gone", "gone2"] }, named)).toBe(2);
		// The same scope twice is one scope.
		expect(goneFrom({ all: ["atlas", "gone", "gone"] }, named)).toBe(1);
		// Joined by "or", or alone: a scope gone is left out, as before; none left to name: the chosen scope.
		expect(goneFrom(["atlas", "gone"], named)).toBe(0);
		expect(goneFrom("gone", named)).toBe(0);
		expect(goneFrom({ all: ["gone", "gone2"] }, named)).toBe(0);
		expect(goneFrom({ all: ["atlas", "cobalt"] }, named)).toBe(0);
		expect(goneFrom(undefined, named)).toBe(0);
	});

	it("says a scope holds no note, or that no note is in any or all of several, as the window names them", () => {
		expect(noneHeld(["Woodworking"])).toBe("Woodworking holds no note");
		expect(noneHeld(["Woodworking", "Pottery"])).toBe("no note is in Woodworking or Pottery");
		expect(noneHeld(["Woodworking", "Pottery"], true)).toBe("no note is in both Woodworking and Pottery");
		expect(noneHeld(["Woodworking", "Pottery", "Atlas"], true)).toBe(
			"no note is in all of Woodworking, Pottery and Atlas",
		);
		// First in a sentence: Jet's own words take a capital, a scope's name is kept as it is written.
		expect(noneHeld(["Woodworking", "Pottery"], false, true)).toBe("No note is in Woodworking or Pottery");
		expect(noneHeld(["iPhone"], false, true)).toBe("iPhone holds no note");
		// No name to say (a scope gone meanwhile): the chosen scope.
		expect(noneHeld([])).toBe("the chosen scope holds no note");
		expect(noneHeld([], false, true)).toBe("The chosen scope holds no note");
		// Scopes joined by "and" that were deleted meanwhile: said as such, not left out (no note is in them).
		expect(noneHeld(["Atlas"], true, true, 1)).toBe("No note is in both Atlas and a deleted scope");
		expect(noneHeld(["Atlas", "Cobalt"], true, true, 1)).toBe(
			"No note is in all of Atlas, Cobalt and a deleted scope",
		);
		expect(noneHeld(["Atlas"], true, false, 2)).toBe("no note is in all of Atlas and 2 deleted scopes");
		expect(noneHeldSaid(["Atlas"], true, true, 1)).toEqual([
			"No note is in both ",
			{ name: "Atlas" },
			" and ",
			"a deleted scope",
		]);
		// In pieces, the names apart (the window marks them).
		expect(noneHeldSaid(["Atlas", "Cobalt", "Hazel"], true, true)).toEqual([
			"No note is in all of ",
			{ name: "Atlas" },
			", ",
			{ name: "Cobalt" },
			" and ",
			{ name: "Hazel" },
		]);
		expect(noneHeldSaid(["Atlas"], true, true)).toEqual([{ name: "Atlas" }, " holds no note"]);
	});

	it("goes to the worker as its scopes, and whether a note must be in all of them", () => {
		expect(wireScope(undefined)).toEqual({});
		expect(wireScope("home")).toEqual({ scope: "home" });
		expect(wireScope(["home", "cooking"])).toEqual({ scope: ["home", "cooking"] });
		expect(wireScope({ all: ["home", "cooking"] })).toEqual({ scope: ["home", "cooking"], scopeAll: true });
	});
});

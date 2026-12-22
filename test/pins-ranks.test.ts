import { describe, expect, it } from "vitest";
import { folderName, folderOf, LOWER, NORMAL, PINNED, Ranks, topFolder } from "../src/pins/ranks";

const lists = (over: Partial<{ pinned: string[]; notes: string[]; folders: string[] }> = {}) => ({
	pinned: [],
	notes: [],
	folders: [],
	...over,
});

describe("pins and lower ranks", () => {
	it("is nothing when no list has an entry", () => {
		expect(Ranks.of(lists())).toBeNull();
	});

	it("puts a pinned note first, a lowered note or a note in a lowered folder last, and the rest between", () => {
		const r = Ranks.of(
			lists({ pinned: ["Areas/Home/Things to fix.md"], notes: ["Templates/Meeting.md"], folders: ["Archive"] }),
		) as Ranks;
		expect(r.group("Areas/Home/Things to fix.md")).toBe(PINNED);
		expect(r.group("Templates/Meeting.md")).toBe(LOWER);
		expect(r.group("Archive/Moving to Lisbon/First week in Lisbon.md")).toBe(LOWER);
		expect(r.group("Archive.md")).toBe(NORMAL);
		expect(r.group("Archived/Old.md")).toBe(NORMAL);
		expect(r.group("Projects/Half Marathon/Race.md")).toBe(NORMAL);
	});

	it("counts a pinned note in a lowered folder as pinned", () => {
		const r = Ranks.of(lists({ pinned: ["Archive/Keep.md"], folders: ["Archive"] })) as Ranks;
		expect(r.group("Archive/Keep.md")).toBe(PINNED);
		expect(r.lowerOf("Archive/Keep.md")).toBeNull();
	});

	it("says what lowered a note: the note itself, or the folder", () => {
		const r = Ranks.of(lists({ notes: ["Templates/Meeting.md"], folders: ["Archive"] })) as Ranks;
		expect(r.lowerOf("Templates/Meeting.md")).toEqual({ note: "Templates/Meeting.md" });
		expect(r.lowerOf("Archive/a/b.md")).toEqual({ folder: "Archive" });
		expect(r.lowerOf("Projects/b.md")).toBeNull();
		expect(r.pinned("Projects/b.md")).toBe(false);
	});

	it("never lowers the vault's root", () => {
		expect(Ranks.of(lists({ folders: ["", "/"] }))).toBeNull();
	});

	it("ranks a folder normally for a search wholly inside it, and keeps the rest", () => {
		const r = Ranks.of(
			lists({ pinned: ["P.md"], notes: ["Archive/x.md"], folders: ["Archive", "Templates"] }),
		) as Ranks;
		const inside = r.within((prefix) => prefix === "Archive/");
		expect(inside).toEqual(["Archive"]);
		const v = r.without(inside) as Ranks;
		expect(v.group("Archive/a.md")).toBe(NORMAL);
		// A note lowered by itself stays lower: not everything in the search is.
		expect(v.group("Archive/x.md")).toBe(LOWER);
		expect(v.group("Templates/t.md")).toBe(LOWER);
		expect(v.group("P.md")).toBe(PINNED);
		expect(r.without([])).toBe(r);
		expect(Ranks.of(lists({ folders: ["Archive"] }))?.without(["Archive"])).toBeNull();
	});

	it("tells whether a set of notes lies wholly inside a folder", () => {
		const r = Ranks.of(lists({ folders: ["Archive", "Templates"] })) as Ranks;
		expect(r.withinNotes(new Set(["Archive/a.md", "Archive/b/c.md"]))).toEqual(["Archive"]);
		expect(r.withinNotes(new Set(["Archive/a.md", "Projects/c.md"]))).toEqual([]);
		expect(r.withinNotes(new Set())).toEqual([]);
		expect(r.withinNotes(null)).toEqual([]);
	});

	it("names a note's own folder and its top folder", () => {
		expect(folderOf("Archive/Moving to Lisbon/First week.md")).toBe("Archive/Moving to Lisbon");
		expect(topFolder("Archive/Moving to Lisbon/First week.md")).toBe("Archive");
		expect(folderOf("Inbox.md")).toBe("");
		expect(topFolder("Inbox.md")).toBe("");
		expect(folderName("Archive/Moving to Lisbon")).toBe("Moving to Lisbon");
		expect(folderName("Archive")).toBe("Archive");
	});
});

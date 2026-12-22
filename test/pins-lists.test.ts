import { describe, expect, it } from "vitest";
import { checked, gone, lowerFolder, lowerNote, moved, NO_LISTS, pin, validLists } from "../src/pins/lists";

describe("the pin and lower rank lists", () => {
	it("pins a note at the end of the list, and unpins it", () => {
		const a = pin(NO_LISTS, "a.md", true);
		const b = pin(a, "b.md", true);
		expect(b.pinned).toEqual(["a.md", "b.md"]);
		expect(pin(b, "a.md", true)).toBe(b);
		expect(pin(b, "a.md", false).pinned).toEqual(["b.md"]);
		expect(pin(NO_LISTS, "x.md", false)).toBe(NO_LISTS);
	});

	it("keeps a note pinned or lowered, never both", () => {
		const low = lowerNote(NO_LISTS, "a.md", true);
		const pinned = pin(low, "a.md", true);
		expect(pinned).toMatchObject({ pinned: ["a.md"], notes: [] });
		expect(lowerNote(pinned, "a.md", true)).toMatchObject({ pinned: [], notes: ["a.md"] });
	});

	it("lowers a folder once: a folder inside a lowered one adds nothing, and lowering a parent takes in its children", () => {
		const a = lowerFolder(NO_LISTS, "Archive/2024", true);
		expect(lowerFolder(a, "Archive", true).folders).toEqual(["Archive"]);
		const b = lowerFolder(NO_LISTS, "Archive", true);
		expect(lowerFolder(b, "Archive/2024", true)).toBe(b);
		expect(lowerFolder(b, "Archive", false).folders).toEqual([]);
		// The vault's root cannot be ranked lower.
		expect(lowerFolder(NO_LISTS, "", true)).toBe(NO_LISTS);
		expect(lowerFolder(NO_LISTS, "/", true)).toBe(NO_LISTS);
	});

	it("follows a note or a folder that is renamed or moved", () => {
		const l = {
			pinned: ["Areas/Home/Things to fix.md", "Areas/Home.md"],
			notes: ["Templates/Meeting.md"],
			folders: ["Areas/Home", "Archive"],
		};
		expect(moved(l, "Areas/Home/Things to fix.md", "Areas/Home/To fix.md").pinned).toEqual([
			"Areas/Home/To fix.md",
			"Areas/Home.md",
		]);
		const f = moved(l, "Areas/Home", "Areas/House");
		expect(f.pinned).toEqual(["Areas/House/Things to fix.md", "Areas/Home.md"]);
		expect(f.folders).toEqual(["Areas/House", "Archive"]);
		expect(moved(l, "Templates/Meeting.md", "Archive/Meeting.md").notes).toEqual(["Archive/Meeting.md"]);
		expect(moved(l, "Elsewhere.md", "Other.md")).toBe(l);
	});

	it("drops an entry whose note or folder is deleted", () => {
		const l = { pinned: ["Archive/a.md", "b.md"], notes: ["Archive/c.md"], folders: ["Archive", "Templates"] };
		expect(gone(l, "Archive")).toEqual({ pinned: ["b.md"], notes: [], folders: ["Templates"] });
		expect(gone(l, "b.md")).toEqual({ ...l, pinned: ["Archive/a.md"] });
		expect(gone(l, "nothing.md")).toBe(l);
	});

	it("drops, when Jet starts, what is gone from the vault since", () => {
		const l = { pinned: ["a.md", "gone.md"], notes: ["n.md"], folders: ["Archive", "Old"] };
		const files = new Set(["a.md", "n.md"]);
		const folders = new Set(["Archive"]);
		expect(checked(l, { file: (p) => files.has(p), folder: (p) => folders.has(p) })).toEqual({
			pinned: ["a.md"],
			notes: ["n.md"],
			folders: ["Archive"],
		});
		const all = { file: () => true, folder: () => true };
		expect(checked(l, all)).toBe(l);
	});

	it("reads saved lists, keeping only paths", () => {
		expect(validLists(undefined)).toEqual(NO_LISTS);
		expect(validLists({ pinned: ["a.md", 3, "a.md", ""], notes: "x", folders: ["Archive/", "", "B"] })).toEqual({
			pinned: ["a.md"],
			notes: [],
			folders: ["Archive", "B"],
		});
	});
});

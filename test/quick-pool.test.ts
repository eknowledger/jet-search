import { describe, expect, it } from "vitest";
import { pickSlot, QUICK_POOL, quickOf, resolveSlots, shortMenu, validSlots } from "../src/quick/pool";

describe("quick actions", () => {
	it("offers a fixed list in four groups, each action once, pointing at a ⌘K action", () => {
		const ids = QUICK_POOL.map((a) => a.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toEqual([
			"background",
			"other",
			"split",
			"window",
			"pin",
			"lower",
			"bookmark",
			"move",
			"insert",
			"copy-link",
			"copy-url",
			"copy-path",
			"explain",
			"backlinks",
			"in-note",
			"reveal",
		]);
		expect([...new Set(QUICK_POOL.map((a) => a.group))]).toEqual(["Open", "Organise", "Copy and insert", "Look"]);
		// Not offered: Open (a click opens the row), Create, and Never index this file.
		expect(ids).not.toContain("open");
		expect(ids).not.toContain("never");
		expect(QUICK_POOL.filter((a) => a.notesOnly).map((a) => a.id)).toEqual([
			"bookmark",
			"move",
			"insert",
			"copy-url",
			"backlinks",
			"in-note",
		]);
		expect(quickOf("copy-link")?.copies).toBe(true);
	});

	it("starts with Open in background and Pin, then two empty slots", () => {
		expect(resolveSlots([null, null, null, null])).toEqual(["background", "pin", null, null]);
	});

	it("keeps what was saved, and Jet's default where nothing was", () => {
		expect(resolveSlots([null, "none", "copy-link", null])).toEqual(["background", null, "copy-link", null]);
		// A default that repeats an action you put in another slot leaves its slot empty.
		expect(resolveSlots([null, null, "background", null])).toEqual([null, "pin", "background", null]);
	});

	it("swaps two slots when the action picked is in another one", () => {
		const s = pickSlot([null, null, null, null], 2, "background");
		expect(resolveSlots(s)).toEqual([null, "pin", "background", null]);
		const t = pickSlot([null, null, "copy-link", null], 0, "copy-link");
		expect(resolveSlots(t)).toEqual(["copy-link", "pin", "background", null]);
		// Back to a slot's default: it follows Jet's defaults again.
		expect(pickSlot([null, "none", null, null], 1, "pin")).toEqual([null, null, null, null]);
		expect(resolveSlots(pickSlot([null, null, null, null], 0, null))).toEqual([null, "pin", null, null]);
	});

	it("reads saved slots, keeping only known actions", () => {
		expect(validSlots(undefined)).toEqual([null, null, null, null]);
		expect(validSlots(["pin", "nope", 3, "none", "x"])).toEqual(["pin", null, null, "none"]);
	});

	it("puts in the short menu the suggested actions that are not on the bar, in their order", () => {
		expect(shortMenu(["background", "pin"])).toEqual(["window", "lower"]);
		expect(shortMenu(["pin", "copy-link"])).toEqual(["background", "window", "lower"]);
		expect(shortMenu(["lower"], false)).toEqual(["background", "pin"]);
	});
});

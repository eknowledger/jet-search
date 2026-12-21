import { describe, expect, it } from "vitest";
import {
	freeFor,
	moveSlot,
	pickSlot,
	QUICK_POOL,
	quickOf,
	resolveSlots,
	shortMenu,
	validSlots,
} from "../src/quick/pool";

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

	it("puts the action picked in its slot; one already in another slot leaves that slot empty", () => {
		expect(resolveSlots(pickSlot([null, null, null, null], 2, "copy-link"))).toEqual([
			"background",
			"pin",
			"copy-link",
			null,
		]);
		expect(resolveSlots(pickSlot([null, null, null, null], 2, "background"))).toEqual([
			null,
			"pin",
			"background",
			null,
		]);
		// Back to a slot's default: it follows Jet's defaults again.
		expect(pickSlot([null, "none", null, null], 1, "pin")).toEqual([null, null, null, null]);
		expect(resolveSlots(pickSlot([null, null, null, null], 0, null))).toEqual([null, "pin", null, null]);
	});

	it("moves a slot to another place, the others closing up around it", () => {
		const four = ["background", "pin", "copy-path", "explain"];
		expect(resolveSlots(moveSlot(four, 0, 2))).toEqual(["pin", "copy-path", "background", "explain"]);
		expect(resolveSlots(moveSlot(four, 3, 0))).toEqual(["explain", "background", "pin", "copy-path"]);
		// An empty slot moves too; Jet's defaults where they land are saved as they are.
		expect(resolveSlots(moveSlot([null, null, null, null], 0, 2))).toEqual(["pin", null, "background", null]);
		expect(moveSlot([null, null, null, null], 1, 0)).toEqual(["pin", "background", null, null]);
		// Out of range, or to its own place: nothing changes.
		expect(moveSlot(four, 0, 0)).toEqual(four);
		expect(moveSlot(four, 0, 4)).toEqual(four);
	});

	it("offers in a slot's menu only the actions in no other slot", () => {
		const offered = freeFor(["background", "pin", null, "explain"], 1);
		expect(offered).toContain("pin");
		expect(offered).not.toContain("background");
		expect(offered).not.toContain("explain");
		expect(offered).toHaveLength(QUICK_POOL.length - 2);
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

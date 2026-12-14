import { describe, expect, it } from "vitest";
import { chooseTab, openSnapshot, switches, type TabFact } from "../src/tabs/choose";

const MAIN = { name: "main window" };
const POPOUT = { name: "pop-out" };

const tab = (leaf: string, path: string, more: Partial<TabFact<string>> = {}): TabFact<string> => ({
	leaf,
	path,
	side: false,
	win: MAIN,
	at: 0,
	...more,
});

const KITCHEN = "Projects/Kitchen Renovation.md";
const TILES = "Projects/Floor tiles.md";

describe("the tab ↵ goes to", () => {
	it("is none when no tab shows the note: it opens as usual", () => {
		const tabs = [tab("t1", TILES)];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t1", win: MAIN }, "default", true)).toBeNull();
	});

	it("is the tab that shows the note", () => {
		const tabs = [tab("t1", TILES), tab("t2", KITCHEN)];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t1", win: MAIN }, "default", true)).toBe("t2");
	});

	it("is the current tab when it shows the note, even if another tab was used more recently", () => {
		const tabs = [tab("t2", KITCHEN, { at: 900 }), tab("t4", KITCHEN, { at: 100 })];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t4", win: MAIN }, "default", true)).toBe("t4");
	});

	it("prefers a tab in the current window over a more recent one in a pop-out", () => {
		const tabs = [tab("p1", KITCHEN, { win: POPOUT, at: 900 }), tab("t2", KITCHEN, { at: 100 })];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t1", win: MAIN }, "default", true)).toBe("t2");
	});

	it("prefers a tab in the pop-out you are in over one in the main window", () => {
		const tabs = [tab("t2", KITCHEN, { at: 900 }), tab("p2", KITCHEN, { win: POPOUT, at: 100 })];
		expect(chooseTab(tabs, KITCHEN, { leaf: "p1", win: POPOUT }, "default", true)).toBe("p2");
	});

	it("takes the most recently used of several tabs in the same window", () => {
		const tabs = [
			tab("t2", KITCHEN, { at: 200 }),
			tab("t5", KITCHEN, { at: 500 }),
			tab("t3", KITCHEN, { at: 300 }),
		];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t4", win: MAIN }, "default", true)).toBe("t5");
	});

	it("keeps the first tab in the layout when none says when it was used", () => {
		const tabs = [tab("t2", KITCHEN), tab("t5", KITCHEN)];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t4", win: MAIN }, "default", true)).toBe("t2");
	});

	it("goes to a pop-out when the only copy is there", () => {
		const tabs = [tab("t1", TILES), tab("p1", KITCHEN, { win: POPOUT })];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t1", win: MAIN }, "default", true)).toBe("p1");
	});

	it("never goes to a sidebar, even when it is the only one showing the note", () => {
		const tabs = [tab("s1", KITCHEN, { side: true, at: 900 })];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t1", win: MAIN }, "default", true)).toBeNull();
		const both = [tab("s1", KITCHEN, { side: true, at: 900 }), tab("t2", KITCHEN, { at: 100 })];
		expect(chooseTab(both, KITCHEN, { leaf: "t1", win: MAIN }, "default", true)).toBe("t2");
	});

	it("works with no current tab (an empty workspace)", () => {
		const tabs = [tab("p1", KITCHEN, { win: POPOUT })];
		expect(chooseTab(tabs, KITCHEN, { leaf: null, win: null }, "default", true)).toBe("p1");
	});

	it("is none with the setting off: ↵ opens as it always did", () => {
		const tabs = [tab("t2", KITCHEN)];
		expect(chooseTab(tabs, KITCHEN, { leaf: "t1", win: MAIN }, "default", false)).toBeNull();
	});

	it("is none for ⌘↵ and ⌘⌥↵: asking for another view always opens one", () => {
		const tabs = [tab("t1", KITCHEN), tab("t2", KITCHEN)];
		for (const how of ["other", "split"] as const)
			expect(chooseTab(tabs, KITCHEN, { leaf: "t1", win: MAIN }, how, true)).toBeNull();
	});
});

describe("what the window knows about open tabs", () => {
	it("counts the tabs that show each note, in the main area and pop-outs, not in sidebars", () => {
		const s = openSnapshot(
			[
				tab("t1", KITCHEN),
				tab("t2", KITCHEN),
				tab("p1", KITCHEN, { win: POPOUT }),
				tab("t3", TILES),
				tab("s1", TILES, { side: true }),
				tab("s2", "Areas/Home.md", { side: true }),
			],
			"t3",
		);
		expect(s.counts.get(KITCHEN)).toBe(3);
		expect(s.counts.get(TILES)).toBe(1);
		expect(s.counts.has("Areas/Home.md")).toBe(false);
		expect(s.here).toBe(TILES);
	});

	it("says ↵ switches only for a note open in a tab that is not the current one", () => {
		const s = openSnapshot([tab("t1", KITCHEN), tab("t2", TILES), tab("t3", TILES)], "t1");
		expect(switches(s, TILES)).toBe(true);
		// The current tab shows it: ↵ stays there, even with another copy open.
		expect(switches(s, KITCHEN)).toBe(false);
		expect(switches(s, "Areas/Home.md")).toBe(false);
	});

	it("has no current note when the current tab shows none, or sits in a sidebar", () => {
		expect(openSnapshot([tab("t1", KITCHEN)], null).here).toBeNull();
		expect(openSnapshot([tab("s1", KITCHEN, { side: true })], "s1").here).toBeNull();
	});
});

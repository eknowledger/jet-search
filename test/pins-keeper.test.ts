import { describe, expect, it } from "vitest";
import { NO_LISTS } from "../src/pins/lists";
import { PinKeeper } from "../src/pins/keeper";
import type { RankLists } from "../src/pins/ranks";

const keeper = (start: RankLists = NO_LISTS, files = new Set<string>(), folders = new Set<string>()) => {
	let lists = start;
	const saved: RankLists[] = [];
	const sent: RankLists[] = [];
	const k = new PinKeeper({
		lists: () => lists,
		save: (l) => {
			lists = l;
			saved.push(l);
		},
		send: (l) => sent.push(l),
		reopened: (l) => sent.push(l),
		exists: { file: (p) => files.has(p), folder: (p) => folders.has(p) },
	});
	return { k, saved, sent, lists: () => lists };
};

describe("the pin keeper", () => {
	it("saves and sends a change, and nothing when nothing changed", () => {
		const t = keeper();
		expect(t.k.ranks).toBeNull();
		t.k.pin("a.md", true);
		t.k.pin("a.md", true);
		expect(t.saved).toHaveLength(1);
		expect(t.sent).toEqual([{ pinned: ["a.md"], notes: [], folders: [] }]);
		expect(t.k.ranks?.pinned("a.md")).toBe(true);
		t.k.lowerFolder("Archive", true);
		t.k.lowerNote("b.md", true);
		expect(t.lists()).toEqual({ pinned: ["a.md"], notes: ["b.md"], folders: ["Archive"] });
	});

	it("follows renames and deletes", () => {
		const t = keeper({ pinned: ["Areas/Home/Things to fix.md"], notes: [], folders: ["Archive"] });
		t.k.renamed("Areas/Home", "Areas/House");
		t.k.deleted("Archive");
		expect(t.lists()).toEqual({ pinned: ["Areas/House/Things to fix.md"], notes: [], folders: [] });
		t.k.renamed("Nothing.md", "Else.md");
		expect(t.saved).toHaveLength(2);
	});

	it("drops, once a session, what went while Obsidian was closed, then sends the lists to the worker that opened", () => {
		const t = keeper({ pinned: ["a.md", "gone.md"], notes: [], folders: ["Old"] }, new Set(["a.md"]));
		t.k.opened();
		expect(t.lists()).toEqual({ pinned: ["a.md"], notes: [], folders: [] });
		// The lists changed: sent to every worker that runs (the files worker may hold the old ones).
		expect(t.sent).toEqual([{ pinned: ["a.md"], notes: [], folders: [] }]);
		// The worker slept and opened again: the lists again, not checked again.
		t.k.opened();
		expect(t.saved).toHaveLength(1);
		expect(t.sent).toHaveLength(2);
	});

	it("sends nothing to a worker that opens while nothing is pinned or lowered", () => {
		const t = keeper();
		t.k.opened();
		expect(t.sent).toEqual([]);
	});
});

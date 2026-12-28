/**
 * Date filters read in plain words (`{ when }`): which notes they keep (today is Sun 13 Dec 2026), how they are
 * written back and said, and that the box's own `edited:7d` windows read as before.
 */
import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { type Filter, filterLabel, filterText, findFilters, passes, validFilter } from "../src/filters/filter";
import type { Clock } from "../src/filters/dates";
import { FilterSets } from "../src/filters/sets";
import { wantsOf } from "../src/files/ui/session";
import { notesSearched } from "./searched-notes";

const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 13, 15);
const MONDAY = 1;

type Note = { path: string; ctime: number; mtime: number; date?: string };
const NOTES: Note[] = [
	{ path: "Shopping list kitchen.md", ctime: at(2026, 11, 12), mtime: at(2026, 12, 4) },
	{ path: "Kitchen tiles.md", ctime: at(2026, 12, 2), mtime: at(2026, 12, 10) },
	{ path: "Old plan.md", ctime: at(2026, 2, 10), mtime: at(2026, 5, 20) },
	{ path: "Budget.md", ctime: at(2025, 1, 2), mtime: at(2026, 12, 11), date: "2026-03-14" },
	{ path: "Archive.md", ctime: at(2025, 6, 1), mtime: at(2025, 7, 1) },
	{ path: "Recent.md", ctime: at(2026, 12, 13, 10), mtime: at(2026, 12, 13, 11) },
];

const vault = (): App => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	const caches = (app.metadataCache as unknown as { caches: Map<string, unknown> }).caches;
	for (const n of NOTES) {
		const f = new TFile(n.path);
		f.stat.mtime = n.mtime;
		f.stat.ctime = n.ctime;
		files.set(n.path, f);
		caches.set(n.path, n.date ? { frontmatter: { date: n.date } } : {});
	}
	return app;
};

/** Filter sets on a new vault, with the clock given. */
const setsOf = (clock: Clock): FilterSets => {
	const app = vault() as never;
	return new FilterSets(app, notesSearched(app), clock);
};

const kept = (
	f: Filter,
	now = { t: NOW },
	sets = setsOf({
		now: () => now.t,
		weekStart: () => MONDAY,
	}),
) => [...sets.notes(f)].map((p) => p.replace(/\.md$/, "")).sort();

describe("a date filter read in plain words", () => {
	it("keeps the notes changed or made in its span, by calendar day", () => {
		expect(kept({ kind: "edited", when: "last-week" })).toEqual(["Shopping list kitchen"]);
		expect(kept({ kind: "edited", when: "5d" })).toEqual(["Budget", "Kitchen tiles", "Recent"]);
		expect(kept({ kind: "created", when: "2026-12" })).toEqual(["Kitchen tiles", "Recent"]);
		// `created:` reads the date property first.
		expect(kept({ kind: "created", when: "2026-03" })).toEqual(["Budget"]);
		expect(kept({ kind: "created", when: "<2026" })).toEqual(["Archive"]);
		expect(kept({ kind: "edited", when: "<3m" })).toEqual(["Archive", "Old plan"]);
		expect(kept({ kind: "edited", when: "2026-05..2026-07" })).toEqual(["Old plan"]);
	});

	it("is worked out again from now: today moves at midnight", () => {
		const now = { t: NOW };
		const sets = setsOf({
			now: () => now.t,
			weekStart: () => MONDAY,
		});
		const today: Filter = { kind: "edited", when: "today" };
		expect(kept(today, now, sets)).toEqual(["Recent"]);
		now.t = at(2026, 12, 14, 0);
		expect(kept(today, now, sets)).toEqual([]);
	});

	it("is worked out again when the first day of the week changes", () => {
		const week = { start: MONDAY };
		const sets = setsOf({
			now: () => NOW,
			weekStart: () => week.start,
		});
		const f: Filter = { kind: "edited", when: "last-week" };
		expect([...sets.notes(f)]).toEqual(["Shopping list kitchen.md"]);
		// Weeks from Sunday: last week is 6–12 Dec.
		week.start = 0;
		expect([...sets.notes(f)].sort()).toEqual(["Budget.md", "Kitchen tiles.md"]);
	});

	it("passes one note as the set does, the week starting on the day given", () => {
		const note = {
			path: "a.md",
			props: {},
			links: {},
			tags: [],
			mtime: at(2026, 12, 13, 9),
			ctime: 0,
			outgoing: [],
		};
		expect(passes({ kind: "edited", when: "this-week" }, note, NOW, MONDAY)).toBe(true);
		// Weeks from Sunday: this week starts today, and the note was changed this morning.
		expect(passes({ kind: "edited", when: "last-week" }, note, NOW, 0)).toBe(false);
		expect(passes({ kind: "edited", when: "this-week" }, note, NOW, 0)).toBe(true);
		expect(passes({ kind: "created", when: "this-week" }, note, NOW, MONDAY)).toBe(false);
	});

	it("is written back as one word and said as its chip says it", () => {
		expect(filterText({ kind: "edited", when: "last-week" })).toBe("edited:last-week");
		expect(filterText({ kind: "created", when: "2026-01..2026-03" })).toBe("created:2026-01..2026-03");
		expect(filterLabel({ kind: "edited", when: "last-week" })).toEqual(["edited", "last week"]);
		expect(filterLabel({ kind: "created", when: "<3m" })).toEqual(["created", "over 3 months ago"]);
	});

	it("is valid only when its value reads", () => {
		expect(validFilter({ kind: "edited", when: "5w" })).toBe(true);
		expect(validFilter({ kind: "created", when: "lunch" })).toBe(false);
		expect(validFilter({ kind: "edited", when: 5 })).toBe(false);
	});

	it("leaves the box's own date filters as they were", () => {
		expect(findFilters("edited:7d ", () => false).map((f) => f.filter)).toEqual([{ kind: "edited", days: 7 }]);
		expect(findFilters("edited:last week ", () => false)).toEqual([]);
		expect(findFilters("date after 2024 ", () => false)).toEqual([]);
		expect(filterText({ kind: "edited", days: 7 })).toBe("edited:7d");
	});

	it("keeps files by the same span", () => {
		const keep = (f: Filter, mtime: number): boolean =>
			wantsOf([f], null, NOW, false, MONDAY).keep("a.pdf", { mtime, ctime: 0 });
		expect(keep({ kind: "edited", when: "last-week" }, at(2026, 12, 4))).toBe(true);
		expect(keep({ kind: "edited", when: "last-week" }, at(2026, 12, 10))).toBe(false);
		expect(keep({ kind: "created", when: "2026" }, at(2026, 12, 10))).toBe(false);
		expect(keep({ kind: "edited", days: 7 }, at(2026, 12, 10))).toBe(true);
	});
});

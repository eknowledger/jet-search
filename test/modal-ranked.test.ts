import { describe, expect, it } from "vitest";
import { type Entry, sortEntries } from "../src/modal/jet-modal";
import { rankRows } from "../src/modal/ranked";
import { Ranks } from "../src/pins/ranks";

const row = (path: string, mtime = 0, extra: Partial<Extract<Entry, { type: "item" }>> = {}): Entry => ({
	type: "item",
	path,
	title: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/u, ""),
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file",
	mtime,
	...extra,
});
const head = (label: string, count?: number): Entry => ({ type: "header", label, ...(count ? { count } : {}) });
const view = (lists: { pinned?: string[]; notes?: string[]; folders?: string[] }) => {
	const r = Ranks.of({ pinned: [], notes: [], folders: [], ...lists });
	return () => r;
};
const shape = (es: Entry[]): string[] =>
	es.map((e) =>
		e.type === "header" ? `# ${e.label}` : e.type === "item" ? `${e.pinned ? "📌 " : ""}${e.path}` : e.type,
	);

const lisbon = (): Entry[] => [
	head("Titles", 8),
	row("Archive/Moving to Lisbon/Moving to Lisbon.md", 5),
	row("Archive/Moving to Lisbon/First week in Lisbon.md", 4),
	row("Projects/Race — Lisbon Half Marathon 2027.md", 9),
	row("Resources/A short history of the Lisbon earthquake of 1755.md", 7),
	head("In text", 42),
	row("Areas/Languages/Deutsch.md", 6),
	row("Archive/Moving to Lisbon/Movers quotes.md", 3),
	{ type: "create", text: "lisbon" },
];

describe("the rows in their groups", () => {
	it("puts the pinned first in each section and the lowered last, under one quiet line, the count unchanged", () => {
		const got = rankRows(
			lisbon(),
			view({ pinned: ["Projects/Race — Lisbon Half Marathon 2027.md"], folders: ["Archive"] }),
			true,
		);
		expect(shape(got)).toEqual([
			"# Titles",
			"📌 Projects/Race — Lisbon Half Marathon 2027.md",
			"Resources/A short history of the Lisbon earthquake of 1755.md",
			"# Ranked lower: Archive",
			"Archive/Moving to Lisbon/Moving to Lisbon.md",
			"Archive/Moving to Lisbon/First week in Lisbon.md",
			"# In text",
			"Areas/Languages/Deutsch.md",
			"# Ranked lower: Archive",
			"Archive/Moving to Lisbon/Movers quotes.md",
			"create",
		]);
		const line = got.find((e) => e.type === "header" && e.lower);
		expect(line).toMatchObject({ plain: true, lower: true });
		expect(got.find((e) => e.type === "header" && e.label === "Titles")).toMatchObject({ count: 8 });
	});

	it("names every lowered folder, and a note lowered by itself by its title", () => {
		const es = [
			head("Results"),
			row("A.md"),
			row("Archive/x.md"),
			row("Templates/Meeting.md"),
			row("Inbox/Old idea.md"),
		];
		const got = rankRows(es, view({ notes: ["Inbox/Old idea.md"], folders: ["Archive", "Templates"] }), true);
		expect(got[2]).toMatchObject({ label: "Ranked lower: Archive, Templates, Old idea" });
	});

	it("draws no line when every result of a section is lowered", () => {
		const es = [head("Results"), row("Archive/a.md"), row("Archive/b.md")];
		expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
			"# Results",
			"Archive/a.md",
			"Archive/b.md",
		]);
	});

	it("draws the line over a section whose results are all lowered when another section has others", () => {
		const es = [head("Titles"), row("a.md"), head("In text"), row("Archive/b.md"), row("Archive/c.md")];
		expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
			"# Titles",
			"a.md",
			"# In text",
			"# Ranked lower: Archive",
			"Archive/b.md",
			"Archive/c.md",
		]);
	});

	it("keeps the three groups in another order, each in that order", () => {
		const es = [
			head("Titles", 3),
			row("Archive/old.md", 9),
			row("b.md", 1),
			row("pinned.md", 2),
			head("In text", 2),
			row("c.md", 5),
			row("Archive/older.md", 8),
		];
		const sorted = sortEntries(es, "edited-new");
		const got = rankRows(sorted, view({ pinned: ["pinned.md"], folders: ["Archive"] }), true);
		expect(shape(got)).toEqual([
			"# Results",
			"📌 pinned.md",
			"c.md",
			"b.md",
			"# Ranked lower: Archive",
			"Archive/old.md",
			"Archive/older.md",
		]);
	});

	it("in Best match only, sorted otherwise: the plain order, the pinned still marked", () => {
		const sorted = sortEntries(
			[head("Results"), row("Archive/old.md", 9), row("b.md", 1), row("pinned.md", 2)],
			"edited-new",
		);
		expect(shape(rankRows(sorted, view({ pinned: ["pinned.md"], folders: ["Archive"] }), false))).toEqual([
			"# Results",
			"Archive/old.md",
			"📌 pinned.md",
			"b.md",
		]);
	});

	it("leaves rows that are not results in their places, and gives the same list back with nothing pinned or lowered", () => {
		const es = lisbon();
		expect(rankRows(es, () => null, true)).toBe(es);
		const dim = [head("Results"), row("Archive/a.md"), row("b.md"), row("x.md", 0, { dim: true })];
		expect(shape(rankRows(dim, view({ folders: ["Archive"] }), true))).toEqual([
			"# Results",
			"b.md",
			"# Ranked lower: Archive",
			"Archive/a.md",
			"x.md",
		]);
	});

	it("ranks a file by the files search's view and a note by the notes search's", () => {
		const fileRow = row("Archive/scan.pdf", 0, { file: { kind: "pdf", pages: 1, units: [] } as never });
		const es = [head("Results"), fileRow, row("Archive/note.md"), row("b.md")];
		const notes = Ranks.of({ pinned: [], notes: [], folders: ["Archive"] });
		const got = rankRows(es, (file) => (file ? null : notes), true);
		expect(shape(got)).toEqual([
			"# Results",
			"Archive/scan.pdf",
			"b.md",
			"# Ranked lower: Archive",
			"Archive/note.md",
		]);
	});
});

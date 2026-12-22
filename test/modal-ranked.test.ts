import { describe, expect, it } from "vitest";
import { type Entry, sortEntries } from "../src/modal/jet-modal";
import { rankRows } from "../src/modal/ranked";
import { layoutBoth } from "../src/modal/both";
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
	it("puts the pinned first in each section and the lowered in one section at the end, under one quiet line", () => {
		const got = rankRows(
			lisbon(),
			view({ pinned: ["Projects/Race — Lisbon Half Marathon 2027.md"], folders: ["Archive"] }),
			true,
		);
		expect(shape(got)).toEqual([
			"# Titles",
			"📌 Projects/Race — Lisbon Half Marathon 2027.md",
			"Resources/A short history of the Lisbon earthquake of 1755.md",
			"# In text",
			"Areas/Languages/Deutsch.md",
			"# Ranked lower: Archive",
			"Archive/Moving to Lisbon/Moving to Lisbon.md",
			"Archive/Moving to Lisbon/First week in Lisbon.md",
			"Archive/Moving to Lisbon/Movers quotes.md",
			"create",
		]);
		const lines = got.filter((e) => e.type === "header" && e.lower);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatchObject({ plain: true, lower: true });
		// Each section counts the rows it still lists.
		expect(got.find((e) => e.type === "header" && e.label === "Titles")).toMatchObject({ count: 6 });
		expect(got.find((e) => e.type === "header" && e.label === "In text")).toMatchObject({ count: 41 });
	});

	it("keeps each lowered row as it is, saying which section it came from", () => {
		const text = row("Archive/b.md", 0, { excerpt: { text: "the b line", marks: [], more: 0 } });
		const es = [head("Titles", 2), row("Archive/a.md"), row("x.md"), head("In text", 1), text];
		const got = rankRows(es, view({ folders: ["Archive"] }), true);
		expect(shape(got)).toEqual(["# Titles", "x.md", "# Ranked lower: Archive", "Archive/a.md", "Archive/b.md"]);
		expect(got[3]).toMatchObject({ path: "Archive/a.md", under: "Titles" });
		expect(got[4]).toMatchObject({ excerpt: { text: "the b line" }, under: "In text" });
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

	it("names each reason once, across the sections", () => {
		const es = [head("Titles"), row("a.md"), row("Archive/b.md"), head("In text"), row("Archive/c.md")];
		const got = rankRows(es, view({ folders: ["Archive"] }), true);
		expect(got.filter((e) => e.type === "header" && e.lower)).toEqual([
			{ type: "header", label: "Ranked lower: Archive", plain: true, lower: true },
		]);
	});

	it("draws no line when every result is lowered", () => {
		const es = [head("Titles"), row("Archive/a.md"), head("In text"), row("Archive/b.md")];
		expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
			"# Titles",
			"Archive/a.md",
			"# In text",
			"Archive/b.md",
		]);
	});

	it("drops a section all of whose results are lowered", () => {
		const es = [head("Titles", 1), row("Archive/a.md"), head("In text", 2), row("b.md"), row("Archive/c.md")];
		expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
			"# In text",
			"b.md",
			"# Ranked lower: Archive",
			"Archive/a.md",
			"Archive/c.md",
		]);
	});

	it("drops a section all of whose results are lowered when rows under the list follow it", () => {
		for (const under of [
			{ type: "files-hint", lead: "", rest: "" },
			{ type: "core", query: "q" },
			{ type: "create", text: "q" },
		] as Entry[]) {
			const es = [
				head("Titles", 1),
				row("a.md"),
				head("In text", 2),
				row("Archive/b.md"),
				row("Archive/c.md"),
				under,
			];
			expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
				"# Titles",
				"a.md",
				"# Ranked lower: Archive",
				"Archive/b.md",
				"Archive/c.md",
				under.type,
			]);
		}
	});

	it("counts the files a Files block still lists", () => {
		const file = (p: string) => row(p, 0, { file: { kind: "pdf", pages: 1, page: 0, units: [] } as never });
		const es: Entry[] = [
			head("Titles", 1),
			row("a.md"),
			{ type: "header", label: "Files", plain: true, count: 3, unit: "file" },
			file("Archive/x.pdf"),
			file("y.pdf"),
			file("z.pdf"),
		];
		const got = rankRows(es, view({ folders: ["Archive"] }), true);
		expect(got.find((e) => e.type === "header" && e.label === "Files")).toMatchObject({ count: 2, unit: "file" });
	});

	it("comes after the files' own block and after the notes found by meaning", () => {
		const file = (p: string) => row(p, 0, { file: { kind: "pdf", pages: 1, page: 0, units: [] } as never });
		const es: Entry[] = [
			{ type: "files", line: { n: "2 found", text: "below the notes", cls: "", key: "", list: false } },
			head("Titles", 2),
			row("Archive/a.md"),
			row("b.md"),
			head("By meaning", 2),
			row("Archive/m.md", 0, { meaning: true }),
			row("n.md", 0, { meaning: true }),
			{ type: "header", label: "Files", plain: true, count: 2, unit: "file" },
			file("Archive/scan.pdf"),
			file("plan.pdf"),
			{ type: "files-hint", lead: "", rest: "" },
		];
		expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
			"files",
			"# Titles",
			"b.md",
			"# By meaning",
			"n.md",
			"# Files",
			"plan.pdf",
			"# Ranked lower: Archive",
			"Archive/a.md",
			"Archive/m.md",
			"Archive/scan.pdf",
			"files-hint",
		]);
	});

	it("in one list, comes after every file", () => {
		const file = (p: string) => row(p, 0, { file: { kind: "pdf", pages: 1, page: 0, units: [] } as never });
		const es: Entry[] = [
			head("Results", 4),
			row("Archive/a.md"),
			file("x.pdf"),
			row("b.md"),
			file("Archive/y.pdf"),
			file("z.pdf"),
		];
		expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
			"# Results",
			"x.pdf",
			"b.md",
			"z.pdf",
			"# Ranked lower: Archive",
			"Archive/a.md",
			"Archive/y.pdf",
		]);
	});

	it("leaves a group's more row in its group", () => {
		const es: Entry[] = [
			head("By words", 7),
			row("a.md"),
			row("Archive/b.md"),
			{ type: "more", group: "words", n: 5, label: "By words" },
			head("By meaning", 1),
			row("m.md", 0, { meaning: true }),
		];
		expect(shape(rankRows(es, view({ folders: ["Archive"] }), true))).toEqual([
			"# By words",
			"a.md",
			"more",
			"# By meaning",
			"m.md",
			"# Ranked lower: Archive",
			"Archive/b.md",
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

	it("gives the same list back when nothing it lists is pinned or lowered", () => {
		const es = [head("Titles", 1), row("a.md"), head("In text", 1), row("b.md")];
		expect(rankRows(es, view({ folders: ["Archive"] }), true)).toBe(es);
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

describe("words and meaning at once, with lowered rows", () => {
	const archive = Ranks.of({ pinned: [], notes: [], folders: ["Archive"] });
	const low = (e: Extract<Entry, { type: "item" }>) => archive?.group(e.path) === 2;
	const both = (words: string[]) =>
		rankRows(
			layoutBoth(
				words.map((p) => row(p)),
				"groups",
				"best",
				new Set(),
				(xs) => [...xs.filter((x) => !low(x)), ...xs.filter(low)],
				low,
			),
			() => archive,
			true,
		);

	it("cuts a group on the rows that are not lowered; the lowered ones all go to the end", () => {
		const got = both(["a.md", "b.md", "c.md", ...Array.from({ length: 6 }, (_, i) => `Archive/${i}.md`)]);
		expect(shape(got)).toEqual([
			"# By words",
			"a.md",
			"b.md",
			"c.md",
			"# Ranked lower: Archive",
			...Array.from({ length: 6 }, (_, i) => `Archive/${i}.md`),
		]);
		expect(got[0]).toMatchObject({ count: 3 });
	});

	it("keeps the more row for the hidden rows that are not lowered, and counts only those", () => {
		const normal = Array.from({ length: 8 }, (_, i) => `n${i}.md`);
		const got = both([...normal, "Archive/x.md", "Archive/y.md"]);
		expect(shape(got)).toEqual([
			"# By words",
			...normal.slice(0, 5),
			"more",
			"# Ranked lower: Archive",
			"Archive/x.md",
			"Archive/y.md",
		]);
		expect(got[0]).toMatchObject({ count: 8 });
		expect(got.find((e) => e.type === "more")).toMatchObject({ n: 3 });
	});
});

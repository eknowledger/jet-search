import { describe, expect, it } from "vitest";
import type { Entry, Sort } from "../../src/modal/jet-modal";
import {
	composeResults,
	type FileItem,
	fileItem,
	fileMore,
	fuse,
	hasFilesCue,
	keepBelowSelection,
	lineView,
	rowKey,
	subRows,
} from "../../src/files/ui/layout";
import { rankRows } from "../../src/modal/ranked";
import { searchedOf } from "../../src/modal/searched";
import { Ranks } from "../../src/pins/ranks";

const note = (name: string): Extract<Entry, { type: "item" }> => ({
	type: "item",
	path: `${name}.md`,
	title: name,
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});
const file = (path: string, units = [3, 7, 9], pages = 12): FileItem =>
	fileItem({ path, pages, units: units.map((n) => ({ n })), mtime: 0, ctime: 0, size: 1 }, new Map(), ["tax"], 0);
const keys = (e: readonly Entry[]) => e.map((x) => (x.type === "files" ? "LINE" : (rowKey(x) ?? x.type)));

describe("the Files line", () => {
	it("says each state in words, the switch always there", () => {
		expect(lineView({ found: null, phase: "ready", layout: "block" })).toEqual({
			n: "",
			text: "searching…",
			cls: "is-busy",
			key: "",
			list: false,
		});
		expect(lineView({ found: 6, phase: "ready", layout: "block" })).toEqual({
			n: "6 found",
			text: "below the notes",
			cls: "",
			key: "Jump to files",
			list: false,
		});
		expect(lineView({ found: 0, phase: "ready", layout: "block" })).toMatchObject({
			text: "none found",
			cls: "is-quiet",
			key: "",
		});
		expect(lineView({ found: 2, phase: "building", layout: "block" })).toMatchObject({
			n: "2 found so far",
			text: "· still reading",
			cls: "is-busy",
			key: "Jump to files",
		});
		expect(lineView({ found: 4, phase: "rebuilding", layout: "block" })).toMatchObject({
			n: "4 found",
			text: "· rebuilding",
			cls: "is-busy",
		});
		expect(lineView({ found: 6, phase: "ready", layout: "list" })).toEqual({
			n: "6 found",
			text: "in the list",
			cls: "",
			key: "Next file",
			list: true,
		});
	});
});

describe("file rows", () => {
	it("name without extension, badge, the best page, +2 more pages, the words marked in the name", () => {
		const f = fileItem(
			{
				path: "Finance/2025/Tax/2025 Tax Return (filed).pdf",
				pages: 12,
				units: [{ n: 3 }, { n: 7 }, { n: 9 }],
				mtime: 0,
				ctime: 0,
				size: 1,
			},
			new Map([
				[
					"Finance/2025/Tax/2025 Tax Return (filed).pdf#3",
					{ n: 3, label: "page 3", text: "the tax return for 2025", marks: [[4, 7]] },
				],
			]),
			["tax", "return"],
			0,
		);
		expect(f.title).toBe("2025 Tax Return (filed)");
		expect(f.badge).toBe("PDF");
		expect(f.crumb).toBe("Finance / 2025 / Tax");
		expect(f.reasons).toEqual(["page 3 of 12"]);
		expect(f.excerpt?.text).toBe("the tax return for 2025");
		expect(f.icon).toBe("file-text");
		expect(fileMore(f)).toBe("+2 more pages");
		expect(f.titleRanges).toEqual([
			[5, 8],
			[9, 15],
		]);
		expect(subRows(f).map((r) => [r.title, r.file.page, r.file.sub])).toEqual([
			["page 7 of 12", 7, true],
			["page 9 of 12", 9, true],
		]);
		expect(new Set(subRows(f).map(rowKey)).size).toBe(2);
	});

	it("a file found by meaning alone has the by meaning badge and its closest page", () => {
		const f = fileItem(
			{
				path: "Home/Flat/Documents/Tenancy handbook.pdf",
				pages: 214,
				units: [{ n: 37 }],
				mtime: 0,
				ctime: 0,
				size: 1,
				meaning: { by: "meaning" },
			},
			new Map(),
			[],
			0,
		);
		expect(f.badge).toBe("by meaning");
		expect(f.meaning).toBe(true);
		expect(f.reasons).toEqual(["page 37 of 214"]);
		expect(f.icon).toBe("file-text");
		// Found by words too: the kind's badge, as without meaning.
		const both = fileItem(
			{ path: "a.pdf", pages: 2, units: [{ n: 1 }], mtime: 0, ctime: 0, size: 1, meaning: { by: "both" } },
			new Map(),
			["deposit"],
			0,
		);
		expect(both.badge).toBe("PDF");
		expect(both.meaning).toBeUndefined();
	});

	it("a file found by its name only says so", () => {
		const f = file("Archive/Atlas-site-photos.pdf", [0], 0);
		expect(f.reasons).toEqual(["name only"]);
		expect(fileMore(f)).toBe("");
	});

	it("a file with nothing found in it (listed by filters alone) names no page and no reason", () => {
		const f = file("Archive/Atlas-site-photos.pdf", [], 0);
		expect(f.reasons).toEqual([]);
		expect(f.excerpt).toBeNull();
		expect(f.file.page).toBe(0);
		expect(fileMore(f)).toBe("");
	});
});

describe("where files appear", () => {
	const notes: Entry[] = [{ type: "header", label: "Results", count: 2 }, note("A"), note("B")];
	const files = [file("x.pdf"), file("y.docx")];

	it("their own block: the line, the notes unchanged, then Files with its count", () => {
		const out = composeResults({ notes, files, layout: "block", phase: "ready", filesOnly: false });
		expect(keys(out)).toEqual(["LINE", "header", "n:A.md", "n:B.md", "header", "n:x.pdf", "n:y.docx"]);
		expect(out[4]).toMatchObject({ label: "Files", count: 2, unit: "file" });
	});

	it("a scope that holds no note: its line stays under the Files line with no file found, and goes above files found, in both layouts", () => {
		const empty: Entry[] = [
			{
				type: "notice",
				title: "Woodworking holds no note",
				detail: "Search everywhere, or create the note in it.",
			},
			{ type: "header", label: "Try instead", plain: true },
			{ type: "widen", label: "Search everywhere for “pace”", detail: "12 notes outside Woodworking" },
			{ type: "create", text: "pace", detail: "In Woodworking · Hobbies/Woodworking" },
		];
		for (const layout of ["block", "list"] as const) {
			const none = composeResults({ notes: empty, files: [], layout, phase: "ready", filesOnly: false });
			expect(none.map((e) => e.type)).toEqual(["files", "notice", "header", "widen", "create"]);
			expect(none[1]).toEqual(empty[0]);
			const found = composeResults({ notes: empty, files, layout, phase: "ready", filesOnly: false });
			expect(found.some((e) => e.type === "notice")).toBe(false);
			expect(found.filter((e) => e.type === "widen" || e.type === "create")).toHaveLength(2);
			expect(found.filter((e) => e.type === "item")).toHaveLength(2);
		}
	});

	it("scopes joined by and with no note in all of them: their line alone in both layouts, as the window paints it first", () => {
		const join: Entry[] = [{ type: "join-empty", names: ["Atlas", "Cobalt"] }];
		for (const layout of ["block", "list"] as const)
			expect(composeResults({ notes: join, files, layout, phase: "ready", filesOnly: false })).toEqual(join);
	});

	it("while the first build reads: the block says still reading and how many so far", () => {
		const out = composeResults({ notes, files, layout: "block", phase: "building", filesOnly: false });
		expect(out[4]).toMatchObject({ label: "Files · still reading", count: 2, unit: "so far" });
	});

	it("one list: the line, one Results header, notes and files taking turns", () => {
		const out = composeResults({ notes, files, layout: "list", phase: "ready", filesOnly: false });
		expect(keys(out)).toEqual(["LINE", "header", "n:A.md", "n:x.pdf", "n:B.md", "n:y.docx"]);
		expect(out[1]).toMatchObject({ label: "Results", count: 4 });
	});

	describe("one list for filters alone, no word typed", () => {
		type It = FileItem | Extract<Entry, { type: "item" }>;
		const at = (e: It, mtime: number, ctime = 0) => ({ ...e, mtime, ctime });
		const listedNotes = (total: number, ...rows: It[]): Entry[] => [
			{ type: "header", label: "Results", count: total },
			...rows,
		];
		const one = (
			notes: Entry[],
			files: It[],
			o: { total?: number; order?: Sort; group?: (e: It) => number } = {},
		) =>
			composeResults({
				notes,
				files: files as FileItem[],
				layout: "list",
				phase: "ready",
				filesOnly: false,
				...(o.total === undefined ? {} : { total: o.total }),
				listed: { order: o.order ?? "best", ...(o.group ? { group: o.group } : {}) },
			});

		it("puts notes and files together by their last change, each list keeping its order", () => {
			const notes = listedNotes(3, at(note("A"), 900), at(note("B"), 500), at(note("C"), 100));
			const out = one(notes, [at(file("x.pdf"), 700), at(file("y.docx"), 50)]);
			expect(keys(out)).toEqual(["LINE", "header", "n:A.md", "n:x.pdf", "n:B.md", "n:C.md", "n:y.docx"]);
		});

		it("stops where the notes cut short run out: no file older than a note left out; the notes all stay", () => {
			// Ten notes kept, three listed: a file older than the third could come after notes not listed.
			const notes = listedNotes(10, at(note("A"), 900), at(note("B"), 500), at(note("C"), 100));
			expect(keys(one(notes, [at(file("x.pdf"), 700), at(file("y.docx"), 50)]))).toEqual([
				"LINE",
				"header",
				"n:A.md",
				"n:x.pdf",
				"n:B.md",
				"n:C.md",
			]);
			// Five files kept, two listed: the notes all stay, older than the second file too, as a late or cut
			// files answer never takes away notes already drawn; the files not listed are left out.
			const all = listedNotes(3, at(note("A"), 900), at(note("B"), 500), at(note("C"), 100));
			const out = one(all, [at(file("x.pdf"), 700), at(file("y.docx"), 600)], { total: 5 });
			expect(keys(out)).toEqual(["LINE", "header", "n:A.md", "n:x.pdf", "n:y.docx", "n:B.md", "n:C.md"]);
			// The Files line still counts every file kept.
			expect(out[0]).toMatchObject({ type: "files", line: { n: "5 found" } });
		});

		it("counts every note and file the filters keep on the one header, not the rows listed", () => {
			const notes = listedNotes(70, at(note("A"), 900), at(note("B"), 500));
			const out = one(notes, [at(file("x.pdf"), 700), at(file("y.docx"), 600)], { total: 5 });
			expect(out[1]).toMatchObject({ type: "header", label: "Results", count: 75 });
			// No note kept: the files' count alone.
			const none = one([{ type: "notice", title: "No notes match these filters" }], [at(file("x.pdf"), 1)], {
				total: 9,
			});
			expect(none[1]).toMatchObject({ type: "header", label: "Results", count: 9 });
		});

		it("puts them together in the order chosen, a note first on a tie", () => {
			const notes = listedNotes(2, at(note("Atlas"), 1, 300), at(note("Kiosk"), 1, 100));
			const files = [at(file("Docs/Hazel.pdf"), 1, 200), at(file("Docs/Kiosk.pdf"), 1, 100)];
			expect(keys(one(notes, files, { order: "created-new" }))).toEqual([
				"LINE",
				"header",
				"n:Atlas.md",
				"n:Docs/Hazel.pdf",
				"n:Kiosk.md",
				"n:Docs/Kiosk.pdf",
			]);
			expect(keys(one(notes, files, { order: "title" })).slice(2)).toEqual([
				"n:Atlas.md",
				"n:Docs/Hazel.pdf",
				"n:Kiosk.md",
				"n:Docs/Kiosk.pdf",
			]);
		});

		it("keeps the pinned of both first and the lowered last, each group by last change", () => {
			const notes = listedNotes(2, at(note("Pinned"), 100), at(note("New"), 900));
			const files = [at(file("Docs/mid.pdf"), 500), at(file("Docs/low.pdf"), 950)];
			const group = (e: It): number => (e.path === "Pinned.md" ? 0 : e.path === "Docs/low.pdf" ? 2 : 1);
			expect(keys(one(notes, files, { group })).slice(2)).toEqual([
				"n:Pinned.md",
				"n:New.md",
				"n:Docs/mid.pdf",
				"n:Docs/low.pdf",
			]);
		});
	});

	it("keeps the notes' corrections on the first notes header, in a list and in blocks, and the line with a row", () => {
		const corrected = { text: "bitchen", fixes: [{ word: "bitchen", to: ["kitchen"] }] };
		const with2: Entry[] = [
			{ type: "header", label: "Titles", count: 1, corrected },
			{ ...note("A"), near: true, fixes: ["kitchen"] },
			{ type: "header", label: "In text", count: 1 },
			{ ...note("B"), fixes: ["kitchen"] },
		];
		const list = composeResults({ notes: with2, files, layout: "list", phase: "ready", filesOnly: false });
		expect(list[1]).toMatchObject({ label: "Results", corrected });
		expect(searchedOf(list)).toEqual([{ text: "kitchen", fix: true }]);
		// A file holds the word as typed: the guessed title row goes, and its header with it; the line moves on.
		const typed = [{ ...file("x.pdf"), asTyped: true }];
		const block = composeResults({ notes: with2, files: typed, layout: "block", phase: "ready", filesOnly: false });
		const heads = block.filter((e) => e.type === "header");
		expect(heads.map((h) => [h.type === "header" && h.label, h.type === "header" && !!h.corrected])).toEqual([
			["In text", true],
			["Files", false],
		]);
		expect(searchedOf(block)).toEqual([{ text: "kitchen", fix: true }]);
	});

	it("says no Searched for line once every row that held the correction goes for a file with the word as typed", () => {
		const corrected = { text: "bitchen", fixes: [{ word: "bitchen", to: ["kitchen"] }] };
		const guessed: Entry[] = [
			{ type: "header", label: "Results", count: 2, corrected },
			{ ...note("A"), near: true, fixes: ["kitchen"] },
			{ ...note("B"), near: true, fixes: ["kitchen"] },
		];
		const typed = [{ ...file("x.pdf"), asTyped: true }];
		for (const layout of ["block", "list"] as const) {
			const out = composeResults({ notes: guessed, files: typed, layout, phase: "ready", filesOnly: false });
			expect([layout, keys(out).filter((k) => k.endsWith(".md"))]).toEqual([layout, []]);
			expect([layout, searchedOf(out) ?? null]).toEqual([layout, null]);
		}
	});

	it("keeps the guessed notes when the only row as typed is a file with some of the words", () => {
		const guessed: Entry[] = [
			{ type: "header", label: "Results", count: 2 },
			{ ...note("A"), near: true },
			{ ...note("B"), near: true },
		];
		const some = [{ ...file("x.pdf"), asTyped: true, partial: true }];
		for (const layout of ["block", "list"] as const) {
			const out = composeResults({ notes: guessed, files: some, layout, phase: "ready", filesOnly: false });
			expect([layout, keys(out).filter((k) => k.startsWith("n:"))]).toEqual([layout, ["n:A.md", "n:B.md"]]);
		}
	});

	it("files only: one Results block, no Files line; searching and none said in the list", () => {
		expect(keys(composeResults({ notes: [], files, layout: "block", phase: "ready", filesOnly: true }))).toEqual([
			"header",
			"n:x.pdf",
			"n:y.docx",
		]);
		expect(composeResults({ notes: [], files: null, layout: "list", phase: "ready", filesOnly: true })[0]).toEqual({
			type: "notice",
			title: "Searching files…",
			status: true,
		});
		// Still reading: how the search stands. Read: nothing found, with Why?.
		const none = (phase: "building" | "ready") =>
			composeResults({ notes: [], files: [], layout: "list", phase, filesOnly: true })[0];
		expect(none("building")).toEqual({
			type: "notice",
			title: "No files match yet",
			detail: "Jet is still reading your files.",
			status: true,
		});
		expect(none("ready")).toEqual({ type: "notice", title: "No files match" });
	});

	it("fuse: equal ranks alternate, a note first; the longer list runs on", () => {
		const n = [note("A"), note("B"), note("C")];
		expect(fuse(n, [files[0] as FileItem]).map((e) => e.title)).toEqual(["A", "x", "B", "C"]);
	});

	it("fuse: rows with the words as typed come first, taking turns; then the rest", () => {
		const typed = <T extends { asTyped?: boolean }>(e: T): T => ({ ...e, asTyped: true });
		const f = (t: string, asTyped = false) => ({
			...(files[0] as FileItem),
			title: t,
			...(asTyped ? { asTyped } : {}),
		});
		// A note found by a word form ("حبة" for "الحب") goes below the files that hold the word.
		expect(fuse([note("soup")], [f("pdf", true), f("epub", true)]).map((e) => e.title)).toEqual([
			"pdf",
			"epub",
			"soup",
		]);
		expect(fuse([typed(note("A")), note("B")], [f("x"), f("y", true)]).map((e) => e.title)).toEqual([
			"A",
			"y",
			"B",
			"x",
		]);
		// No row holds the words as typed (a word being typed): the turns are as before.
		expect(fuse([note("A"), note("B")], [f("x")]).map((e) => e.title)).toEqual(["A", "x", "B"]);
	});

	it("block: no notes' nothing-found notice above a Files block with files", () => {
		const notes: Entry[] = [{ type: "notice", title: "No results" }];
		const out = composeResults({
			notes,
			files: [files[0] as FileItem],
			layout: "block",
			phase: "ready",
			filesOnly: false,
		});
		expect(out.some((e) => e.type === "notice")).toBe(false);
	});

	it("rows with only some of the words go when a note or file has them all", () => {
		const part = <T extends object>(e: T): T => ({ ...e, partial: true });
		const both = { ...(files[0] as FileItem), title: "do thi" };
		expect(fuse([part(note("To do"))], [both]).map((e) => e.title)).toEqual(["do thi"]);
		const notes: Entry[] = [{ type: "header", label: "Results", count: 1 }, part(note("To do"))];
		const out = composeResults({ notes, files: [both], layout: "block", phase: "ready", filesOnly: false });
		expect(out.filter((e) => e.type === "item").map((e) => (e as Item).title)).toEqual(["do thi"]);
		// None has them all: the partial rows are all there is.
		expect(fuse([part(note("To do"))], [part(both)]).map((e) => e.title)).toEqual(["To do", "do thi"]);
	});

	it("block: notes found only by a near spelling go when a file holds the words as typed", () => {
		const near = <T extends object>(e: T): T => ({ ...e, near: true });
		const notes: Entry[] = [{ type: "header", label: "Results", count: 2 }, near(note("cat")), near(note("cost"))];
		const cast = { ...(files[0] as FileItem), title: "cast", asTyped: true };
		const out = composeResults({ notes, files: [cast], layout: "block", phase: "ready", filesOnly: false });
		expect(out.filter((e) => e.type === "item").map((e) => (e as Item).title)).toEqual(["cast"]);
		expect(out.some((e) => e.type === "header" && e.label === "Results")).toBe(false);
	});

	it("fuse: rows found only by a near spelling are left out when a row holds the words as typed", () => {
		const near = <T extends object>(e: T): T => ({ ...e, near: true });
		const f = (t: string, asTyped = false) => ({
			...(files[0] as FileItem),
			title: t,
			...(asTyped ? { asTyped } : {}),
		});
		// "cast": a file has it; the notes only have cat and cost.
		expect(fuse([near(note("cat")), near(note("cost"))], [f("cast", true)]).map((e) => e.title)).toEqual(["cast"]);
		// A row with a form of the word (столом for стол) is no guess either: the near spellings go.
		const form = { ...(files[0] as FileItem), title: "stolom" };
		expect(fuse([near(note("stal"))], [form]).map((e) => e.title)).toEqual(["stolom"]);
		// Nothing as typed: the guesses are all there is.
		expect(fuse([near(note("cat"))], [near(f("cost"))]).map((e) => e.title)).toEqual(["cat", "cost"]);
	});
});

describe("no row above the selection after the first paint", () => {
	it("a file that would land above the selected note goes just below it", () => {
		const prev = composeResults({
			notes: [note("A"), note("B"), note("C")],
			files: null,
			layout: "list",
			phase: "ready",
			filesOnly: false,
		});
		// B is selected; the files arrive and one list would put x between A and B.
		const next = composeResults({
			notes: [note("A"), note("B"), note("C")],
			files: [file("x.pdf"), file("y.pdf")],
			layout: "list",
			phase: "ready",
			filesOnly: false,
		});
		expect(keys(next)).toEqual(["LINE", "header", "n:A.md", "n:x.pdf", "n:B.md", "n:y.pdf", "n:C.md"]);
		const kept = keepBelowSelection(next, prev, "n:B.md");
		expect(keys(kept)).toEqual(["LINE", "header", "n:A.md", "n:B.md", "n:x.pdf", "n:y.pdf", "n:C.md"]);
	});

	it("rows already above the selection stay; nothing changes when nothing new lands above", () => {
		const prev = composeResults({
			notes: [note("A")],
			files: [file("x.pdf"), file("y.pdf")],
			layout: "block",
			phase: "ready",
			filesOnly: false,
		});
		// y is selected, x above it; a Rebuild finds z, better than both.
		const next = composeResults({
			notes: [note("A")],
			files: [file("z.pdf"), file("x.pdf"), file("y.pdf")],
			layout: "block",
			phase: "ready",
			filesOnly: false,
		});
		expect(keys(keepBelowSelection(next, prev, "n:y.pdf"))).toEqual([
			"LINE",
			"n:A.md",
			"header",
			"n:x.pdf",
			"n:y.pdf",
			"n:z.pdf",
		]);
		expect(keepBelowSelection(prev, prev, "n:y.pdf")).toEqual(prev);
	});

	it("over random paints, every selected row keeps the same rows above it, files never added", () => {
		let seed = 7;
		const rnd = (n: number): number => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return seed % n;
		};
		for (let run = 0; run < 200; run++) {
			const layout = rnd(2) ? "list" : "block";
			const ns = Array.from({ length: 1 + rnd(6) }, (_, i) => note(`N${i}`));
			const first = composeResults({ notes: ns, files: null, layout, phase: "ready", filesOnly: false });
			const sel = ns[rnd(ns.length)] as Entry;
			const fs = Array.from({ length: rnd(8) }, (_, i) => file(`F${i}.pdf`));
			const next = keepBelowSelection(
				composeResults({ notes: ns, files: fs, layout, phase: "ready", filesOnly: false }),
				first,
				rowKey(sel),
			);
			const at = next.findIndex((e) => rowKey(e) === rowKey(sel));
			const above = next.slice(0, at).filter((e) => e.type === "item" && e.file);
			expect(above).toEqual([]);
			expect(hasFilesCue(next)).toBe(true);
		}
	});
});

describe("late files beside the Ranked lower section", () => {
	const archive = Ranks.of({ pinned: [], notes: [], folders: ["Archive"] });
	const ranked = (es: Entry[]): Entry[] => rankRows(es, () => archive, true);
	const lowerAt = (es: readonly Entry[]): number => es.findIndex((e) => e.type === "header" && !!e.lower);

	it("in one list, a file that is not lowered stays above the line when a lowered row is selected", () => {
		const notes: Entry[] = [
			{ type: "header", label: "Titles", count: 3 },
			note("A"),
			note("Archive/B"),
			note("Archive/C"),
		];
		const prev = ranked(composeResults({ notes, files: null, layout: "list", phase: "ready", filesOnly: false }));
		expect(keys(prev)).toEqual(["LINE", "header", "n:A.md", "header", "n:Archive/B.md", "n:Archive/C.md"]);
		const next = ranked(
			composeResults({
				notes,
				files: [file("x.pdf"), file("Archive/y.pdf"), file("Archive/z.pdf")],
				layout: "list",
				phase: "ready",
				filesOnly: false,
			}),
		);
		// C is selected: x is not lowered, so it goes above the line; y would land above C, so it joins below.
		expect(keys(keepBelowSelection(next, prev, "n:Archive/C.md"))).toEqual([
			"LINE",
			"header",
			"n:A.md",
			"n:x.pdf",
			"header",
			"n:Archive/B.md",
			"n:Archive/C.md",
			"n:Archive/y.pdf",
			"n:Archive/z.pdf",
		]);
	});

	it("over random paints, in both layouts, no row that is not lowered is ever under the line", () => {
		let seed = 11;
		const rnd = (n: number): number => {
			seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
			return (seed >>> 16) % n;
		};
		for (let run = 0; run < 300; run++) {
			const layout = rnd(2) ? "list" : "block";
			const ns: Entry[] = [
				{ type: "header", label: "Titles" },
				...Array.from({ length: 1 + rnd(6) }, (_, i) => note(rnd(2) ? `Archive/N${i}` : `N${i}`)),
			];
			const first = ranked(composeResults({ notes: ns, files: null, layout, phase: "ready", filesOnly: false }));
			const sel = ns[1 + rnd(ns.length - 1)] as Entry;
			const fs = Array.from({ length: rnd(8) }, (_, i) => file(rnd(2) ? `Archive/F${i}.pdf` : `F${i}.pdf`));
			const next = keepBelowSelection(
				ranked(composeResults({ notes: ns, files: fs, layout, phase: "ready", filesOnly: false })),
				first,
				rowKey(sel),
			);
			const line = lowerAt(next);
			const items = (from: number, to: number) =>
				next.slice(from, to).filter((e): e is Extract<Entry, { type: "item" }> => e.type === "item");
			if (line >= 0) {
				expect(items(line, next.length).every((e) => e.path.startsWith("Archive/"))).toBe(true);
				expect(items(0, line).some((e) => e.path.startsWith("Archive/"))).toBe(false);
			}
			// The selected row's region keeps no new file above it.
			const at = next.findIndex((e) => rowKey(e) === rowKey(sel));
			const from = line >= 0 && at > line ? line : 0;
			expect(items(from, at).filter((e) => e.file)).toEqual([]);
		}
	});
});

describe("a Files cue in view for every Files query", () => {
	it("in every state and layout, and with files only", () => {
		for (const layout of ["block", "list"] as const)
			for (const phase of ["ready", "building", "rebuilding"] as const)
				for (const files of [null, [], [file("x.pdf")]])
					for (const notes of [[], [note("A")]])
						for (const filesOnly of [false, true])
							expect(
								hasFilesCue(
									composeResults({ notes: filesOnly ? [] : notes, files, layout, phase, filesOnly }),
								),
							).toBe(true);
	});
});

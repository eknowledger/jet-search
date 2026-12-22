import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery, withEither } from "../src/engine/query";

const note = (path: string, text: string, mtime = 0): NoteInput => ({ path, mtime, ...fieldsFromMarkdown(path, text) });

const corpus = (): NoteInput[] => [
	note(
		"Kitchen Renovation.md",
		"# Kitchen Renovation\nA kitchen we can cook in. The kitchen sink goes by the window.",
	),
	note("Floor tiles.md", "The kitchen floor keeps its terracotta tiles."),
	note("Sharpen a kitchen knife.md", "A whetstone and patience."),
	note("Bathroom.md", "New tiles for the bathroom wall."),
	note("Adopting a kitten.md", "A grey tabby kitten comes home."),
	note("Knitting.md", "Wool mittens for winter, and a mitten pattern."),
	note("Weekend in Witten.md", "A walk by the river."),
	note("Garden.md", "Seeds and soil."),
];

const engine = (notes = corpus()): JetEngine => {
	const e = new JetEngine();
	e.build(notes);
	return e;
};

const run = (e: JetEngine, text: string) => e.query(parseQuery(text), { now: 0 });
const paths = (e: JetEngine, text: string): string[] => run(e, text).hits.map((h) => h.path);

describe("a word that finds nothing, tried with another first letter", () => {
	it("finds the notes of the word it was meant to be, and says what it searched for", () => {
		const e = engine();
		const r = run(e, "bitchen ");
		expect(r.hits.map((h) => h.path).sort()).toEqual(
			["Floor tiles.md", "Kitchen Renovation.md", "Sharpen a kitchen knife.md"].sort(),
		);
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		expect(r.terms).toContain("kitchen");
		// Counted as a typo: one edit, and no word held as typed.
		expect(r.hits.every((h) => h.edits === 1 && h.exact === 0)).toBe(true);
	});

	it("finds a missing, an extra and a swapped first letter", () => {
		const e = engine();
		expect(paths(e, "itchen renovation ")[0]).toBe("Kitchen Renovation.md");
		expect(paths(e, "skitchen renovation ")[0]).toBe("Kitchen Renovation.md");
		expect(paths(e, "iktchen renovation ")[0]).toBe("Kitchen Renovation.md");
	});

	it("corrects only the word that finds nothing", () => {
		const e = engine();
		const r = run(e, "bitchen tiles ");
		expect(r.hits[0]?.path).toBe("Floor tiles.md");
		expect(r.hits[0]?.matched).toBe(2);
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		// Two words, each corrected.
		expect(run(e, "bitchen biles ").fixes).toEqual([
			{ word: "bitchen", to: ["kitchen"] },
			{ word: "biles", to: ["tiles"] },
		]);
	});

	it("runs no fallback for a word that finds something, or one under four letters", () => {
		const e = engine();
		const r = run(e, "kitchen ");
		expect(r.fixes).toBeUndefined();
		expect(r.hits.length).toBe(3);
		expect(run(e, "bat ").fixes).toBeUndefined();
		expect(run(e, "bat ").hits).toEqual([]);
		// Found as a typo with its own first letter: no other letter is tried (kitchn is kitchen).
		expect(run(e, "kitchn ").fixes).toBeUndefined();
		const none = run(e, "zqxwv ");
		expect(none.hits).toEqual([]);
		expect(none.fixes).toBeUndefined();
	});

	it("gives the word being typed the corrected word's prefixes", () => {
		const e = engine();
		const r = run(e, "bitten");
		expect(r.hits.map((h) => h.path).sort()).toEqual(
			["Adopting a kitten.md", "Knitting.md", "Weekend in Witten.md"].sort(),
		);
		// Most notes first: mitten and mittens are in one note, as kitten and Witten are.
		expect(r.fixes?.[0]?.word).toBe("bitten");
		expect([...(r.fixes?.[0]?.to ?? [])].sort()).toEqual(["kitten", "mitten", "witten"]);
		// The start of a word typed so far, corrected.
		expect(run(e, "bitche").fixes).toEqual([{ word: "bitche", to: ["kitche"] }]);
		expect(paths(e, "bitche").length).toBe(3);
	});

	it("names the corrections that find the most notes first", () => {
		const e = engine([
			note("a.md", "kitten"),
			note("b.md", "kitten"),
			note("c.md", "mitten"),
			note("d.md", "mitten"),
			note("e.md", "mitten"),
			note("f.md", "witten"),
		]);
		expect(run(e, "bitten ").fixes).toEqual([{ word: "bitten", to: ["mitten", "kitten", "witten"] }]);
	});

	it("names only the corrections the listed notes hold, each note once", () => {
		const e = engine([
			note("a.md", "kitten"),
			note("b.md", "kitten"),
			note("c.md", "kitten"),
			note("d.md", "mitten mittens mittenish"),
			note("e.md", "mitten mittens"),
			note("f.md", "witten tiles"),
		]);
		// Each note once, for the correction it holds best: kitten in three, mitten in two.
		expect(run(e, "bitten").fixes).toEqual([{ word: "bitten", to: ["kitten", "mitten", "witten"] }]);
		// Inside a scope, without an excluded word, with every word: only what is listed.
		const inScope = e.query(parseQuery("bitten "), { now: 0, allow: (p) => ["a.md", "b.md"].includes(p) });
		expect(inScope.fixes).toEqual([{ word: "bitten", to: ["kitten"] }]);
		expect(run(e, "bitten -kitten -mitten ").fixes).toEqual([{ word: "bitten", to: ["witten"] }]);
		expect(run(e, "bitten tiles ").fixes).toEqual([{ word: "bitten", to: ["witten"] }]);
	});

	it("says on each note which corrections it holds, and nothing on a search with none", () => {
		const e = engine([
			note("a.md", "kitten"),
			note("b.md", "mitten tiles"),
			note("c.md", "kitten mitten"),
			note("d.md", "tiles"),
		]);
		const by = (text: string) => new Map(run(e, text).hits.map((h) => [h.path, h.fixes]));
		const r = by("bitten ");
		expect(r.get("a.md")).toEqual(["kitten"]);
		expect(r.get("b.md")).toEqual(["mitten"]);
		expect(r.get("c.md")?.length).toBe(1);
		// A note found by a word as typed alone holds no correction.
		const two = by("bitten tiles ");
		expect(two.get("b.md")).toEqual(["mitten"]);
		expect(run(e, "tiles ").hits.every((h) => h.fixes === undefined)).toBe(true);
	});

	it("keeps an ordinary typo of another word beside it", () => {
		const e = engine([note("K.md", "kitchen sink"), note("T.md", "tiles"), note("T2.md", "tiles")]);
		const r = run(e, "bitchen tilse ");
		expect(r.hits.map((h) => [h.path, h.edits]).sort()).toEqual([
			["K.md", 1],
			["T.md", 1],
			["T2.md", 1],
		]);
	});

	it("ranks the corrected word like a typo, below a word found as typed", () => {
		const e = engine([note("Kitchen.md", "kitchen"), note("Tiles.md", "tiles"), note("Other.md", "nothing here")]);
		// No note holds both: the one with the word as typed comes first.
		expect(paths(e, "bitchen tiles ")).toEqual(["Tiles.md", "Kitchen.md"]);
	});

	it("gives a chip's choice word the same fallback", () => {
		const e = engine();
		const q = withEither(parseQuery("tiles "), [[{ text: "bitchen" }, { text: "garage" }]]);
		const r = e.query(q, { now: 0 });
		expect(r.hits.map((h) => h.path)).toEqual(["Floor tiles.md"]);
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
	});

	it("skips Chinese, Japanese, Thai, Lao, Khmer, Burmese, Arabic and Hebrew", () => {
		const e = engine([
			note("ar.md", "برنامج"),
			note("he.md", "תכנות"),
			note("th.md", "ประเทศ"),
			note("zh.md", "图书馆"),
		]);
		// Each with its first letter changed: never tried with another one (Thai still finds the word's end).
		for (const w of ["ترنامج", "שכנות", "บระเทศ", "书书馆"])
			expect([w, run(e, `${w} `).fixes]).toEqual([w, undefined]);
		expect(["ترنامج", "שכנות"].map((w) => run(e, `${w} `).hits.length)).toEqual([0, 0]);
	});

	it("tries once a note that held the word is deleted", () => {
		const e = engine();
		e.upsert(note("Bitchen.md", "bitchen"));
		expect(run(e, "bitchen ").fixes).toBeUndefined();
		e.delete("Bitchen.md");
		expect(run(e, "bitchen ").fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		// A word the frozen index holds only in a deleted note finds nothing too.
		e.merge();
		e.upsert(note("Witchen.md", "witchen"));
		e.merge();
		e.delete("Witchen.md");
		expect(run(e, "witchen ").fixes).toEqual([{ word: "witchen", to: ["kitchen"] }]);
	});

	it("corrects across segments, counting the notes of each", () => {
		const e = engine();
		e.upsert(note("New kitchen.md", "kitchen"));
		const r = run(e, "bitchen ");
		expect(r.fixes).toEqual([{ word: "bitchen", to: ["kitchen"] }]);
		expect(r.hits.map((h) => h.path)).toContain("New kitchen.md");
	});
});

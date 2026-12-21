import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { type ChoiceIn, parseQuery, withEither, withEitherPaths } from "../src/engine/query";

const note = (path: string, text: string, mtime = 0): NoteInput => ({ path, mtime, ...fieldsFromMarkdown(path, text) });

const engine = (notes: NoteInput[]): JetEngine => {
	const e = new JetEngine();
	e.build(notes);
	return e;
};

const find = (e: JetEngine, text: string, chips: ChoiceIn[][], sets: ReadonlyArray<readonly string[]> = []): string[] =>
	e.query(withEither(parseQuery(text), chips), { now: 0, sets }).hits.map((h) => h.path);

const vault = (): NoteInput[] => [
	note("Cobalt kitchen.md", "The kitchen tiles for Cobalt.", 10),
	note("Cobalt budget.md", "The yearly budget for Cobalt.", 20),
	note("Hazel kitchen.md", "Hazel's kitchen tiles and the grout.", 30),
	note("Walnut lamp.md", "A walnut lamp for the hall.", 40),
	note("Atlas notes.md", "Atlas meeting notes.", 50),
];
const COBALT = ["Cobalt kitchen.md", "Cobalt budget.md"];

describe("a choice of words and notes", () => {
	it("takes words and a filter's notes as one choice", () => {
		const q = withEither(parseQuery(""), [[{ text: "kitchen", set: 0 }, { text: "lamp" }]]);
		expect(q.words).toEqual(["kitchen", "lamp"]);
		expect(q.either?.chips[0]).toEqual([{ words: [0], set: 0 }, { words: [1] }]);
	});

	it("keeps every quoted phrase of a choice", () => {
		const q = withEither(parseQuery(""), [[{ text: '"floor tiles" "grey grout" hall' }, { text: "lamp" }]]);
		expect(q.either?.chips[0]?.[0]).toMatchObject({ phrases: ["floor tiles", "grey grout"] });
		expect(q.either?.chips[0]?.[1]).toEqual({ words: [q.words.indexOf("lamp")] });
	});

	it("is the notes alone when its text has no word", () => {
		const q = withEither(parseQuery("kitchen "), [[{ text: "???", set: 0 }, { text: "lamp" }]]);
		expect(q.either?.chips[0]).toEqual([{ words: [], set: 0 }, { words: [0] }]);
	});

	it("holds for a note with every word of it among its notes, and no other", () => {
		const e = engine(vault());
		// (kitchen and in Cobalt) or lamp
		expect(new Set(find(e, "", [[{ text: "kitchen", set: 0 }, { text: "lamp" }]], [COBALT]))).toEqual(
			new Set(["Cobalt kitchen.md", "Walnut lamp.md"]),
		);
	});

	it("brings no note of its set that lacks its words", () => {
		const e = engine(vault());
		const found = find(e, "", [[{ text: "kitchen", set: 0 }, { text: "meeting" }]], [COBALT]);
		expect(found).not.toContain("Cobalt budget.md");
		expect(new Set(found)).toEqual(new Set(["Cobalt kitchen.md", "Atlas notes.md"]));
	});

	it("needs every word of the choice as well as its notes", () => {
		const e = engine(vault());
		expect(find(e, "", [[{ text: "kitchen grout", set: 0 }, { text: "lamp" }]], [["Hazel kitchen.md"]])).toEqual(
			expect.arrayContaining(["Hazel kitchen.md", "Walnut lamp.md"]),
		);
		expect(find(e, "", [[{ text: "kitchen grout", set: 0 }, { text: "lamp" }]], [COBALT])).toEqual([
			"Walnut lamp.md",
		]);
	});

	it("says which choices a note holds, by words and notes", () => {
		const e = engine(vault());
		const hits = e.query(withEither(parseQuery(""), [[{ text: "kitchen", set: 0 }, { text: "tiles" }]]), {
			now: 0,
			sets: [COBALT],
		}).hits;
		const by = new Map(hits.map((h) => [h.path, h.picked]));
		expect(by.get("Cobalt kitchen.md")).toBe(0b11);
		expect(by.get("Hazel kitchen.md")).toBe(0b10);
	});

	it("travels as text and paths together", () => {
		const { q, sets } = withEitherPaths(parseQuery(""), [
			[{ text: "kitchen", paths: COBALT }, { text: "lamp" }, { paths: ["Atlas notes.md"] }],
		]);
		expect(sets).toEqual([COBALT, ["Atlas notes.md"]]);
		expect(q.either?.chips[0]).toEqual([{ words: [0], set: 0 }, { words: [1] }, { words: [], set: 1 }]);
	});

	it("finds a note still in the delta by words and notes", () => {
		const e = engine(vault());
		e.upsert(note("Cobalt hall.md", "A new kitchen for Cobalt."));
		expect(find(e, "", [[{ text: "kitchen", set: 0 }, { text: "lamp" }]], [["Cobalt hall.md"]])).toContain(
			"Cobalt hall.md",
		);
	});

	it("holds a choice whose words take all 32 bits", () => {
		const words = Array.from(
			{ length: 32 },
			(_, i) => `zq${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`,
		);
		const e = engine([note("All.md", words.join(" ")), note("Lamp.md", "a lamp")]);
		// The lamp is a filter's note: its choice takes no word of its own.
		expect(new Set(find(e, "", [[{ text: words.join(" ") }, { set: 0 }]], [["Lamp.md"]]))).toEqual(
			new Set(["All.md", "Lamp.md"]),
		);
	});

	it("reads a quote inside a Hebrew abbreviation as part of the word, not a phrase", () => {
		const q = withEither(parseQuery(""), [[{ text: 'דו"ח מע"מ' }, { text: "lamp" }]]);
		expect(q.either?.chips[0]?.[0]?.phrases).toBeUndefined();
		const r = withEither(parseQuery(""), [[{ text: 'דו"ח "floor tiles"' }, { text: "lamp" }]]);
		expect(r.either?.chips[0]?.[0]?.phrases).toEqual(["floor tiles"]);
	});

	it("counts a word once against the limit, however many choices share it", () => {
		const shared = Array.from({ length: 20 }, (_, i) => `w${i}x`).join(" ");
		const q = withEither(parseQuery(""), [
			[{ text: "x" }, { text: `${shared} b` }, { text: `${shared} c` }, { text: `${shared} d` }],
		]);
		expect(q.either?.chips[0]).toHaveLength(3);
	});
});

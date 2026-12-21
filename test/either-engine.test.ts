import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { type ChoiceIn, parseQuery, slotCount, withEither } from "../src/engine/query";

const note = (path: string, text: string, mtime = 0): NoteInput => ({ path, mtime, ...fieldsFromMarkdown(path, text) });

const engine = (notes: NoteInput[]): JetEngine => {
	const e = new JetEngine();
	e.build(notes);
	return e;
};

/** The paths a search finds: the box's text, and its chips (each a list of choices). */
const find = (e: JetEngine, text: string, chips: ChoiceIn[][], sets: ReadonlyArray<readonly string[]> = []): string[] =>
	e.query(withEither(parseQuery(text), chips), { now: 0, sets }).hits.map((h) => h.path);

const corpus = (): NoteInput[] => [
	note("Kitchen invoice.md", "The kitchen invoice from the carpenter."),
	note("Bathroom receipt.md", "A receipt for the bathroom tiles."),
	note("Kitchen receipt.md", "The kitchen receipt, and the invoice too."),
	note("Garden.md", "Seeds and soil for the garden."),
	note("Kitchen plan.md", "Where the kitchen cabinets go."),
];

describe("withEither", () => {
	it("puts the choices' words first, so the word being typed stays the last", () => {
		const q = withEither(parseQuery("kitch"), [[{ text: "invoice" }, { text: "receipt" }]]);
		expect(q.words).toEqual(["invoice", "receipt", "kitch"]);
		expect(q.lastIsPrefix).toBe(true);
		expect(q.either).toEqual({ lead: 2, chips: [[{ words: [0] }, { words: [1] }]] });
	});

	it("reads no choice as the start of a longer word, even with nothing typed", () => {
		const q = withEither(parseQuery(""), [[{ text: "invoice" }, { text: "receipt" }]]);
		expect(q.lastIsPrefix).toBe(false);
	});

	it("keeps a phrase's words together as one choice, and a word typed too as a word to find", () => {
		const q = withEither(parseQuery("tiles "), [[{ text: '"floor tiles"' }, { text: "countertop" }]]);
		expect(q.words).toEqual(["floor", "countertop", "tiles"]);
		expect(q.either?.chips[0]).toEqual([{ words: [0, 2], phrases: ["floor tiles"] }, { words: [1] }]);
		expect(q.phrases).toEqual([]);
	});

	it("counts each chip once among the words to find", () => {
		const q = withEither(parseQuery("kitchen "), [
			[{ text: "invoice" }, { text: "receipt" }],
			[{ text: "tiles" }, { set: 0 }],
		]);
		expect(slotCount(q)).toBe(3);
		expect(slotCount(parseQuery("kitchen tiles"))).toBe(2);
	});

	it("leaves the query as it was without chips", () => {
		const q = parseQuery("kitchen tiles");
		expect(withEither(q, [])).toBe(q);
	});
});

describe("either-or chips in the engine", () => {
	it("finds the notes with any of the choices, and the other words still all", () => {
		const e = engine(corpus());
		const found = find(e, "kitchen ", [[{ text: "invoice" }, { text: "receipt" }]]);
		expect(new Set(found)).toEqual(new Set(["Kitchen invoice.md", "Kitchen receipt.md"]));
	});

	it("ranks a note with more of the choices above one with fewer", () => {
		const e = engine(corpus());
		const hits = e.query(withEither(parseQuery(""), [[{ text: "invoice" }, { text: "receipt" }]]), { now: 0 }).hits;
		expect(hits[0]?.path).toBe("Kitchen receipt.md");
		expect(new Set(hits.map((h) => h.path))).toEqual(
			new Set(["Kitchen invoice.md", "Bathroom receipt.md", "Kitchen receipt.md"]),
		);
		// One slot for the chip, whichever choices a note has.
		expect(hits.every((h) => h.matched === 1)).toBe(true);
	});

	it("applies word forms and typos inside each choice", () => {
		const e = engine(corpus());
		expect(find(e, "", [[{ text: "invoices" }, { text: "gardn" }]]).sort()).toEqual(
			["Garden.md", "Kitchen invoice.md", "Kitchen receipt.md"].sort(),
		);
	});

	it("needs every word of a phrase choice", () => {
		const e = engine([
			note("a.md", "floor tiles in the hall"),
			note("b.md", "tiles only"),
			note("c.md", "a countertop"),
		]);
		expect(find(e, "", [[{ text: '"floor tiles"' }, { text: "countertop" }]]).sort()).toEqual(["a.md", "c.md"]);
	});

	it("takes a filter's notes as a choice, the notes with the word first, then the rest by last edit", () => {
		const e = engine([
			note("Budget.md", "The yearly budget.", 10),
			note("Boiler.md", "Boiler service and its budget line.", 20),
			note("Rent.md", "Rent is due.", 30),
			note("Lamp.md", "A new lamp.", 40),
			note("Away.md", "Nothing here.", 50),
		]);
		const tagged = ["Boiler.md", "Rent.md", "Lamp.md"];
		const found = find(e, "", [[{ set: 0 }, { text: "budget" }]], [tagged]);
		// The word, with the tag as well first; then the word alone; then the tag alone, newest first.
		expect(found).toEqual(["Boiler.md", "Budget.md", "Lamp.md", "Rent.md"]);
	});

	it("keeps the other words required beside a mixed chip", () => {
		const e = engine([
			note("a.md", "kitchen budget"),
			note("b.md", "kitchen lamp"),
			note("c.md", "budget only"),
			note("d.md", "lamp"),
		]);
		expect(find(e, "kitchen ", [[{ set: 0 }, { text: "budget" }]], [["b.md", "d.md"]])).toEqual(["a.md", "b.md"]);
	});

	it("ranks by score alone when no note holds every word and chip", () => {
		const e = engine([
			note("a.md", "a lamp"),
			note("b.md", "the budget"),
			note("c.md", "kitchen kitchen kitchen, the kitchen"),
		]);
		const hits = e.query(withEither(parseQuery("kitchen "), [[{ text: "lamp" }, { text: "budget" }]]), {
			now: 0,
		}).hits;
		expect(hits.map((h) => h.path).sort()).toEqual(["a.md", "b.md", "c.md"]);
		expect(hits.every((h) => h.choices === 0)).toBe(true);
		expect(hits.map((h) => h.score)).toEqual(hits.map((h) => h.score).sort((x, y) => y - x));
	});

	it("joins several chips by and", () => {
		const e = engine(corpus());
		const found = find(e, "", [
			[{ text: "invoice" }, { text: "receipt" }],
			[{ text: "kitchen" }, { text: "bathroom" }],
		]);
		expect(new Set(found)).toEqual(new Set(["Kitchen invoice.md", "Kitchen receipt.md", "Bathroom receipt.md"]));
	});

	it("leaves out a note with an excluded word, chips or not", () => {
		const e = engine(corpus());
		expect(find(e, "-kitchen", [[{ text: "invoice" }, { text: "receipt" }]])).toEqual(["Bathroom receipt.md"]);
	});

	it("says which choices each note has", () => {
		const e = engine(corpus());
		const hits = e.query(withEither(parseQuery(""), [[{ text: "invoice" }, { text: "receipt" }]]), { now: 0 }).hits;
		const by = new Map(hits.map((h) => [h.path, h.picked]));
		expect(by.get("Kitchen receipt.md")).toBe(0b11);
		expect(by.get("Kitchen invoice.md")).toBe(0b01);
		expect(by.get("Bathroom receipt.md")).toBe(0b10);
	});

	it("gives a search without chips no choices", () => {
		const e = engine(corpus());
		const hits = e.query(parseQuery("kitchen"), { now: 0 }).hits;
		expect(hits.every((h) => h.picked === undefined && h.choices === undefined)).toBe(true);
	});

	it("finds notes still in the delta by a filter choice", () => {
		const e = engine(corpus());
		e.upsert(note("New lamp.md", "A lamp."));
		expect(find(e, "", [[{ set: 0 }, { text: "invoice" }]], [["New lamp.md"]])).toContain("New lamp.md");
	});
});

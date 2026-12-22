import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery } from "../src/engine/query";
import { type Context, type NoteContext, noteView, searchView, tagNames, viewLines } from "../src/explain/view";

const NOW = 1_800_000_000_000;
const note = (path: string, text: string): NoteInput => ({ path, mtime: NOW, ...fieldsFromMarkdown(path, text) });
const engine = (notes: NoteInput[]): JetEngine => {
	const e = new JetEngine();
	e.build(notes);
	return e;
};
const KITCHEN = [
	note("Kitchen Renovation.md", "# Kitchen Renovation\nA kitchen we can cook in. The kitchen sink by the window."),
	note("Floor tiles.md", "The kitchen floor keeps its terracotta tiles."),
	note("Garden.md", "Seeds and soil."),
];
const ctx = (text: string): Context => ({
	text,
	mode: "words",
	scoped: false,
	scopeNames: [],
	filters: 0,
	filterItems: [],
	titleOnly: false,
	sort: "Best match",
	byRelevance: true,
	limit: 50,
	building: null,
});
const nc = (name: string): NoteContext => ({
	name,
	excluded: false,
	inScope: null,
	passesFilters: null,
	phrase: null,
	shown: null,
});

describe("explaining a word searched with another first letter", () => {
	it("gives the facts: what the word was searched as, and where each note has it", () => {
		const e = engine(KITCHEN);
		const r = e.explain(parseQuery("bitchen "), "Kitchen Renovation.md", { limit: 50, now: NOW });
		const w = r.words[0];
		expect(w?.fixed).toEqual(["kitchen"]);
		expect(w?.notes.first).toBe(2);
		expect(w?.inNote).toEqual({ kinds: ["first"], name: true, fields: false, body: 3 });
		expect(r.note?.rank).toBe(1);
		// A word found as typed has none.
		const plain = e.explain(parseQuery("kitchen "), null, { limit: 50, now: NOW });
		expect(plain.words[0]?.fixed).toBeUndefined();
		expect(plain.words[0]?.notes.first).toBe(0);
	});

	it("says it in the word table: the word, what it searched for, and a typo of its first letter", () => {
		const e = engine(KITCHEN);
		const r = e.explain(parseQuery("bitchen "), "Kitchen Renovation.md", { limit: 50, now: NOW });
		const v = noteView(ctx("bitchen "), r, nc("Kitchen Renovation"));
		const table = v.tables.find((t) => t.title === "Where each word is in this note");
		expect(table?.rows[0]?.[0]?.text).toBe("bitchen → kitchen");
		expect(table?.rows[0]?.[1]).toEqual({
			text: "name, body x3",
			pill: "ok",
			note: "a typo of its first letter",
		});
		expect(v.head).toBe("Ranked 1 of 2.");
		// The report tags the vault's words, the correction too.
		expect(viewLines(noteView(ctx("bitchen "), r, nc("Kitchen Renovation"), tagNames())).join("\n")).toContain(
			"word#1 → word#2",
		);
	});

	it("says it on the search's tab", () => {
		const e = engine(KITCHEN);
		const v = searchView(ctx("bitchen "), e.explain(parseQuery("bitchen "), null, { limit: 50, now: NOW }));
		expect(v.head).toBe('2 notes hold "kitchen".');
		expect(v.notes).toContain("bitchen found nothing as typed, so its first letter was tried: kitchen.");
		const read = v.tables[0];
		expect(read?.rows[0]?.[0]?.text).toBe("bitchen → kitchen");
		expect(read?.rows[0]?.[4]?.text).toBe("2 notes, by its first letter");
	});

	it("names up to three corrections, most notes first, then the rest as a count", () => {
		const e = engine([
			note("a.md", "kitten"),
			note("b.md", "kitten"),
			note("c.md", "mitten"),
			note("d.md", "mitten"),
			note("e.md", "mitten"),
			note("f.md", "witten"),
			note("g.md", "sitten"),
			note("h.md", "fitten"),
		]);
		const r = e.explain(parseQuery("bitten "), "a.md", { limit: 50, now: NOW });
		expect(r.words[0]?.fixed?.slice(0, 2)).toEqual(["mitten", "kitten"]);
		const v = noteView(ctx("bitten "), r, nc("a"));
		expect(v.tables[0]?.rows[0]?.[0]?.text).toBe("bitten → mitten, kitten, fitten and 2 more");
		const s = searchView(ctx("bitten "), e.explain(parseQuery("bitten "), null, { limit: 50, now: NOW }));
		expect(s.notes).toContain(
			"bitten found nothing as typed, so its first letter was tried: mitten, kitten, fitten and 2 more.",
		);
	});
});

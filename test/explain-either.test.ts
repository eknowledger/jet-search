import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery, withEither } from "../src/engine/query";
import { type Context, realNames, searchView, tagNames, viewLines } from "../src/explain/view";

const NOW = 1_800_000_000_000;
const note = (path: string, text: string): NoteInput => ({ path, mtime: NOW, ...fieldsFromMarkdown(path, text) });
const engine = (): JetEngine => {
	const e = new JetEngine();
	e.build([
		note("a.md", "the kitchen invoice"),
		note("b.md", "the kitchen receipt and the invoice"),
		note("c.md", "the bathroom receipt"),
		note("d.md", "a lamp"),
	]);
	return e;
};
const ctx = (over: Partial<Context> = {}): Context => ({
	text: "",
	mode: "words",
	scoped: false,
	scopeNames: [],
	filters: 1,
	filterItems: [{ text: "invoice or receipt", hidden: "word or word" }],
	titleOnly: false,
	sort: "Best match",
	byRelevance: true,
	limit: 50,
	building: null,
	...over,
});

describe("explaining a search with either-or chips", () => {
	it("counts the notes each choice finds, a filter's within the search", () => {
		const q = withEither(parseQuery(""), [[{ text: "invoice" }, { text: "receipt" }, { set: 0 }]]);
		const x = engine().explain(q, null, { limit: 50, now: NOW, sets: [["d.md", "gone.md"]] });
		expect(x.either).toEqual([[2, 2, 1]]);
		expect(x.list.total).toBe(4);
		expect(x.list.withAll).toBe(4);
	});

	it("counts a choice of words and notes by the notes of it that have its words", () => {
		const q = withEither(parseQuery(""), [[{ text: "receipt", set: 0 }, { text: "lamp" }]]);
		const x = engine().explain(q, null, { limit: 50, now: NOW, sets: [["b.md", "d.md"]] });
		expect(x.either).toEqual([[1, 1]]);
		expect(x.list.total).toBe(2);
	});

	it("lists each choice with its count, the words through the namer", () => {
		const q = withEither(parseQuery(""), [[{ text: "invoice" }, { text: "receipt" }]]);
		const x = engine().explain(q, null, { limit: 50, now: NOW });
		const chips = [[{ word: "invoice" }, { word: "receipt" }]];
		const v = searchView(ctx({ either: chips }), x, realNames);
		expect(v.notes).toContain("Either word: invoice (2 notes) · receipt (2 notes)");
		expect(v.head).toBe("3 notes hold one of the choices.");
		const lines = viewLines(searchView(ctx({ either: chips }), x, tagNames())).join("\n");
		expect(lines).not.toContain("invoice");
		const mixed = [[{ filter: { text: "tag #home", hidden: "tag" } }, { word: "receipt" }]];
		expect(searchView(ctx({ either: mixed }), x, realNames).notes).toContain(
			"Either: tag #home (2 notes) · receipt (2 notes)",
		);
	});
});

import { describe, expect, it } from "vitest";
import { pieceAt } from "../src/filters/complete";
import { mayTip, type Said, type Tip, tipAt } from "../src/help/tip";

const known = (k: string): boolean => ["status", "area"].includes(k.toLowerCase());
/** The tip with the caret at `|`. */
const at = (marked: string, scopeOp: [number, number] | null = null): Tip | null => {
	const caret = marked.indexOf("|");
	const text = marked.replace("|", "");
	return tipAt(text, caret, { known, scopeOp });
};
const said = (s: Said | undefined): string =>
	(s ?? []).map((x) => (typeof x === "string" ? x : "b" in x ? `*${x.b}*` : `[${x.kbd}]`)).join("");
const shown = (t: Tip | null): string =>
	t ? `${t.piece.map((p) => (typeof p === "string" ? p : `<${p.op}>`)).join("")} · ${said(t.said)}` : "";

describe("the tip for the syntax at the caret", () => {
	it("says what a left-out word does", () => {
		expect(shown(at("kitchen -dr|aft"))).toBe("<->draft · leaves out notes with the word *draft*");
		expect(at("kitchen -dr|aft")).toMatchObject({ from: 8, to: 14 });
		expect(at("kitchen -|")).toBeNull();
	});

	it("a phrase, from either quote, the caret anywhere inside it", () => {
		expect(shown(at('a "floor ti|les" b'))).toBe('<">floor tiles<"> · these words together, in this order');
		expect(shown(at('a "fl|oor'))).toBe('<">floor · these words together, in this order');
		expect(at('a "floor tiles" b|')).toBeNull();
	});

	it("or between words: either word, and the key that makes the chip", () => {
		expect(shown(at("invoice o|r receipt"))).toBe("<or> · either word; [accept] makes an either-or chip");
	});

	it("a joining word between scopes: notes in all of them, or in any", () => {
		expect(shown(at("Cobalt an|d Atlas", [7, 10]))).toBe("<and> · notes in both scopes");
		expect(shown(at("Cobalt o|r Atlas", [7, 9]))).toBe("<or> · notes in either scope");
		// `and` between words means nothing of its own.
		expect(at("salt an|d pepper")).toBeNull();
	});

	it("filters: by their key, a property only when your notes have it", () => {
		expect(shown(at("#rec|ipe"))).toBe("<#>recipe · notes with the tag *#recipe*, and the tags under it");
		expect(shown(at("#|"))).toBe("<#> · a tag, and the tags under it");
		expect(shown(at("status:dr|aft"))).toBe("<status:>draft · notes whose *status* is *draft*");
		expect(shown(at("area:|"))).toBe("<area:> · a property of your notes");
		expect(shown(at("path:Proj|ects"))).toBe("<path:>Projects · notes in the folder *Projects*");
		expect(shown(at('path:"Daily No|tes"'))).toBe('<path:>"Daily Notes" · notes in the folder *Daily Notes*');
		expect(shown(at("links:[[Bud|get]]"))).toBe("<links:>[[Budget]] · notes that link to *Budget*");
		expect(shown(at("has:li|nks"))).toBe("<has:>links · notes with at least one link");
		expect(shown(at("kind:p|df"))).toBe("<kind:>pdf · files of the kind *pdf*");
		expect(shown(at("ext:do|cx"))).toBe("<ext:>docx · files with the extension *docx*");
		expect(shown(at("@cob|alt"))).toBe("<@>cobalt · only the notes of a scope");
		expect(shown(at("in:cob|alt"))).toBe("<in:>cobalt · only the notes of a scope");
		// A key your notes do not have is text (10:30, a link).
		expect(at("10:3|0")).toBeNull();
		expect(at("https://exam|ple.com")).toBeNull();
	});

	it("dates: a time back, and a day before or after", () => {
		expect(shown(at("edited:3|d"))).toBe("<edited:>3d · notes edited in the *past 3 days*");
		expect(shown(at("created:1|d"))).toBe("<created:>1d · notes made *today*");
		expect(shown(at("edited:|"))).toBe("<edited:> · notes edited lately: d day, w week, m month, y year");
		expect(shown(at("date>2026-03|-14"))).toBe("<date>>2026-03-14 · notes dated after *2026-03-14*");
		expect(shown(at("date<|"))).toBe("<date<> · notes dated before a day: date<2026-01-01");
	});

	it("no tip on a plain word, or with nothing typed", () => {
		expect(at("kitch|en")).toBeNull();
		expect(at("|")).toBeNull();
		expect(at("kitchen |")).toBeNull();
	});

	it("a plain word can have no tip: it is told apart before anything is looked up", () => {
		const cases = [
			"kitch|en",
			"kitchen |",
			"|",
			"kitchen -dr|aft",
			"-|",
			'a "floor ti|les" b',
			'a "floor tiles" b|',
			"invoice o|r receipt",
			"Cobalt an|d Atlas",
			"#rec|ipe",
			"@cob|alt",
			"status:dr|aft",
			"10:3|0",
			"date>2026|",
			"dated|",
			"or|der",
		];
		for (const marked of cases) {
			const caret = marked.indexOf("|");
			const text = marked.replace("|", "");
			const { piece } = pieceAt(text, caret);
			// Whenever it says no tip can be, the full lookup finds none either.
			if (!mayTip(piece, text)) expect(tipAt(text, caret, { known, scopeOp: [7, 10] }), marked).toBeNull();
		}
		expect(mayTip("kitchen", "kitchen")).toBe(false);
		expect(mayTip("order", "order")).toBe(false);
		expect(mayTip("-draft", "kitchen -draft")).toBe(true);
		expect(mayTip("tiles", 'a "floor tiles')).toBe(true);
	});

	it("the piece the window already read gives the same tip", () => {
		const text = "kitchen status:dr";
		const p = pieceAt(text, 15);
		expect(tipAt(text, 15, { known }, p)).toEqual(tipAt(text, 15, { known }));
	});
});

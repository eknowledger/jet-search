import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery } from "../src/engine/query";
import type { StemLanguage } from "../src/engine/stem";

const note = (path: string, text: string): NoteInput => ({ path, mtime: 0, ...fieldsFromMarkdown(path, text) });
const paths = (e: JetEngine, q: string): string[] => e.query(parseQuery(q), { now: 0 }).hits.map((h) => h.path);

/**
 * A form in a note, and a typed form of the same word that is neither a prefix of it nor a near spelling
 * (so only its word forms find the note).
 */
const CASES: readonly (readonly [StemLanguage, string, string])[] = [
	["ru", "книгами", "книгой"],
	["nb", "jentene", "jenta"],
	["da", "pigerne", "pigen"],
	["el", "λόγους", "λόγοι"],
	["tr", "kitabı", "kitap"],
	["pl", "kobietami", "kobietę"],
	["cs", "knihou", "knihy"],
	["he", "עבודות", "עבודה"],
	["hi", "लड़कों", "लड़का"],
	["mr", "शाळेत", "शाळा"],
];

describe("word forms of the added languages in a search", () => {
	for (const [lang, inNote, typed] of CASES)
		it(`${lang}: ${typed} finds a note with ${inNote} once the language is on`, () => {
			const e = new JetEngine();
			e.build([note("Form.md", `x ${inNote} y`), note("Other.md", "nothing here")]);
			e.configure({ stemming: [] });
			expect(paths(e, `${typed} `)).toEqual([]);
			e.configure({ stemming: [lang] });
			expect(paths(e, `${typed} `)).toEqual(["Form.md"]);
		});
});

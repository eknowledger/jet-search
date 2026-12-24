/**
 * Rules for scopes in the search's text, checked over random searches from the reader's grammar (a fixed seed gives
 * the same ones every run), each typed letter by letter as the box reads it:
 *
 * - A scope chip shown while typing is the chip the search ends with, from the same place, and a Suggest scope's
 *   name offered once its words are typed is never taken back into a chip by the letters after it.
 *
 * A failure prints the searches that broke.
 */
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { finishPiece, reading, setReader } from "../src/modal/box-read";
import type { Read, Token } from "../src/query/types";
import { CTX, tokenText } from "./query-fixture";
import { rng, search } from "./query-grammar";

const fresh = (): EditorState =>
	EditorState.create({ extensions: [reading] }).update({ effects: setReader.of(CTX) }).state;
const readOf = (s: EditorState): Read => {
	const r = s.field(reading).read;
	if (!r) throw new Error("no reading");
	return r;
};
const typeLetter = (s: EditorState, ch: string): EditorState => {
	const at = s.selection.main.head;
	return s.update({ changes: { from: at, insert: ch }, selection: { anchor: at + 1 }, userEvent: "input.type" })
		.state;
};

type Piece = Extract<Token, { t: "piece" }>;
const scopePieces = (r: Read): Piece[] =>
	r.tokens.filter((t): t is Piece => t.t === "piece" && t.finished && t.read.t === "scope");
const ids = (p: Piece): string => (p.read.t === "scope" ? p.read.scopes.map((s) => s.id).join("|") : "");

const COUNT = 1500;
/** Searches heavy in scopes: about a third of their parts a scope's name or `in:`. */
const searches = (() => {
	const next = rng(0x5c09e);
	return Array.from({ length: COUNT }, () => search(next, 0.3)).filter((s) => s.trim());
})();

describe("scopes in the text, over random searches typed letter by letter", () => {
	it("a scope chip shown while typing ends as the same scope, from the same place", () => {
		const bad = new Set<string>();
		let seen = 0;
		for (const s of searches) {
			let st = fresh();
			const shown: Array<{ at: string; p: Piece }> = [];
			for (let i = 0; i < s.length; i++) {
				st = typeLetter(st, s[i] as string);
				for (const p of scopePieces(readOf(st))) shown.push({ at: s.slice(0, i + 1), p });
			}
			const end = scopePieces(readOf(st.update({ effects: finishPiece.of(null) }).state));
			seen += end.length;
			for (const { at, p } of shown) {
				const q = end.find((e) => e.from === p.from);
				if (!q || ids(q) !== ids(p) || q.to !== p.to)
					bad.add(
						`${s}\n    typed "${at}" showed ${tokenText(p)}, ends ${q ? tokenText(q) : "with none there"}`,
					);
			}
		}
		expect(seen).toBeGreaterThan(200);
		expect([...bad]).toEqual([]);
	});

	it("a Suggest scope's name offered once typed is never taken into a chip by what follows", () => {
		const bad = new Set<string>();
		let seen = 0;
		for (const s of searches) {
			let st = fresh();
			const offered: Array<{ at: string; from: number }> = [];
			for (let i = 0; i < s.length; i++) {
				st = typeLetter(st, s[i] as string);
				const r = readOf(st);
				// Offered with a space after it: its words are typed.
				for (const o of r.suggest) if (o.to < i + 1) offered.push({ at: s.slice(0, i + 1), from: o.from });
			}
			const end = readOf(st.update({ effects: finishPiece.of(null) }).state);
			seen += end.suggest.length;
			for (const { at, from } of offered) {
				const p = scopePieces(end).find((x) => x.from <= from && from < x.to);
				if (p) bad.add(`${s}\n    typed "${at}" offered a name at ${from}, ends ${tokenText(p)}`);
			}
		}
		expect(seen).toBeGreaterThan(100);
		expect([...bad]).toEqual([]);
	});
});

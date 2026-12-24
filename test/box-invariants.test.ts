/**
 * Rules the reader keeps for every search, checked over random searches from its grammar (a fixed seed gives the
 * same ones every run), in a vault whose notes have a `date` property:
 *
 * - A chip that shows while you type is the chip the search ends with: a later word may lengthen a date, never
 *   turn a piece into another kind or into a miss.
 * - Spaces are nothing: after a key's colon, between words, or any number of them, the search is the same.
 * - A `)` that closes no `(` is a miss, wherever it is.
 * - Deleting back to any point reads as that text typed; ⌘Z takes back every edit, and ⇧⌘Z puts them back.
 *
 * A failure prints the searches that broke.
 */
import "./obsidian-mock";
import { redo, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { finishPiece, reading, setReader } from "../src/modal/box-read";
import { SearchBox } from "../src/modal/search-box";
import { hostPlan } from "../src/query/host-query";
import { readerContext } from "../src/query/read";
import { sentence } from "../src/query/readout";
import type { Read, Reading, Miss, Token } from "../src/query/types";
import { known, read, SCOPES, tokenText } from "./query-fixture";
import { rng, search } from "./query-grammar";

/** The fixture's keys, and `date`, a property many vaults have. */
const DATED = readerContext({
	known: (k) => known(k) || k.toLowerCase() === "date",
	scopes: SCOPES,
	scopeJoin: "any",
});

const fresh = (): EditorState =>
	EditorState.create({ extensions: [reading] }).update({ effects: setReader.of(DATED) }).state;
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
const finishedPieces = (r: Read): Piece[] => r.tokens.filter((t): t is Piece => t.t === "piece" && t.finished);

/** What a piece is, without where: a filter's kind and key, a scope, a miss. */
const kindOf = (r: Reading | Miss): string =>
	r.t === "filter"
		? r.filter.kind === "prop"
			? `prop:${r.filter.key.toLowerCase()}`
			: r.filter.kind
		: r.t === "scope"
			? `scope:${r.scopes.map((s) => s.id).join("|")}`
			: `miss:${r.of}`;

/** A search as it runs, without where its parts are in the text. */
const ran = (r: Read): string =>
	JSON.stringify({ plan: hostPlan(r), say: sentence(r)?.replace(/“[^”]*”/gu, "“…”") }, (k, v: unknown) =>
		k === "from" || k === "to" || k === "spans" || k === "text" ? undefined : v,
	);

/** A key's colon with spaces after it: `status: draft`, `edited:   past 3 weeks`. */
const KEYS = /(^|[\s(])(edited|created|date|status|Status|tag|in|has|title|kind|ext|path|type|project):(?=[^\s)])/gu;
const spacedColons = (s: string, spaces: string): string => s.replace(KEYS, `$1$2:${spaces}`);

const COUNT = 1500;
const searches = (() => {
	const next = rng(0x5eed);
	return Array.from({ length: COUNT }, () => search(next)).filter((s) => s.trim());
})();

describe("the reader's rules, over random searches", () => {
	it("a chip shown while typing is the chip the search ends with", () => {
		const bad = new Set<string>();
		for (const s of searches) {
			let st = fresh();
			const seen: Array<{ at: string; p: Piece }> = [];
			for (let i = 0; i < s.length; i++) {
				st = typeLetter(st, s[i] as string);
				for (const p of finishedPieces(readOf(st))) seen.push({ at: s.slice(0, i + 1), p });
			}
			const end = finishedPieces(readOf(st.update({ effects: finishPiece.of(null) }).state));
			for (const { at, p } of seen) {
				const q = end.find((e) => e.from === p.from);
				const same =
					q && kindOf(q.read) === kindOf(p.read) && (q.to === p.to || (q.to > p.to && q.read.t === "filter"));
				if (!same)
					bad.add(
						`${s}\n    typed "${at}" showed ${tokenText(p)}, ends ${q ? tokenText(q) : "with no piece there"}`,
					);
			}
		}
		expect([...bad]).toEqual([]);
	});

	it("spaces after a key's colon change nothing", () => {
		const bad: string[] = [];
		for (const s of searches) {
			const want = ran(read(s, DATED));
			for (const sp of [" ", "   "]) {
				const t = spacedColons(s, sp);
				const got = ran(read(t, DATED));
				if (t !== s && got !== want) bad.push(`${s}\n    ${t}\n    ${want}\n    ${got}`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("more spaces between words change nothing", () => {
		const bad: string[] = [];
		for (const s of searches) {
			// Only spaces outside quotes and square brackets: a phrase and a bracketed value keep their own.
			const t = s.replace(/("[^"]*"?|\[\[[^\]]*\]\]|\[[^\]]*\])|( )/gu, (m, q: string | undefined) =>
				q ? m : "   ",
			);
			if (ran(read(t, DATED)) !== ran(read(s, DATED))) bad.push(`${s}\n    ${t}`);
		}
		expect(bad).toEqual([]);
	});

	it("a ')' that closes no '(' is a miss, at the start, the end, or between", () => {
		const bad: string[] = [];
		for (const s of searches) {
			for (const t of [`) ${s}`, `${s} )`]) {
				const r = read(t, DATED);
				const opens = r.tokens.filter((x) => x.t === "open").length;
				const closes = r.tokens.filter((x) => x.t === "close").length;
				if (closes > opens && !r.stray) bad.push(t);
				if (r.stray && hostPlan(r).t !== "miss") bad.push(`runs: ${t}`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("deleting back to any point reads as that text typed to there", () => {
		const bad: string[] = [];
		for (const s of searches.slice(0, 300)) {
			let st = fresh();
			for (const ch of s) st = typeLetter(st, ch);
			while (st.doc.length) {
				const at = st.selection.main.head;
				st = st.update({
					changes: { from: at - 1, to: at },
					selection: { anchor: at - 1 },
					userEvent: "delete.backward",
				}).state;
				const left = st.update({ effects: finishPiece.of(null) }).state;
				if (ran(readOf(left)) !== ran(read(left.doc.toString(), DATED))) bad.push(`${s}  ⟶  ${left.doc}`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("⌘Z takes back the ⌫ run, then the typing, however long; ⇧⌘Z puts both back", () => {
		const bad: string[] = [];
		for (const s of searches.slice(0, 300)) {
			const box = new SearchBox(document.body.createDiv(), {
				placeholder: "",
				attrs: {},
				on: { edited: () => {}, moved: () => {}, clicked: () => {}, keydown: () => {}, scrolled: () => {} },
			});
			box.setReader(DATED);
			for (const ch of s) box.view.dispatch(box.view.state.replaceSelection(ch), { userEvent: "input.type" });
			const cut = Math.min(3, s.length);
			for (let k = 0; k < cut; k++) {
				const at = box.view.state.selection.main.head;
				box.view.dispatch({ changes: { from: at - 1, to: at }, userEvent: "delete.backward" });
			}
			const left = box.view.state.doc.toString();
			const said = (): string => ran(box.read as Read);
			const was = [ran(read(s, DATED)), ran(read("", DATED))];
			if (!undo(box.view) || box.view.state.doc.toString() !== s) bad.push(`undo ⌫: ${s}`);
			else if (!undo(box.view) || box.view.state.doc.toString() !== "") bad.push(`undo typing: ${s}`);
			else if (undo(box.view)) bad.push(`undo past the start: ${s}`);
			box.view.dispatch({ effects: finishPiece.of(null) });
			if (said() !== was[1]) bad.push(`reads after undo: ${s}`);
			redo(box.view);
			box.view.dispatch({ effects: finishPiece.of(null) });
			if (box.view.state.doc.toString() !== s || said() !== was[0]) bad.push(`redo typing: ${s}`);
			redo(box.view);
			if (box.view.state.doc.toString() !== left) bad.push(`redo ⌫: ${s}`);
			box.destroy();
		}
		expect(bad).toEqual([]);
	});
});

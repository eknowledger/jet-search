/**
 * Rules the reader keeps for every search, checked over random searches from its grammar (a fixed seed gives the
 * same ones every run), in a vault whose notes have a `date` property:
 *
 * - A chip that shows while you type is the chip the search ends with: a later word may lengthen a date, never
 *   turn a piece into another kind or into a miss.
 * - Spaces are nothing: after a key's colon, between words, or any number of them, the search is the same.
 * - A `)` that closes no `(` is a miss, wherever it is, and never stops the search. At the start or the end it
 *   changes nothing else; between words it ends what is before it, as any `)` does.
 * - A miss never stops the search: what it is made of is searched as words, as text that reads no filter is.
 * - ⌘Z takes back a run of ⌫, then the typing before it, however long the search; ⇧⌘Z puts both back.
 *
 * A failure prints the searches that broke.
 */
import "./obsidian-mock";
import { redo, undo } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { finishPiece, reading, setReader } from "../src/modal/box-read";
import { SearchBox } from "../src/modal/search-box";
import { parseQuery } from "../src/engine/query";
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

/** The search as the engine is asked it: its words and its filters, without where they are in the text. */
const planned = (r: Read): string =>
	JSON.stringify(hostPlan(r), (k, v: unknown) => (k === "from" || k === "to" ? undefined : v));

/** The text with each `)` that closes no `(` made a space. */
const withoutStrays = (r: Read): string => {
	let out = r.text;
	let depth = 0;
	for (const t of r.tokens)
		if (t.t === "open") depth++;
		else if (t.t === "close") {
			if (depth === 0) out = `${out.slice(0, t.from)} ${out.slice(t.to)}`;
			else depth--;
		}
	return out;
};

/** A key's colon with spaces after it: `status: draft`, `edited:   past 3 weeks`. */
const KEYS =
	/(^|[\s(])(edited|created|date|Date|status|Status|tag|in|has|title|kind|ext|path|type|project|links):(?=[^\s)])/gu;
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

	it("a ')' that closes no '(' is a miss, at the start, the end, or between, and never stops the search", () => {
		const bad: string[] = [];
		for (const s of searches) {
			const ws = s.split(" ");
			const mid = [...ws.slice(0, ws.length >> 1), ")", ...ws.slice(ws.length >> 1)].join(" ");
			// The search may hold a stray `)` of its own, between words.
			const whole = !read(s, DATED).stray;
			for (const [t, ends] of [
				[`) ${s}`, whole],
				[`${s} )`, whole],
				[mid, false],
			] as const) {
				const r = read(t, DATED);
				const opens = r.tokens.filter((x) => x.t === "open").length;
				const closes = r.tokens.filter((x) => x.t === "close").length;
				if (closes > opens && !r.stray) bad.push(t);
				if (!r.stray) continue;
				const without = read(withoutStrays(r), DATED);
				if (ends ? planned(r) !== planned(without) : hostPlan(r).t !== hostPlan(without).t)
					bad.push(`searches otherwise: ${t}`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("a miss never stops the search: the words it is made of are searched", () => {
		const bad: string[] = [];
		let seen = 0;
		for (const s of searches) {
			const r = read(s, DATED);
			const misses = finishedPieces(r).filter((p) => p.read.t === "miss");
			if (!misses.length) continue;
			seen++;
			const p = hostPlan(r);
			// Only what the engine cannot run stops a search (too many choices, a left-out word in one), and then
			// it stops the search without the miss too.
			const first = misses[0] as Piece;
			const without = hostPlan(read(`${s.slice(0, first.from)} ${s.slice(first.to)}`, DATED));
			if (p.t !== "query") {
				if (without.t === "query") bad.push(`stops: ${s}`);
				continue;
			}
			// A miss among the words at the top is searched with them, its key's value as a word, as with any text.
			if (r.tree?.t !== "and" && r.tree?.t !== "word") continue;
			const searched = new Set(parseQuery(p.query.text).words);
			for (const m of misses.filter((x) => x.depth === 0)) {
				// Spaces after its key's colon change nothing: `date:  past` is `date:past`. A scope's value is its
				// words, its quotes left out: never a phrase.
				const typed = s.slice(m.from, m.to).replace(/^([^\s:]+:)\s+/u, "$1");
				const words = m.read.t === "miss" && m.read.of === "scope" ? typed.replace(/"/gu, "") : typed;
				for (const w of parseQuery(`${words} `).words)
					if (!searched.has(w)) bad.push(`${s}\n    "${w}" of ${tokenText(m)} is not searched`);
			}
		}
		expect(seen).toBeGreaterThan(50);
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
			// The keys come a few milliseconds apart, as typed; the page labels ⌫ as typing too.
			let t = 1000;
			const at = () => Transaction.time.of((t += 5));
			for (const ch of s)
				box.view.dispatch(box.view.state.replaceSelection(ch), { userEvent: "input.type", annotations: at() });
			const cut = Math.min(3, s.length);
			for (let k = 0; k < cut; k++) {
				const head = box.view.state.selection.main.head;
				box.view.dispatch({
					changes: { from: head - 1, to: head },
					userEvent: "input.type",
					annotations: at(),
				});
			}
			const left = box.view.state.doc.toString();
			if (!undo(box.view) || box.view.state.doc.toString() !== s) bad.push(`undo ⌫: ${s}`);
			else if (!undo(box.view) || box.view.state.doc.toString() !== "") bad.push(`undo typing: ${s}`);
			else if (undo(box.view)) bad.push(`undo past the start: ${s}`);
			redo(box.view);
			if (box.view.state.doc.toString() !== s) bad.push(`redo typing: ${s}`);
			redo(box.view);
			if (box.view.state.doc.toString() !== left) bad.push(`redo ⌫: ${s}`);
			box.destroy();
		}
		expect(bad).toEqual([]);
	});
});

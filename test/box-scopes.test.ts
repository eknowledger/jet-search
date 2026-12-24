/**
 * Rules for scopes in the search's text, checked over random searches from the reader's grammar (a fixed seed gives
 * the same ones every run), each typed letter by letter as the box reads it:
 *
 * - A scope chip shown while typing is the chip the search ends with, from the same place, and a Suggest scope's
 *   name offered once its words are typed is never taken back into a chip by the letters after it.
 * - ⇥ on the names is Auto: the text it writes searches what Auto would read there.
 * - ⇥ is one undo step, both ways, wherever it comes while typing.
 * - Spacing and casing change nothing.
 * - Keep as a word leaves a word there and the rest as it was; ⌘Z gives the text back.
 * - Taking a scope out leaves no joiner dangling; widen leaves no scope, and comes back to the exact text.
 * - Where the search runs never depends on how many notes a scope holds.
 * - The window writes the box's text whole only when it opens.
 *
 * A failure prints the searches that broke.
 */
import { readFileSync } from "node:fs";
import { redo, undo } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import "./obsidian-mock";
import { fieldsFromMarkdown } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery } from "../src/engine/query";
import { finishPiece, reading, setReader } from "../src/modal/box-read";
import { SearchBox } from "../src/modal/search-box";
import { applyAll, apply, naming, removing } from "../src/query/edit";
import { hostPlan } from "../src/query/host-query";
import { readerContext, readSearch } from "../src/query/read";
import { filterPhrases, quotedPhrases } from "../src/rank";
import { sentence } from "../src/query/readout";
import { keptAsWord, widened } from "../src/query/scope-keys";
import type { Read, Token } from "../src/query/types";
import { CTX, known, read, SCOPES, tokenText } from "./query-fixture";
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

describe("a scope's name being typed", () => {
	it("is searched as the words it is made of at every state while typing, never as a phrase", () => {
		const bad: string[] = [];
		let seen = 0;
		for (const s of searches.slice(0, 800)) {
			let st = fresh();
			for (let i = 0; i < s.length; i++) {
				st = typeLetter(st, s[i] as string);
				const r = readOf(st);
				const p = hostPlan(r);
				if (p.t !== "query") continue;
				const searched = [p.query.text, ...p.query.chips.flatMap((c) => c.flatMap((x) => x.words))].join(" ");
				for (const t of r.tokens) {
					if (
						t.t !== "piece" ||
						t.finished ||
						(t.read.t !== "scope" && !(t.read.t === "miss" && t.read.of === "scope"))
					)
						continue;
					seen++;
					const typed = r.text.slice(t.from, t.to).trim();
					// Its quotes, typed by hand, make no phrase: a name being typed is words.
					const plain = typed.replace(/"/gu, "");
					// What reads as no word (`@`, `in:n`) asks nothing of a note, as the same word typed would not.
					if (!parseQuery(`${plain} `).words.length) continue;
					if (!searched.includes(plain))
						bad.push(`${s.slice(0, i + 1)}\n    "${plain}" is not searched (${searched})`);
					if (typed.includes('"') && p.query.text.includes(typed))
						bad.push(`${s.slice(0, i + 1)}\n    "${typed}" is searched with its quote, as a phrase`);
				}
			}
		}
		expect(seen).toBeGreaterThan(200);
		expect(bad.slice(0, 20)).toEqual([]);
	});

	it("never empties the results: typed alone, key by key, it finds the notes its letters find where no scope has its name", async () => {
		// A note for each scope that says its kind and its name, apart (as a scope's notes do), searched by the
		// engine the host runs.
		const notes = SCOPES.map((x, i) => ({ path: `Note ${i}.md`, text: `${x.kind} notes, kept in ${x.name}.` }));
		const e = new JetEngine();
		e.build(notes.map((n) => ({ path: n.path, mtime: 0, ...fieldsFromMarkdown(n.path, n.text) })));
		// As the host lists them: the engine's notes, then only those whose text holds each quoted phrase.
		const hits = async (text: string): Promise<string[]> => {
			const found = e.query(parseQuery(text), { now: 0 }).hits;
			const kept = await filterPhrases(found, quotedPhrases(text), (p) =>
				Promise.resolve(notes.find((n) => n.path === p)?.text ?? null),
			);
			return kept.map((h) => h.path).sort();
		};
		const plain = (name: string): boolean => !/[\s()"]/u.test(name);
		// The same letters, quotes left out, read by a box that knows no scope: words, as any words are read.
		const NONE = readerContext({ known, scopes: [], scopeJoin: "any" });
		const asTyped = async (text: string): Promise<string[]> => {
			const p = hostPlan(readSearch(text.replace(/"/gu, ""), NONE));
			return p.t === "query" && !p.query.chips.length ? hits(p.query.text) : [];
		};
		const forms = SCOPES.flatMap((x) => [
			`in:"${x.name}`,
			// A name several scopes share, told apart by its kind, typed by hand in quotes.
			...(x.kind ? [`in:"${x.name} ${x.kind}`] : []),
			// Its words the wrong way round, the quote closed: no scope has that name, its words are searched.
			...(x.kind ? [`in:"${x.kind} ${x.name}"`] : []),
			...(plain(x.name) ? [`in:${x.name}`, `@${x.name}`] : []),
			...(x.mode === "auto" ? [x.name.toLowerCase()] : []),
		]);
		const bad: string[] = [];
		let ran = 0;
		for (const form of forms) {
			let st = fresh();
			for (const ch of form) {
				st = typeLetter(st, ch);
				const r = readOf(st);
				const p = hostPlan(r);
				// A scope already read is its notes, not its words; nothing to search is no list to empty.
				if (p.t !== "query" || p.query.scopes.length || !parseQuery(`${r.text} `).words.length) continue;
				const asWords = await asTyped(r.text);
				if (!asWords.length) continue;
				ran++;
				const got = await hits(p.query.text);
				// Inside quotes a name's `and` is its own word, where the box that knows no scope reads a joiner:
				// the name's words find fewer notes, never none.
				const joinerInName = /"[^"]*\b(and|or)\b/iu.test(r.text);
				if (joinerInName ? !got.length : JSON.stringify(got) !== JSON.stringify(asWords))
					bad.push(`${r.text}: ${got.length} notes, as words ${asWords.length} (searched "${p.query.text}")`);
			}
		}
		expect(ran).toBeGreaterThan(60);
		expect(bad).toEqual([]);
	});
});

/** A search as it runs, where its parts are in the text and the scopes' modes left out. */
const ran = (r: Read): string =>
	JSON.stringify({ plan: hostPlan(r), say: sentence(r)?.replace(/“[^”]*”/gu, "“…”") }, (k, v: unknown) =>
		k === "from" || k === "to" || k === "spans" || k === "text" || k === "mode" ? undefined : v,
	);
const planned = (r: Read): string =>
	JSON.stringify(hostPlan(r), (k, v: unknown) => (k === "from" || k === "to" || k === "mode" ? undefined : v));

/** The search's texts at each word typed: every prefix that ends with a space. */
const atWords = (s: string): string[] => {
	const out: string[] = [];
	for (let i = 0; i < s.length; i++) if (s[i] === " ") out.push(s.slice(0, i + 1));
	return [...out, s];
};

describe("scopes in the text: what Jet writes", () => {
	it("⇥ on the names searches what Auto would read there", () => {
		const bad: string[] = [];
		let seen = 0;
		for (const s of searches.slice(0, 600))
			for (const t of atWords(s)) {
				const r = read(t);
				if (!r.suggest.length) continue;
				seen++;
				const offered = new Set(r.suggest.flatMap((x) => x.scopes.map((y) => y.id)));
				const auto = readerContext({
					known,
					scopes: SCOPES.map((x) => (offered.has(x.id) ? { ...x, mode: "auto" as const } : x)),
					scopeJoin: "any",
				});
				const after = applyAll(t, naming(r, CTX));
				if (planned(read(after)) !== planned(read(t, auto))) bad.push(`${t}\n    → ${after}`);
			}
		expect(seen).toBeGreaterThan(300);
		expect(bad).toEqual([]);
	});

	it("⇥ is one undo step both ways: ⌘Z gives the text after ⇥, then before it, then nothing; ⇧⌘Z each back", () => {
		const bad: string[] = [];
		let seen = 0;
		const next = rng(0x7ab);
		for (const s of searches.slice(0, 400)) {
			const cuts = atWords(s).filter((t) => read(t).suggest.length);
			if (!cuts.length) continue;
			const cut = cuts[Math.floor(next() * cuts.length)] as string;
			seen++;
			const box = new SearchBox(document.body.createDiv(), {
				placeholder: "",
				attrs: {},
				on: {
					edited: () => {},
					moved: () => {},
					clicked: () => {},
					removeAt: () => {},
					keydown: () => {},
					scrolled: () => {},
				},
			});
			box.setReader(CTX);
			let at = 1000;
			const key = (ch: string): void =>
				box.view.dispatch(box.view.state.replaceSelection(ch), {
					userEvent: "input.type",
					annotations: Transaction.time.of((at += 5)),
				});
			for (const ch of cut) key(ch);
			const r = box.read;
			if (!r) throw new Error("no reading");
			box.edit(naming(r, CTX));
			const tabbed = box.text;
			for (const ch of "grout") key(ch);
			const typed = box.text;
			const steps = [tabbed, cut, ""];
			for (const want of steps) {
				undo(box.view);
				if (box.text !== want) bad.push(`undo to “${want}”: ${s} (got “${box.text}”)`);
			}
			for (const want of [cut, tabbed, typed]) {
				redo(box.view);
				if (box.text !== want) bad.push(`redo to “${want}”: ${s} (got “${box.text}”)`);
			}
			box.finish();
			const now = box.read;
			if (!now || planned(now) !== planned(read(typed))) bad.push(`read again: ${typed}`);
			box.destroy();
		}
		expect(seen).toBeGreaterThan(100);
		expect(bad).toEqual([]);
	});

	it("spacing and casing change nothing: after in:, inside a name, beside a joiner", () => {
		for (const [a, b] of [
			["in: Atlas tiles", "in:Atlas tiles"],
			["in:   atlas  tiles", "in:atlas tiles"],
			["amber   studio tiles", "amber studio tiles"],
			["COBALT tiles", "cobalt tiles"],
			["@AMBER Studio grout", "@amber studio grout"],
			["cobalt    or   #home", "cobalt or #home"],
			["in:atlas    and    in:cobalt", "in:atlas and in:cobalt"],
			["@Amber   Studio grout", "@amber studio grout"],
		])
			expect(ran(read(a)), a).toBe(ran(read(b)));
		// Over the random searches: any number of spaces between words.
		const bad: string[] = [];
		for (const s of searches) {
			const t = s.replace(/("[^"]*"?|\[\[[^\]]*\]\]|\[[^\]]*\])|( )/gu, (m, q: string | undefined) =>
				q ? m : "   ",
			);
			if (ran(read(t)) !== ran(read(s))) bad.push(`${s}\n    ${t}`);
		}
		expect(bad).toEqual([]);
	});

	it("Keep as a word: a quoted word there, no scope there, the rest as it was; ⌘Z gives the text back", () => {
		const bad: string[] = [];
		let seen = 0;
		for (const s of searches) {
			const r = read(s);
			for (const t of r.tokens) {
				if (t.t !== "piece" || !t.finished || t.read.t !== "scope" || t.read.how !== "name") continue;
				const e = keptAsWord(r, t.from);
				if (!e) {
					bad.push(`no edit: ${s}`);
					continue;
				}
				seen++;
				const after = read(apply(s, e));
				const there = after.tokens.find((x) => x.from === t.from);
				if (there?.t !== "word" || !there.text.startsWith('"')) bad.push(`not a word: ${s} @${t.from}`);
				// Each other token, where it was; a joiner's state follows what is beside it (a quoted word joins
				// nothing by itself), so only its word is compared.
				const others = (x: Read, skip: number, by: number) =>
					x.tokens
						.filter((y) => y.from !== skip)
						.map((y) => `${y.from > skip ? y.from - by : y.from}:${y.t === "join" ? y.op : tokenText(y)}`)
						.join(" ");
				const grow = e.insert.length - (e.to - e.from);
				if (others(after, t.from, grow) !== others(r, t.from, 0)) bad.push(`others moved: ${s} @${t.from}`);
			}
		}
		expect(seen).toBeGreaterThan(100);
		expect(bad).toEqual([]);
		// One undo step, in the box.
		const box = new SearchBox(document.body.createDiv(), {
			placeholder: "",
			attrs: {},
			on: {
				edited: () => {},
				moved: () => {},
				clicked: () => {},
				removeAt: () => {},
				keydown: () => {},
				scrolled: () => {},
			},
		});
		box.setReader(CTX);
		box.setText("tiles cobalt grout");
		const e = box.read && keptAsWord(box.read, 6);
		if (e) box.edit([e]);
		expect(box.text).toBe('tiles "cobalt" grout');
		undo(box.view);
		expect(box.text).toBe("tiles cobalt grout");
		box.destroy();
	});

	it("taking a scope out leaves no joiner dangling; widen leaves no scope, the rest as it was", () => {
		const bad: string[] = [];
		const dangling = (r: Read): number => r.tokens.filter((t) => t.t === "join" && t.state === "dangling").length;
		const scoped = (r: Read): boolean => r.tokens.some((t) => t.t === "piece" && t.read.t === "scope");
		for (const s of searches) {
			const r = read(s);
			for (const t of r.tokens) {
				if (t.t !== "piece" || !t.finished || t.read.t !== "scope") continue;
				const e = removing(r, t.from);
				const after = e && read(apply(s, e));
				if (!after || dangling(after) > dangling(r)) bad.push(`dangles: ${s} @${t.from}`);
			}
			const w = widened(r, CTX);
			if (!w) continue;
			const after = read(applyAll(s, w));
			if (scoped(after)) bad.push(`still scoped: ${s}`);
			const p = hostPlan(after);
			if (p.t === "query" && p.query.scopes.length) bad.push(`still searched in a scope: ${s}`);
		}
		expect(bad).toEqual([]);
	});

	it("where the search runs never depends on how many notes a scope holds: the reader holds no counts", () => {
		const big = readerContext({ known, scopes: [...SCOPES].reverse(), scopeJoin: "any" });
		for (const s of searches.slice(0, 300)) {
			const a = hostPlan(read(s));
			const b = hostPlan(read(s, big));
			const ids = (p: typeof a): string =>
				p.t === "query" ? JSON.stringify(p.query.scopes.map((x) => x.map((y) => y.id).sort())) : p.t;
			expect(ids(b), s).toBe(ids(a));
		}
	});

	it("the window writes the box's text whole only when it opens: every other change is an edit, an undo step", () => {
		const src = readFileSync("src/modal/jet-modal.ts", "utf8");
		const at = [...src.matchAll(/box\.setText\(/gu)].map((m) => m.index ?? 0);
		const open = src.indexOf("onOpen(): void {");
		const close = src.indexOf("onClose(): void {");
		expect(at.length).toBeGreaterThan(0);
		for (const i of at) expect(i > open && i < close).toBe(true);
	});
});

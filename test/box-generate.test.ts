/**
 * Random searches from the reader's grammar, put into the box's editor state four ways: whole, one letter per
 * edit, pasted, and recalled (written by the window). Once finished, every way must read the same: its tokens,
 * its chips, the line's readout and the query. Saving then recalling, ⌫ ⌫ on a chip then moving on, removing a
 * chip, and copying then pasting must each keep the reading as it should. A failure prints the search that broke.
 */
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { decorate } from "../src/modal/box-chips";
import { byJet, finishPiece, reading, setReader, typeAt, written } from "../src/modal/box-read";
import { apply, filtersOnly, removing } from "../src/query/edit";
import { hostPlan } from "../src/query/host-query";
import { readout } from "../src/query/readout";
import type { Read } from "../src/query/types";
import { CTX, keptMust, read } from "./query-fixture";
import { rng, search } from "./query-grammar";

const fresh = (): EditorState =>
	EditorState.create({ extensions: [reading] }).update({ effects: setReader.of(CTX) }).state;
const readOf = (s: EditorState): Read => {
	const r = s.field(reading).read;
	if (!r) throw new Error("no reading");
	return r;
};
/** Moving on: the piece being typed is finished where it stands. */
const finished = (s: EditorState): EditorState => s.update({ effects: finishPiece.of(null) }).state;

/** Where the chips are, as the box draws them. */
const chipsOf = (r: Read): Array<[number, number]> => {
	const out: Array<[number, number]> = [];
	const c = decorate(r, "icons", null).chips.iter();
	while (c.value) {
		out.push([c.from, c.to]);
		c.next();
	}
	return out;
};
/** All a reading says: tokens, chips, readout and query. */
const shape = (r: Read): string =>
	JSON.stringify({ tokens: r.tokens, chips: chipsOf(r), say: readout(r), plan: hostPlan(r) });

const typedWhole = (text: string, event = "input.type"): EditorState =>
	fresh().update({ changes: { from: 0, insert: text }, selection: { anchor: text.length }, userEvent: event }).state;
const typedByLetter = (text: string): EditorState => {
	let s = fresh();
	for (const ch of text) {
		const at = s.selection.main.head;
		s = s.update({
			changes: { from: at, insert: ch },
			selection: { anchor: at + 1 },
			userEvent: "input.type",
		}).state;
	}
	return s;
};
const recalled = (text: string): EditorState =>
	fresh().update({
		changes: { from: 0, insert: text },
		selection: { anchor: text.length },
		annotations: byJet.of(true),
	}).state;
const prefilled = (text: string): EditorState =>
	fresh().update({
		changes: { from: 0, insert: text },
		selection: { anchor: text.length },
		annotations: written.of(true),
	}).state;

const pieces = (r: Read) => r.tokens.filter((t) => t.t === "piece");
const dangling = (r: Read): number => r.tokens.filter((t) => t.t === "join" && t.state === "dangling").length;
/**
 * What a note must have that Persist filters keeps, where it is in the text left out: a left-out word at the top is
 * a word, which it drops with those that rank.
 */
const musts = (r: Read): string =>
	JSON.stringify(keptMust(r), (k, v: unknown) =>
		// A quote left open is written closed: the same phrase, the same text.
		k === "from" || k === "to" || k === "text"
			? undefined
			: k === "value" && typeof v === "string"
				? v.replace(/"$/u, "")
				: v,
	);

const COUNT = 1500;

describe("random searches in the box's editor state", () => {
	const next = rng(0xb0c5);
	const searches = Array.from({ length: COUNT }, () => search(next)).filter((s) => s.trim());

	it("read the same once finished: whole, one letter at a time, pasted, recalled, prefilled", () => {
		const bad: string[] = [];
		for (const s of searches) {
			const want = shape(read(s));
			const ways = {
				whole: finished(typedWhole(s)),
				letters: finished(typedByLetter(s)),
				pasted: finished(typedWhole(s, "input.paste")),
				recalled: recalled(s),
				prefilled: prefilled(s),
			};
			for (const [way, st] of Object.entries(ways)) if (shape(readOf(st)) !== want) bad.push(`${way}: ${s}`);
		}
		expect(bad).toEqual([]);
	});

	it("saved then recalled: a recent reads the same; kept filters keep what a note must have", () => {
		const bad: string[] = [];
		for (const s of searches) {
			const r = readOf(finished(typedWhole(s)));
			// A recent is the text as written.
			if (shape(readOf(recalled(r.text))) !== shape(r)) bad.push(`recent: ${s}`);
			// Persist filters keeps the text of what must hold, the words left out (those that rank, and the left-out
			// ones at the top).
			if (hostPlan(r).t !== "query") continue;
			const kept = filtersOnly(r);
			if (musts(readOf(recalled(kept))) !== musts(r)) bad.push(`kept: ${s}  →  ${kept}`);
		}
		expect(bad).toEqual([]);
	});

	it("⌫ ⌫ on a chip, then moving on, reads the same", () => {
		const bad: string[] = [];
		for (const s of searches) {
			const base = finished(typedWhole(s));
			const want = shape(readOf(base));
			for (const [, to] of chipsOf(readOf(base))) {
				// The second ⌫ turns it back into its text, being typed, the caret at its end.
				const open = base.update({ selection: { anchor: to }, effects: typeAt.of(to) }).state;
				if (!open.field(reading).open) bad.push(`not open: ${s} @${to}`);
				// Moving on: the caret goes elsewhere.
				const moved = open.update({
					selection: { anchor: open.doc.length === to ? 0 : open.doc.length },
					userEvent: "select",
				}).state;
				if (shape(readOf(moved)) !== want) bad.push(`${s} @${to}`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("removing a chip takes its text and leaves no joiner hanging", () => {
		const bad: string[] = [];
		for (const s of searches) {
			const r = readOf(finished(typedWhole(s)));
			for (const [from, to] of chipsOf(r)) {
				const e = removing(r, from);
				if (!e) continue;
				const after = apply(r.text, e);
				const again = read(after);
				if (e.from > from || e.to < to) bad.push(`kept the chip: ${s} → ${after}`);
				if (dangling(again) > dangling(r)) bad.push(`dangling: ${s} → ${after}`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("copying a part, from one piece or word to another, then pasting it reads as that part typed", () => {
		const bad: string[] = [];
		const cut = rng(31);
		for (const s of searches) {
			const r = readOf(finished(typedWhole(s)));
			const ts = r.tokens;
			if (!ts.length) continue;
			const i = Math.floor(cut() * ts.length);
			const j = i + Math.floor(cut() * (ts.length - i));
			const part = s.slice(ts[i]?.from ?? 0, ts[j]?.to ?? s.length);
			if (shape(readOf(finished(typedWhole(part, "input.paste")))) !== shape(read(part)))
				bad.push(`${s}  ⟶  ${part}`);
		}
		expect(bad).toEqual([]);
	});

	it("cover chips, joiners, brackets and misses", () => {
		const rs = searches.map((s) => read(s));
		expect(rs.filter((r) => chipsOf(r).length).length).toBeGreaterThan(COUNT / 3);
		expect(rs.some((r) => r.tokens.some((t) => t.t === "join" && t.state === "on"))).toBe(true);
		expect(rs.some((r) => r.tokens.some((t) => t.t === "open"))).toBe(true);
		expect(rs.some((r) => pieces(r).some((t) => t.t === "piece" && t.read.t === "miss"))).toBe(true);
	});
});

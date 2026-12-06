import { describe, expect, it } from "vitest";
import { endingMatters } from "../../src/engine/expand";
import { reverse, TermArray } from "../../src/engine/terms";
import { prefixRange, typoMatches } from "../../src/engine/typos";
import { Bytes } from "../../src/files/engine/bytes";
import { BLOCK, DictWriter, endingSteps, TermDict } from "../../src/files/engine/dict";
import { memoryPostings } from "../../src/files/engine/source";
import { run } from "../../src/files/engine/steps";
import { addTerm, unitKeys } from "./keys";

/** A seeded random generator (mulberry32), so failures repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * Letters of one, two and three bytes, U+FFFF, characters above it (which sort before U+E000 by code unit
 * but after it by code point), a lone surrogate, Thai and Chinese (whose endings are looked up).
 */
const LETTERS = ["a", "b", "e", "s", "z", "é", "ب", "ก", "ไ", "中", "的", "", "￿", "\u{20000}", "\u{1f600}", "\ud800"];
const word = (r: () => number, max = 12): string => {
	let w = "";
	for (let i = 0, n = 1 + Math.floor(r() * max); i < n; i++) w += LETTERS[Math.floor(r() * LETTERS.length)];
	return w;
};
const byUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Postings standing in for a segment's: a term held once has one posting (a value with the low bit
 * saying a count follows, then the count); a longer list is bytes of its length.
 */
const postingsOf = (df: Uint32Array, r: () => number): { bytes: Uint8Array; lengths: Uint32Array } => {
	const w = new Bytes();
	const lengths = new Uint32Array(df.length);
	df.forEach((n, t) => {
		const from = w.length;
		if (n === 1) {
			const more = r() < 0.3 ? 1 : 0;
			w.varint(Math.floor(r() * 200_000) * 2 + more);
			if (more) w.varint(Math.floor(r() * 300));
		} else for (let i = 0, len = Math.floor(r() * 3000); i < len; i++) w.byte(0x81);
		lengths[t] = w.length - from;
	});
	return { bytes: w.view(), lengths };
};

const dictOf = (
	list: readonly string[],
	df: Uint32Array,
	r: () => number,
): { dict: TermDict; lengths: Uint32Array; postings: Uint8Array } => {
	const postings = postingsOf(df, r);
	const w = new DictWriter();
	list.forEach((t, i) => addTerm(w, t, df[i] as number, postings.lengths[i] as number));
	const dict = new TermDict(
		list.length,
		w.finish(run(endingSteps(unitKeys(list), null, 1000))),
		memoryPostings(postings.bytes),
	);
	return { dict, lengths: postings.lengths, postings: postings.bytes };
};

const r = rng(17);
const list = [
	...new Set([
		...Array.from({ length: 3000 }, () => word(r)),
		"x".repeat(5000),
		...Array.from({ length: 40 }, (_, i) => `aa${i}`),
	]),
].sort(byUnit);
// Mostly held once, as most terms are; some more often than a byte counts.
const df = Uint32Array.from(list, () =>
	r() < 0.6 ? 1 : r() < 0.9 ? 2 + Math.floor(r() * 250) : 255 + Math.floor(r() * 9000),
);
const { dict, lengths, postings } = dictOf(list, df, r);
const strings = new TermArray(list, df);

describe("term dictionary", () => {
	it("takes its terms from code units or from a merge's cursor, never both", () => {
		const w = new DictWriter();
		addTerm(w, "amber", 1, 1);
		const c = dict.cursor(memoryPostings(postings));
		c.next();
		expect(() => w.addFrom(c, 0, 1, 1)).toThrow(/not both/);
	});

	it("reads every term, its count and where its postings are, in any order", () => {
		let at = 0;
		const starts: number[] = [];
		for (let t = 0; t < list.length; t++) {
			expect(dict.term(t)).toBe(list[t]);
			expect(dict.df(t)).toBe(df[t]);
			expect([dict.postingStart(t), dict.postingEnd(t)]).toEqual([at, at + (lengths[t] as number)]);
			starts.push(at);
			at += lengths[t] as number;
		}
		// At random, back and forth within a block too.
		for (let k = 0; k < 2000; k++) {
			const t = Math.floor(r() * list.length);
			const u = Math.min(list.length - 1, (t & ~15) + Math.floor(r() * 16));
			expect([dict.term(t), dict.df(t)]).toEqual([list[t], df[t]]);
			expect([dict.postingEnd(t), dict.postingStart(u), dict.postingStart(t)]).toEqual([
				(starts[t] as number) + (lengths[t] as number),
				starts[u],
				starts[t],
			]);
		}
	});

	it("gives a term's first code units and its length", () => {
		const out = new Uint16Array(5);
		const want = new Uint16Array(5);
		for (let t = 0; t < list.length; t += 7) {
			expect(dict.units(t, out)).toBe(strings.units(t, want));
			expect(out).toEqual(want);
		}
	});

	it("finds a key's place as a sorted string list does, within any bounds", () => {
		const keys = [...Array.from({ length: 1500 }, () => word(r, 6)), "", "\u{10ffff}", ...list.slice(0, 200)];
		for (const key of keys) {
			expect(dict.lowerBound(key)).toBe(strings.lowerBound(key));
			const lo = Math.floor(r() * list.length);
			const hi = lo + Math.floor(r() * 3 * BLOCK);
			expect(dict.lowerBound(key, lo, Math.min(hi, list.length))).toBe(
				strings.lowerBound(key, lo, Math.min(hi, list.length)),
			);
		}
		for (const p of ["a", "中", "\u{20000}", "\ud840", "zz", "ก"])
			expect(prefixRange(dict, p)).toEqual(prefixRange(strings, p));
	});

	it("skips past the terms starting as one does, as a sorted string list", () => {
		for (let k = 0; k < 2000; k++) {
			const t = Math.floor(r() * list.length);
			const n = Math.floor(r() * ((list[t] as string).length + 1));
			const hi = Math.min(list.length, t + 1 + Math.floor(r() * 200));
			expect(dict.after(t, n, t + 1, hi)).toBe(strings.after(t, n, t + 1, hi));
		}
	});

	it("finds the same typos as a sorted string list", () => {
		for (let k = 0; k < 200; k++) {
			const w = word(r, 10);
			const opts = { fuzzyPrefix: k % 2 === 0, prefixBudget: 1, limit: 500 };
			expect(typoMatches(dict, w, 1 + (k % 2), opts)).toEqual(typoMatches(strings, w, 1 + (k % 2), opts));
		}
	});

	it("keeps the terms a lookup by ending can find, in the order of their reversed spelling", () => {
		const matters = (t: string): boolean => endingMatters(unitKeys([t]).units, 0, t.length);
		const kept = list.filter(matters);
		expect(kept.length).toBeGreaterThan(500);
		expect(kept.length).toBeLessThan(list.length);
		// Keys of one unit (the endings starting with it read without their terms), of two and more, none.
		const tails = new Set(kept.flatMap((t) => [t.slice(-1), t.slice(-2), t.slice(-3)]));
		const keys = ["a", "中", "的", "\u{20000}", "ไ", "aก", "\u{1f600}", "sz", "e", "\uffff", "", ...tails];
		for (const w of keys) {
			const all = [...strings.endingWith(w)];
			expect([...dict.endingWith(w)]).toEqual(all.filter((t) => matters(list[t] as string)));
		}
		expect(dict.endingCount).toBe(kept.length);
		const order = Array.from({ length: dict.endingCount }, (_, i) => reverse(list[dict.ending(i)] as string));
		expect(order).toEqual([...order].sort(byUnit));
	});

	it("stores far fewer bytes than the terms as UTF-8 with offsets, counts and posting offsets", () => {
		const r2 = rng(4);
		const syl = ["ka", "lo", "mi", "ren", "tu", "sa", "vel", "no", "dri", "pa"];
		const words = new Set<string>();
		while (words.size < 20_000) {
			let w = "";
			for (let i = 0, n = 2 + Math.floor(r2() * 4); i < n; i++) w += syl[Math.floor(r2() * syl.length)];
			words.add(w);
		}
		const sorted = [...words].sort(byUnit);
		const { dict: d } = dictOf(sorted, new Uint32Array(sorted.length).fill(1), r2);
		const before = new TextEncoder().encode(sorted.join("")).length + 12 * sorted.length;
		expect(d.byteLength).toBeLessThan(before * 0.5);
	});
});

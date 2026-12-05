import { describe, expect, it } from "vitest";
import { reverse, StringTerms, TermArray } from "../src/engine/terms";
import { prefixRange } from "../src/engine/typos";

/** A seeded random generator (mulberry32), so failures repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Letters that sort apart by code unit and by code point: Latin, Arabic, CJK, U+FFFF and above it. */
const LETTERS = ["a", "b", "z", "é", "ب", "中", "￿", "\u{20000}", "\u{1f600}", "\u{10330}"];
const word = (r: () => number): string => {
	let w = "";
	for (let i = 0, n = 1 + Math.floor(r() * 5); i < n; i++) w += LETTERS[Math.floor(r() * LETTERS.length)];
	return w;
};
const byUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe("string terms", () => {
	const r = rng(3);
	const list = [...new Set(Array.from({ length: 400 }, () => word(r)))].sort(byUnit);
	const terms = new StringTerms(list);

	it("finds the first term not below a key, in code-unit order", () => {
		for (let k = 0; k < 300; k++) {
			const key = word(r);
			expect(terms.lowerBound(key)).toBe(
				list.findIndex((t) => t >= key) < 0 ? list.length : list.findIndex((t) => t >= key),
			);
		}
		expect(terms.lowerBound("", 5, 9)).toBe(5);
		expect(terms.lowerBound("\u{10ffff}", 5, 9)).toBe(9);
	});

	it("gives a term's first code units and its length", () => {
		const out = new Uint16Array(3);
		for (let t = 0; t < list.length; t++) {
			const s = list[t] as string;
			expect(terms.units(t, out)).toBe(s.length);
			for (let i = 0; i < Math.min(3, s.length); i++) expect(out[i]).toBe(s.charCodeAt(i));
		}
	});

	it("gives the range of terms starting with a prefix", () => {
		for (const p of ["a", "中", "\u{20000}", "\ud840", "zz"]) {
			const [from, to] = prefixRange(terms, p);
			expect(list.slice(from, to)).toEqual(list.filter((t) => t.startsWith(p) && !t.startsWith(`${p}￿`)));
		}
	});

	it("skips past the terms starting with a term's first code units", () => {
		for (let t = 0; t < list.length; t += 3) {
			const n = t % ((list[t] as string).length + 1);
			const key = `${(list[t] as string).slice(0, n)}￿`;
			expect(terms.after(t, n, t + 1, list.length)).toBe(terms.lowerBound(key, t + 1));
		}
	});
});

describe("term array", () => {
	it("lists the terms ending with a word in the order of their reversed spelling", () => {
		const r = rng(5);
		const list = [...new Set(Array.from({ length: 600 }, () => word(r)))].sort(byUnit);
		const table = new TermArray(
			list,
			Uint32Array.from(list, (_, i) => i % 7),
		);
		expect(table.df(9)).toBe(2);
		for (const w of ["a", "中", "\u{20000}", "ab", "é\u{1f600}", "zz"]) {
			const want = list
				.map((t, i) => [reverse(t), i] as const)
				.filter(([k]) => k.startsWith(reverse(w)))
				.sort((a, b) => byUnit(a[0], b[0]))
				.map(([, i]) => i);
			expect([...table.endingWith(w)]).toEqual(want);
		}
	});
});

describe("reverse", () => {
	it("reverses by code point, a lone surrogate alone, as spreading the string does", () => {
		const r = rng(9);
		const units = ["a", "é", "\ud800", "\udc00", "\u{20000}", "\u{1f600}", "中"];
		for (let k = 0; k < 2000; k++) {
			let s = "";
			for (let i = 0, n = Math.floor(r() * 9); i < n; i++) s += units[Math.floor(r() * units.length)];
			expect(reverse(s)).toBe([...s].reverse().join(""));
		}
		expect(reverse("xy".repeat(10_000))).toBe("yx".repeat(10_000));
	});
});

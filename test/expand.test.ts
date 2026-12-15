import { describe, expect, it } from "vitest";
import { commonest, expandFirstLetter } from "../src/engine/expand";
import { TermArray } from "../src/engine/terms";

describe("commonest terms of a range", () => {
	it("is the stable sort by count, cut to the cap, or the range in order when it fits", () => {
		let seed = 7;
		const r = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
		for (let k = 0; k < 300; k++) {
			const df = Uint32Array.from({ length: 200 }, () => Math.floor(r() * (k % 3 === 0 ? 4 : 50)));
			const from = Math.floor(r() * 100);
			const to = from + Math.floor(r() * 100);
			const skip = r() < 0.5 ? from + Math.floor(r() * (to - from + 1)) : -1;
			const cap = Math.floor(r() * 70);
			let want = Array.from({ length: to - from }, (_, i) => from + i).filter((t) => t !== skip);
			if (want.length > cap) want = want.sort((a, b) => (df[b] as number) - (df[a] as number)).slice(0, cap);
			expect(commonest({ df: (t) => df[t] as number }, from, to, skip, cap)).toEqual(want);
		}
	});
});

describe("a word tried with another first letter", () => {
	const table = (terms: Record<string, number>): TermArray => {
		const list = Object.keys(terms).sort();
		return new TermArray(list, Uint32Array.from(list.map((t) => terms[t] as number)));
	};
	const tried = (t: TermArray, word: string, isLast: boolean) =>
		expandFirstLetter(t, word, isLast)
			.map((x) => [t.term(x.t), x.fix, x.e, x.w])
			.sort((a, b) => String(a[0]).localeCompare(String(b[0])));

	it("finds the word it was meant to be, counted as a typo", () => {
		const t = table({ kitchen: 6, kitchens: 2, lantern: 3 });
		expect(tried(t, "bitchen", false)).toEqual([["kitchen", "kitchen", 1, 0.55]]);
		expect(tried(t, "zqxwv", false)).toEqual([]);
	});

	it("reads the word being typed as the start of longer words, as typing the corrected word would", () => {
		const t = table({ kitchen: 6, kitchens: 2, kitchenware: 1, mitten: 2, mittens: 3, kitten: 4, witten: 1 });
		// The corrected word, and the words it starts.
		expect(tried(t, "bitchen", true)).toEqual([
			["kitchen", "kitchen", 1, 0.55],
			["kitchens", "kitchen", 1, 0.4],
			["kitchenware", "kitchen", 1, 0.4],
		]);
		// Not yet a whole word: the words that start with the corrected start.
		expect(tried(t, "bitche", true)).toEqual([
			["kitchen", "kitche", 1, 0.4],
			["kitchens", "kitche", 1, 0.4],
			["kitchenware", "kitche", 1, 0.4],
		]);
		expect(tried(t, "bitten", true).map(([term, fix]) => `${term}:${fix}`)).toEqual([
			"kitten:kitten",
			"mitten:mitten",
			"mittens:mitten",
			"witten:witten",
		]);
	});

	it("tries nothing for a word that takes no typos, or in Arabic and Hebrew", () => {
		const t = table({ kitchen: 1, برنامج: 1, ترنامج: 1, תכנות: 1, שכנות: 1 });
		expect(tried(t, "bat", true)).toEqual([]);
		expect(tried(t, "ورنامج", false)).toEqual([]);
		expect(tried(t, "בכנות", false)).toEqual([]);
	});
});

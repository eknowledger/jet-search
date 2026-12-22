import { describe, expect, it } from "vitest";
import { StringTerms } from "../src/engine/terms";
import { firstLetterTypos, osaDistance, prefixRange, prefixWithin, typoBudget, typoMatches } from "../src/engine/typos";

/** A seeded random generator (mulberry32), so failures repeat. */
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const randomWord = (r: () => number, alphabet = "abcde", min = 1, max = 9): string => {
	const n = min + Math.floor(r() * (max - min + 1));
	let s = "";
	for (let i = 0; i < n; i++) s += alphabet[Math.floor(r() * alphabet.length)];
	return s;
};

describe("typo budget", () => {
	it("allows none under 4 letters, 1 for 4–8, 2 for 9+", () => {
		expect([typoBudget("abc"), typoBudget("abcd"), typoBudget("abcdefgh"), typoBudget("abcdefghi")]).toEqual([
			0, 1, 1, 2,
		]);
	});

	it("counts an Arabic word without its article, and wants a letter more in Arabic and Hebrew", () => {
		// الهام (from إلهام) is ال and three root letters: one changed is another word (الحامض), not a typo.
		expect(typoBudget("الهام")).toBe(0);
		expect(typoBudget("والهام")).toBe(0);
		// Four letters of Arabic or Hebrew: another word one letter away (حامد, حامض), so none.
		expect([typoBudget("حامد"), typoBudget("מחשב")]).toEqual([0, 0]);
		expect([typoBudget("برنامج"), typoBudget("المكتبة"), typoBudget("תכנות")]).toEqual([1, 1, 1]);
		expect(typoBudget("الاستراتيجية")).toBe(2);
		// Vowel signs are no letters: कमरा has three.
		expect(typoBudget("कमरा")).toBe(0);
		expect(typoBudget("विद्यालय")).toBe(1);
		expect(typoBudget("c'est")).toBe(0);
	});
});

describe("prefix range", () => {
	it("finds every term starting with the prefix", () => {
		const terms = ["speak", "speech", "speech2text", "speechless", "speed", "spell"];
		const [a, b] = prefixRange(new StringTerms(terms), "spee");
		expect(terms.slice(a, b)).toEqual(["speech", "speech2text", "speechless", "speed"]);
	});
});

describe("typo walk", () => {
	it("finds one-edit and swapped-letter matches with the first letter fixed", () => {
		const terms = ["garden", "nebulasdk", "gazden", "gadne", "narden", "speech"].sort();
		const found = typoMatches(new StringTerms(terms), "gardne", 1).map((m) => [terms[m.index], m.edits]);
		expect(found).toEqual(
			expect.arrayContaining([
				["garden", 1],
				["gadne", 1],
			]),
		);
		expect(found.map(([t]) => t)).not.toContain("narden");
	});

	it("matches a brute-force edit distance on 10,000 random pairs", () => {
		const r = rng(42);
		for (let round = 0; round < 50; round++) {
			const terms = [...new Set(Array.from({ length: 200 }, () => randomWord(r)))].sort();
			for (let q = 0; q < 4; q++) {
				const word = randomWord(r, "abcde", 1, 10);
				const budget = 1 + Math.floor(r() * 2);
				const got = new Map(
					typoMatches(new StringTerms(terms), word, budget, { limit: 10_000 })
						.filter((m) => !m.prefix)
						.map((m) => [terms[m.index], m.edits]),
				);
				for (const t of terms) {
					if (t === word || t[0] !== word[0]) continue;
					const d = osaDistance(t, word);
					if (d <= budget) expect([t, got.get(t)]).toEqual([t, d]);
					else expect(got.has(t)).toBe(false);
				}
			}
		}
	});

	it("finds fuzzy prefixes: terms beginning within one edit of the typed word", () => {
		const r = rng(7);
		for (let round = 0; round < 50; round++) {
			const terms = [...new Set(Array.from({ length: 200 }, () => randomWord(r, "abcd", 1, 10)))].sort();
			const word = randomWord(r, "abcd", 4, 6);
			const got = typoMatches(new StringTerms(terms), word, 1, { fuzzyPrefix: true, limit: 10_000 });
			const hit = new Set(got.map((m) => terms[m.index]));
			for (const t of terms) {
				if (t === word || t[0] !== word[0]) continue;
				const full = osaDistance(t, word) <= 1;
				let pre = false;
				for (let k = 1; k <= t.length && !pre; k++) pre = osaDistance(t.slice(0, k), word) <= 1;
				expect([t, hit.has(t)]).toEqual([t, full || pre]);
			}
		}
	});
});

describe("typo walk with another first letter", () => {
	it("finds the first letter replaced, missing, extra or swapped", () => {
		const terms = ["kitchen", "kitchens", "lantern", "zebra"].sort();
		const walk = (word: string) =>
			typoMatches(new StringTerms(terms), word, typoBudget(word), { firstLetter: "other" })
				.filter((m) => !m.prefix)
				.map((m) => [terms[m.index], m.edits]);
		expect(walk("bitchen")).toEqual([["kitchen", 1]]);
		expect(walk("itchen")).toEqual([["kitchen", 1]]);
		expect(walk("skitchen")).toEqual([["kitchen", 1]]);
		expect(walk("iktchen")).toEqual([["kitchen", 1]]);
		// Nothing with the typed first letter: the walk with it fixed has looked there already.
		expect(walk("kitchn")).toEqual([]);
		expect(walk("zqxwv")).toEqual([]);
	});

	it("spends the first letter's edit from the same budget", () => {
		const terms = ["kitchen", "kitchenware"].sort();
		const walk = (word: string) =>
			typoMatches(new StringTerms(terms), word, typoBudget(word), { firstLetter: "other" })
				.filter((m) => !m.prefix)
				.map((m) => terms[m.index]);
		// Seven letters, one edit: the first letter's is the only one.
		expect(walk("bitchn")).toEqual([]);
		// Eleven letters, two edits: the first letter and one more.
		expect(walk("bitchenwar")).toEqual(["kitchenware"]);
	});

	it("matches a brute-force edit distance over every other first letter", () => {
		const r = rng(11);
		for (let round = 0; round < 50; round++) {
			const terms = [...new Set(Array.from({ length: 200 }, () => randomWord(r)))].sort();
			for (let q = 0; q < 4; q++) {
				const word = randomWord(r, "abcde", 1, 10);
				const budget = 1 + Math.floor(r() * 2);
				const got = typoMatches(new StringTerms(terms), word, budget, {
					limit: 10_000,
					firstLetter: "other",
					fuzzyPrefix: true,
				});
				const whole = new Map(got.filter((m) => !m.prefix).map((m) => [terms[m.index], m.edits]));
				const pre = new Set(got.filter((m) => m.prefix).map((m) => terms[m.index]));
				for (const t of terms) {
					if (t[0] === word[0]) {
						expect([t, whole.has(t) || pre.has(t)]).toEqual([t, false]);
						continue;
					}
					const d = osaDistance(t, word);
					let p = false;
					for (let k = 1; k <= t.length && !p; k++) p = osaDistance(t.slice(0, k), word) <= 1;
					if (d <= budget) expect([t, whole.get(t)]).toEqual([t, d]);
					else expect([t, whole.has(t), pre.has(t)]).toEqual([t, false, p]);
				}
			}
		}
	});
});

describe("which words may take another first letter", () => {
	it("is a word with a typo budget, outside the scripts that skip typos and outside Arabic and Hebrew", () => {
		expect(["bitchen", "itchen", "küche", "дорога"].map(firstLetterTypos)).toEqual([true, true, true, true]);
		// Under four letters, a figure, an apostrophe: no typo budget.
		expect(["bat", "abc1", "c'est"].map(firstLetterTypos)).toEqual([false, false, false]);
		// Chinese, Japanese, Thai, Lao, Khmer and Burmese skip typos; Arabic, Persian and Hebrew skip this.
		expect(
			[
				"图书馆藏书",
				"カタカナです",
				"ประเทศไทย",
				"ພາສາລາວ",
				"ភាសាខ្មែរ",
				"မြန်မာစာ",
				"برنامج",
				"کتابخانه",
				"תכנות",
			].map(firstLetterTypos),
		).toEqual([false, false, false, false, false, false, false, false, false]);
	});
});

describe("the shortest start of a term near a word", () => {
	it("is the first length whose start is within the budget, as a brute force finds it", () => {
		const r = rng(5);
		for (let k = 0; k < 2000; k++) {
			const term = randomWord(r, "abcd", 1, 10);
			const word = randomWord(r, "abcd", 1, 7);
			let want = 0;
			for (let n = 1; n <= term.length && !want; n++) if (osaDistance(term.slice(0, n), word) <= 1) want = n;
			expect([term, word, prefixWithin(term, word, 1)]).toEqual([term, word, want]);
		}
		expect(prefixWithin("kitchenware", "bitche", 1)).toBe(6);
	});
});

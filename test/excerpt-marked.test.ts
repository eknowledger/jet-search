import { describe, expect, it } from "vitest";
import { cutExcerpt, markedRanges } from "../src/excerpt/excerpt";
import { parseQuery, typingWord } from "../src/engine/query";

/** The words an excerpt of one line marks, and the words `markedRanges` marks in it, in order. */
const listed = (text: string, terms: string[], typing?: string): string[] => {
	const x = cutExcerpt(text, terms, { whole: true, width: 10_000, ...(typing ? { typing } : {}) });
	return x ? x.marks.map(([a, b]) => x.text.slice(a, b)) : [];
};
const ranged = (text: string, terms: string[], typing?: string): string[] =>
	markedRanges(text, terms, { whole: true, ...(typing ? { typing } : {}) }).map(([a, b]) => text.slice(a, b));

describe("the words marked in a text, as an excerpt marks them", () => {
	it("marks whole words only, but a longer word that starts with the word being typed", () => {
		expect(ranged("lava, lavar e lavável", ["lava"])).toEqual(["lava"]);
		expect(ranged("lava, lavar e lavável", ["lava"], "lava")).toEqual(["lava", "lavar", "lavável"]);
	});

	it("marks a Chinese word once, not every other pair", () => {
		expect(ranged("联合国安全理事会决议", ["安全", "全理", "理事", "事会"])).toEqual(["安全理事会"]);
	});

	it("gives the offsets in the text as it is, composed or not", () => {
		// "é" written as e and a combining accent: the mark covers both.
		const text = "un cafe\u0301 noir";
		expect(ranged(text, ["cafe"])).toEqual(["cafe\u0301"]);
	});

	it("marks what an excerpt of the line marks, for every mix of words, forms and typing", () => {
		const lines = [
			"Mudança do lava-loiça 60 cm, lavar loiça e tinta lavável",
			"the climate change, climates and climatic CLIMATE",
			"NebulaSDK and Atlas2026 at the Atlas office",
			"syntax tax Tax taxes",
			"بشأن البيئة والكتاب زكتاب",
			'הדו"ח השנתי למדעי המחשב',
			"首都東京都庁 联合国安全理事会决议",
			"plan b, plan B and planning",
		];
		const termSets = [
			["lava", "loica"],
			["mudanca"],
			["climate"],
			["climat"],
			["atlas"],
			["nebula", "sdk"],
			["tax"],
			["بيئه", "كتاب"],
			["דוח", "מחשב"],
			["東京", "安全", "全理", "理事", "事会"],
			["plan", "b"],
		];
		for (const line of lines)
			for (const terms of termSets)
				for (const typing of [undefined, terms.at(-1), terms.at(-1)?.slice(0, 3)])
					expect(ranged(line, terms, typing), `${line} / ${terms.join(" ")} / ${typing}`).toEqual(
						listed(line, terms, typing),
					);
	});
});

describe("the word still being typed", () => {
	it("is the last word to find while the search does not end with a space or a quote", () => {
		expect(typingWord("lava")).toBe("lava");
		expect(typingWord("mudança do lava")).toBe("lava");
		expect(typingWord("lava ")).toBeUndefined();
		expect(typingWord('"lava loiça"')).toBeUndefined();
		expect(typingWord("tarte -pommes")).toBeUndefined();
		expect(typingWord("")).toBeUndefined();
	});

	it("is what the query says is being typed", () => {
		for (const text of ["lava", "lava-loiça", "kind:pdf lava", "status:draft", "lava ", "مجلس ال", "#recipe pa"]) {
			const q = parseQuery(text);
			expect(typingWord(text), text).toBe(q.lastIsPrefix ? q.words.at(-1) : undefined);
		}
	});
});

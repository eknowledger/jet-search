import { describe, expect, it } from "vitest";
import { cutExcerpt, findHits, markedRanges } from "../src/excerpt/excerpt";
import { parseQuery, typingWord } from "../src/engine/query";

/** The words an excerpt of one line marks, and the words `markedRanges` marks in it, in order. */
const listed = (text: string, terms: string[], typing?: string): string[] => {
	const x = cutExcerpt(text, terms, { whole: true, width: 10_000, ...(typing ? { typing } : {}) });
	return x ? x.marks.map(([a, b]) => x.text.slice(a, b)) : [];
};
const ranged = (text: string, terms: string[], typing?: string): string[] =>
	markedRanges(text, terms, { whole: true, ...(typing ? { typing } : {}) }).map(([a, b]) => text.slice(a, b));
/** The words the note preview marks in a text. */
const previewed = (text: string, terms: readonly string[]): string[] =>
	findHits(text, terms, { whole: true }).map(([a, b]) => text.slice(a, b));

describe("the words marked in a text, as an excerpt marks them", () => {
	it("marks whole words only, but a longer word that starts with the word being typed", () => {
		expect(ranged("lava, lavar e lavável", ["lava"])).toEqual(["lava"]);
		expect(ranged("lava, lavar e lavável", ["lava"], "lava")).toEqual(["lava", "lavar", "lavável"]);
	});

	it("marks a Chinese word once, not every other pair", () => {
		expect(ranged("联合国安全理事会决议", ["安全", "全理", "理事", "事会"])).toEqual(["安全理事会"]);
	});

	it("gives the offsets in the text as it is, composed or not", () => {
		// A ligature and half-width kana are read as typed; the marks cover them as written.
		expect(ranged("the o\ufb03ce door", ["office"])).toEqual(["o\ufb03ce"]);
		expect(ranged("ﾃﾞｰﾀの話", ["データ"])).toEqual(["ﾃﾞｰﾀ"]);
	});

	it("reads Arabic and Hebrew presentation forms as their letters, as the index reads a PDF", () => {
		// "ومن الحب" and "الاستثمار" in presentation forms (a PDF's text often keeps them): the article is
		// found before the word, and a lam-alef ligature holds two letters.
		const love = "\ufbfe\ufeee\ufee3\ufee6 \ufe8d\ufedf\ufea4\ufe90";
		expect(ranged(love, ["حب"])).toEqual(["\ufe8d\ufedf\ufea4\ufe90"]);
		// The list shows the line as its letters, the same word marked.
		expect(listed(love, ["حب"])).toEqual(["الحب"]);
		const invest = "\ufe8d\ufefb\ufeb3\ufe98\ufe9b\ufee4\ufe8e\ufead";
		expect(ranged(invest, ["استثمار"])).toEqual([invest]);
		expect(ranged("\ufb2a\ufb4b\u05dd", ["שום"])).toEqual(["\ufb2a\ufb4b\u05dd"]);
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
			"データベースとワカメ",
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
			["でー", "ーた", "たべ", "べー", "ーす", "わか", "かめ"],
			["plan", "b"],
		];
		for (const line of lines)
			for (const terms of termSets)
				for (const typing of [undefined, terms.at(-1), terms.at(-1)?.slice(0, 3)])
					expect(ranged(line, terms, typing), `${line} / ${terms.join(" ")} / ${typing}`).toEqual(
						listed(line, terms, typing),
					);
		// The kana-only line is marked, not only marked alike (both empty would agree too).
		expect(listed("データベースとワカメ", ["わか", "かめ"])).toEqual(["ワカメ"]);
	});
});

describe("Japanese written in kana alone, with no kanji in the text", () => {
	const words = (q: string): string[] => parseQuery(q).words;
	/** The words the list's line, the preview's hits (side by side as one) and a drawn page's marks each mark. */
	const everywhere = (text: string, q: string, typing?: string): string[][] => {
		const hits: Array<[number, number]> = [];
		for (const [a, b] of findHits(text, words(q), { whole: true })) {
			const last = hits.at(-1);
			if (last && a <= last[1]) last[1] = Math.max(last[1], b);
			else hits.push([a, b]);
		}
		return [listed(text, words(q), typing), hits.map(([a, b]) => text.slice(a, b)), ranged(text, words(q), typing)];
	};

	it("marks a katakana word in the list's line, the preview and a drawn page alike", () => {
		expect(everywhere("このデータベースは速い", "データベース")).toEqual([
			["データベース"],
			["データベース"],
			["データベース"],
		]);
		expect(everywhere("データベース", "データベース")).toEqual([
			["データベース"],
			["データベース"],
			["データベース"],
		]);
	});

	it("marks a katakana word with long-vowel marks as it does beside a kanji", () => {
		const withKanji = everywhere("新しいコンピューター", "コンピューター");
		expect(withKanji[0]).toEqual(["コンピュータ"]);
		expect(everywhere("コンピューターです", "コンピューター")).toEqual(withKanji);
	});

	it("marks half-width katakana with no kanji beside it, as beside one", () => {
		const alone = everywhere("ﾃﾞｰﾀです", "データ");
		// The list shows the line composed, as the index reads it; a drawn page marks it as written.
		expect(alone[0]).toEqual(["データ"]);
		expect(alone[2]).toEqual(["ﾃﾞｰﾀ"]);
		expect(alone).toEqual(everywhere("ﾃﾞｰﾀの話", "データ"));
	});

	it("marks a word written in katakana where the search is typed in hiragana", () => {
		expect(everywhere("スープとワカメ", "わかめ")[0]).toEqual(["ワカメ"]);
		expect(everywhere("スープとワカメ", "わかめ")[2]).toEqual(["ワカメ"]);
	});

	it("still marks hiragana, and kanji mixed with kana", () => {
		expect(everywhere("すーぷとわかめ", "ワカメ")[0]).toEqual(["わかめ"]);
		expect(everywhere("すーぷとわかめ", "わかめ")[2]).toEqual(["わかめ"]);
		expect(everywhere("東京タワーの夜", "東京タワー")).toEqual([["東京タワ"], ["東京タワ"], ["東京タワ"]]);
	});

	it("marks the word being typed in katakana alone", () => {
		expect(everywhere("データベースの話", "データ", "ーた")[0]).toEqual(["データ"]);
		const alone = everywhere("データベース", "データ", "ーた");
		expect(alone[0]).toEqual(["データ"]);
		expect(alone[2]).toEqual(["データ"]);
		expect(alone).toEqual(everywhere("データベースの話", "データ", "ーた"));
	});
});

describe("a Chinese or Japanese word, in the list, the preview and a drawn page", () => {
	it("is marked whole in all three, for an odd or even number of characters", () => {
		const cases: Array<[text: string, query: string, marked: string[]]> = [
			["東京都の話", "東京都", ["東京都"]],
			["首都の東京へ", "東京", ["東京"]],
			["安全理事会の決議", "安全理事会", ["安全理事会"]],
			["新しい図書館です", "図書館", ["図書館"]],
			["スープとワカメの話", "ワカメ", ["ワカメ"]],
			["白いテーブルの上", "テーブル", ["テーブル"]],
			["庭のさくらの木", "さくら", ["さくら"]],
			["これはひらがなです", "ひらがな", ["ひらがな"]],
			["東京東京", "東京", ["東京", "東京"]],
			["東京都東京都", "東京都", ["東京都", "東京都"]],
		];
		for (const [text, query, marked] of cases) {
			const terms = parseQuery(query).words;
			expect(listed(text, terms), `list: ${text} / ${query}`).toEqual(marked);
			expect(previewed(text, terms), `preview: ${text} / ${query}`).toEqual(marked);
			expect(ranged(text, terms), `page: ${text} / ${query}`).toEqual(marked);
		}
	});

	it("is one hit to step to in the preview, not one per pair", () => {
		const hits = findHits("安全理事会と安全理事会", parseQuery("安全理事会").words, { whole: true });
		expect(hits).toEqual([
			[0, 5],
			[6, 11],
		]);
	});

	it("marks the last word whole when the count is reached", () => {
		const words = parseQuery("東京都").words;
		expect(findHits("東京都 東京都", words, { whole: true, limit: 1 })).toEqual([[0, 3]]);
		expect(findHits("東京都 東京都", words, { whole: true, limit: 2 })).toEqual([
			[0, 3],
			[4, 7],
		]);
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

	it("is the word a hyphenated, tagged or Arabic last word ends with", () => {
		expect(typingWord("lava-loiça")).toBe("loica");
		expect(typingWord("#recipe pa")).toBe("pa");
		expect(typingWord("مجلس الأم")).toBe(parseQuery("مجلس الأم").words.at(-1));
		// The article alone is a word not begun yet: the word before it is still the one being typed.
		expect(typingWord("مجلس ال")).toBe("مجلس");
	});
});

import { describe, expect, it } from "vitest";
import { langsOfWords, MIN_WORDS } from "../../../src/files/ocr/detect";

const many = (w: string, n = MIN_WORDS): string[] => Array.from({ length: n }, (_, i) => `${w}${i}`);

describe("the vault's languages from its words", () => {
	it("finds scripts with enough words, most words first, never Latin languages", () => {
		const words = [...many("invoice", 500), ...many("مكتبة", 60), ...many("βιβλίο", 25), ...many("שלום", 5)];
		expect(langsOfWords(words)).toEqual([
			{ tag: "ar", words: 60 },
			{ tag: "el", words: 25 },
		]);
	});

	it("tells Persian and Ukrainian by their own letters", () => {
		expect(langsOfWords([...many("کتاب"), ...many("گفتگو")]).map((l) => l.tag)).toEqual(["ar", "fa"]);
		expect(langsOfWords([...many("книга"), ...many("її")]).map((l) => l.tag)).toEqual(["ru", "uk"]);
	});

	it("counts Chinese characters for Japanese once kana are there", () => {
		expect(langsOfWords([...many("東京"), ...many("ひらがな")]).map((l) => l.tag)).toEqual(["ja"]);
		expect(langsOfWords(many("北京")).map((l) => l.tag)).toEqual(["zh"]);
	});

	it("finds nothing in an English vault", () => {
		expect(langsOfWords(many("hello", 10_000))).toEqual([]);
	});
});

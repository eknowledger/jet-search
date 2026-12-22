import { describe, expect, it } from "vitest";
import { correctedTexts, namedFixes, type SearchedPart, searchedFor } from "../src/corrected";

/** The line as it reads, the corrections in **bold**. */
const said = (parts: SearchedPart[]): string => parts.map((p) => (p.fix ? `**${p.text}**` : p.text)).join("");

describe("the Searched for line", () => {
	it("names the corrected word, the words found as typed as typed", () => {
		expect(said(searchedFor("bitchen", [{ word: "bitchen", to: ["kitchen"] }]))).toBe("**kitchen**");
		expect(said(searchedFor("bitchen Tiles", [{ word: "bitchen", to: ["kitchen"] }]))).toBe("**kitchen** Tiles");
		expect(
			said(
				searchedFor("bitchen biles", [
					{ word: "bitchen", to: ["kitchen"] },
					{ word: "biles", to: ["tiles"] },
				]),
			),
		).toBe("**kitchen tiles**");
	});

	it("names up to two corrections of a word, then the rest as a count", () => {
		expect(said(namedFixes(["kitten", "mitten", "witten"], 2))).toBe("**kitten**, **mitten** and 1 more");
		expect(said(namedFixes(["kitten", "mitten"], 2))).toBe("**kitten** and **mitten**");
		expect(said(namedFixes(["kitten", "mitten", "witten"], 3))).toBe("**kitten**, **mitten** and **witten**");
		expect(said(namedFixes(["a", "b", "c", "d", "e"], 3))).toBe("**a**, **b**, **c** and 2 more");
		expect(said(searchedFor("bitten", [{ word: "bitten", to: ["kitten", "mitten", "witten"] }]))).toBe(
			"**kitten**, **mitten** and 1 more",
		);
	});

	it("keeps what is around the word, and a chip's corrected choice goes first", () => {
		expect(said(searchedFor("#bitchen -pommes", [{ word: "bitchen", to: ["kitchen"] }]))).toBe(
			"#**kitchen** -pommes",
		);
		expect(said(searchedFor("tiles", [{ word: "bitchen", to: ["kitchen"] }]))).toBe("**kitchen** tiles");
		expect(said(searchedFor("", [{ word: "bitchen", to: ["kitchen"] }]))).toBe("**kitchen**");
	});
});

describe("the text as names are matched again", () => {
	it("puts each correction in place of the word, the one in most notes first", () => {
		expect(correctedTexts("bitchen tiles", [{ word: "bitchen", to: ["kitchen"] }])).toEqual(["kitchen tiles"]);
		expect(correctedTexts("Bitche", [{ word: "bitche", to: ["kitche"] }])).toEqual(["kitche"]);
		expect(correctedTexts("bitten ", [{ word: "bitten", to: ["kitten", "mitten", "witten"] }])).toEqual([
			"kitten ",
			"mitten ",
			"witten ",
		]);
	});

	it("tries each corrected word once at least, and no more ways than allowed", () => {
		const fixes = [
			{ word: "bitten", to: ["kitten", "mitten", "witten", "sitten"] },
			{ word: "biles", to: ["tiles", "miles", "piles"] },
		];
		const ways = correctedTexts("bitten biles", fixes, 8);
		expect(ways.length).toBeLessThanOrEqual(8);
		expect(ways).toContain("kitten tiles");
		expect(correctedTexts("bitten biles", fixes, 1)).toEqual(["kitten tiles"]);
		// A word corrected only in a chip: the text's names are as typed.
		expect(correctedTexts("tiles", [{ word: "bitchen", to: ["kitchen"] }])).toEqual([]);
	});
});

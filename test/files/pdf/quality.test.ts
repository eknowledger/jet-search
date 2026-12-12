import { describe, expect, it } from "vitest";
import { pageQuality } from "../../../src/files/readers/pdf/quality";

describe("pageQuality", () => {
	it("rates clean text 1 with no flags", () => {
		const text =
			"The lantern by the harbour was lit every evening while the walnut trees swayed in the meadow wind.";
		expect(pageQuality(text, { glyphs: 100, emptyGlyphs: 0 })).toEqual({ q: 1, flags: [] });
	});

	it("rates clean non-Latin text 1", () => {
		expect(pageQuality("Καλημέρα κόσμε, αυτό είναι ένα απλό κείμενο για δοκιμή της ποιότητας").flags).toEqual([]);
		expect(pageQuality("Привет мир, это простой текст для проверки качества страницы").flags).toEqual([]);
	});

	it("flags private-use and replacement soup", () => {
		const soup = Array.from({ length: 40 }, (_, i) => String.fromCharCode(0xe000 + i) + "�").join(" ");
		const r = pageQuality(soup);
		expect(r.flags).toContain("private-or-replacement");
		expect(r.q).toBeLessThan(0.5);
	});

	it("flags unmapped glyphs and guessed mappings from the counters", () => {
		const r = pageQuality("short", { glyphs: 100, emptyGlyphs: 60, guessed: 80 });
		expect(r.flags).toEqual(["unmapped", "guessed-mapping"]);
		expect(r.q).toBe(0.03); // 1 - (0.6 * 1.2 + 0.25)
	});

	it("flags pages set in legacy 8-bit Indic fonts", () => {
		const r = pageQuality("Hkkjr ds lafo/kku esa ;g O;oLFkk", { glyphs: 40, legacyFonts: true });
		expect(r.flags).toContain("legacy-font");
		expect(r.q).toBe(0.4);
	});

	it("flags mixed scripts inside words and accent soup", () => {
		expect(pageQuality("Ñàßé ÿþðø ÆÇÈÉ ÊËÌÍ ÎÏÐÑ ÒÓÔÕ ÖØÙÚ ÛÜÝÞ").flags).toContain("accent-soup");
		expect(pageQuality("aαбв αбγд εжзη θиκл μнξо πрσт υфχц ψщωъ").flags).toContain("mixed-script");
	});
});

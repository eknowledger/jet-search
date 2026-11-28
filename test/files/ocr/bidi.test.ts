import { describe, expect, it } from "vitest";
import { isRtlLine, toLogical } from "../../../src/files/ocr/bidi";

/** What a recogniser that reads left to right prints for a right-to-left line: its characters reversed. */
const visual = (s: string): string => [...s].reverse().join("");

describe("right-to-left OCR lines in reading order", () => {
	it("turns a reversed Arabic line back into its words", () => {
		const line = "مكتبة المدينة الكبيرة";
		expect(toLogical(visual(line))).toBe(line);
	});

	it("turns a reversed Hebrew line back", () => {
		const line = "שלום עולם";
		expect(toLogical(visual(line))).toBe(line);
	});

	it("keeps numbers and Latin words inside the line in their own order", () => {
		// Read on screen right to left: the Arabic words, then 2024, then PDF. Printed left to right by
		// the recogniser, digits and Latin letters come out as they look, the Arabic reversed.
		const printed = `${visual("ملف")} PDF ${visual("سنة")} 2024`;
		expect(toLogical(printed)).toBe(`2024 سنة PDF ملف`);
		expect(toLogical(`${visual("رقم")} 12.5`)).toBe("12.5 رقم");
		expect(toLogical(`${visual("صفحة")} ١٢`)).toBe("١٢ صفحة");
	});

	it("keeps a short vowel mark on its letter", () => {
		// Base letter then its mark, as the recogniser prints them; logically the mark still follows its letter.
		const printed = "بَك"; // ب + fatha, then ك, printed left to right
		expect(toLogical(printed)).toBe("كبَ");
	});

	it("mirrors brackets", () => {
		// On screen the opening bracket of a right-to-left phrase is on its right and looks like ")".
		expect(toLogical(`(${visual("مثال")})`)).toBe("(مثال)");
	});

	it("leaves left-to-right lines as they are", () => {
		for (const s of ["Invoice 2024", "Città", "東京都", "", "  ", "12 34"]) expect(toLogical(s)).toBe(s);
		// one Arabic letter in a Latin line does not make it a right-to-left line
		expect(toLogical("Price 40 ج")).toBe("Price 40 ج");
	});

	it("knows a right-to-left line", () => {
		expect(isRtlLine("مكتبة")).toBe(true);
		expect(isRtlLine("Library ب")).toBe(false);
		expect(isRtlLine("")).toBe(false);
	});
});

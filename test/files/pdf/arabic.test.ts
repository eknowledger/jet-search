import { describe, expect, it } from "vitest";
import { keepReadable, looksReversed, repairArabic } from "../../../src/files/readers/pdf/arabic";

describe("Arabic-script text from a PDF", () => {
	it("turns a lam-alef read backwards at a word's start, after و ف ب ك too", () => {
		expect(repairArabic("حقوق اإلنسان في األمم المتحدة")).toBe("حقوق الإنسان في الأمم المتحدة");
		expect(repairArabic("واألطفال باإلضافة االستعمال")).toBe("والأطفال بالإضافة الاستعمال");
		// Inside a word the swap cannot be told from a real word: left as it is.
		expect(repairArabic("سالم ألم")).toBe("سالم ألم");
	});

	it("joins a word stretched with kashida and spaces", () => {
		expect(repairArabic("حقوق اإلنســ ـ ـ ـــ ـان اليوم")).toBe("حقوق الإنسان اليوم");
		expect(repairArabic("راهبــردی")).toBe("راهبردی");
	});

	it("turns a page given in screen order to reading order, and leaves a page in reading order alone", () => {
		const reading = "ہم گنتی کے لیے اعداد استعمال کرتے ہیں\nیہ کتاب بچوں کے لیے ہے";
		const screen = reading
			.split("\n")
			.map((l) => [...l].reverse().join(""))
			.join("\n");
		expect(looksReversed(screen)).toBe(true);
		expect(looksReversed(reading)).toBe(false);
		expect(repairArabic(screen)).toBe(reading);
		expect(repairArabic(reading)).toBe(reading);
		expect(looksReversed("مكتبة المدينة الكبيرة على الشاطئ")).toBe(false);
	});

	it("keeps Latin text as it is", () => {
		expect(repairArabic("The climate report, page 3")).toBe("The climate report, page 3");
	});
});

describe("a garbled page", () => {
	it("leaves out the words with a glyph that could not be mapped", () => {
		expect(keepReadable("The climate rep�rt was read\nin full today now")).toBe(
			"The climate was read\nin full today now",
		);
	});

	it("gives nothing when most of it is broken, for OCR to read", () => {
		expect(keepReadable("�� و ا�ر �قِ دل � ��")).toBeNull();
		expect(keepReadable("")).toBeNull();
	});
});

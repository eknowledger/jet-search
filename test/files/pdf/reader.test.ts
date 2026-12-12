import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { loadedCidTables } from "../../../src/files/readers/pdf/cid";
import { pdfDate, pdfReader } from "../../../src/files/readers/pdf/reader";
import {
	DEFAULT_LIMITS,
	ReadError,
	type FileReadResult,
	type FileUnit,
	type ReadContext,
	type ReadLimits,
} from "../../../src/files/readers/types";
import { cmap4, trueType } from "./font-builders";
import { lines, makePdf, textPdf, type Obj, type Security } from "./make-pdf";

const ctx = (limits: Partial<ReadLimits> = {}, extra: Partial<ReadContext> = {}): ReadContext => ({
	limits: { ...DEFAULT_LIMITS, ...limits },
	deadline: performance.now() + 10_000,
	ext: "pdf",
	...extra,
});
const read = (bytes: Uint8Array, c: ReadContext = ctx()): FileReadResult => pdfReader.read(bytes, c) as FileReadResult;
const readError = (bytes: Uint8Array, c: ReadContext = ctx()): ReadError => {
	try {
		read(bytes, c);
	} catch (e) {
		if (e instanceof ReadError) return e;
		throw e;
	}
	throw new Error("expected a ReadError");
};

describe("pdf reader: text", () => {
	it("reads one page of text with its label and the document properties", () => {
		const bytes = textPdf([lines("Hello world", "Second line")], {
			objects: {
				9: "<< /Title {{s:Quarterly Notes}} /Author {{s:Hazel Moon}} /CreationDate {{s:D:20240131120000+01'00'}} >>",
			},
			trailer: " /Info 9 0 R",
		});
		const r = read(bytes);
		expect(r.kind).toBe("pdf");
		expect(r.units).toEqual([{ n: 1, label: "page 1", text: "Hello world\nSecond line" }]);
		expect(r.meta).toEqual({
			title: "Quarterly Notes",
			author: "Hazel Moon",
			created: "2024-01-31T12:00:00+01:00",
			count: 1,
		});
		expect(r.flags).toEqual([]);
	});

	it("sniffs the header, also after leading junk", () => {
		const enc = new TextEncoder();
		expect(pdfReader.sniff!(enc.encode("%PDF-1.4\n"))).toBe(true);
		expect(pdfReader.sniff!(enc.encode("junk\n%PDF-1.7\n"))).toBe(true);
		expect(pdfReader.sniff!(enc.encode("PK\u0003\u0004"))).toBe(false);
	});

	it("returns one unit per page, numbered, and streams them in order", () => {
		const bytes = textPdf([lines("alpha page"), lines("beta page"), lines("gamma page")]);
		const seen: FileUnit[] = [];
		const r = read(bytes, ctx({}, { onUnit: (u) => void seen.push(u) }));
		expect(r.units.map((u) => [u.n, u.label, u.text])).toEqual([
			[1, "page 1", "alpha page"],
			[2, "page 2", "beta page"],
			[3, "page 3", "gamma page"],
		]);
		expect(seen).toEqual(r.units);
		expect(r.meta.count).toBe(3);
	});

	it("skips pages without text but keeps the page numbers of the others", () => {
		const r = read(textPdf([lines("first"), "", lines("third")]));
		expect(r.units.map((u) => u.n)).toEqual([1, 3]);
	});

	it("stops when onUnit returns false, and says so", () => {
		const r = read(textPdf([lines("one"), lines("two"), lines("three")]), ctx({}, { onUnit: (u) => u.n < 2 }));
		expect(r.units.map((u) => u.n)).toEqual([1, 2]);
		expect(r.flags).toContain("truncated");
		expect(r.meta.count).toBe(3);
	});

	it("reads a file without a cross-reference table", () => {
		const r = read(textPdf([lines("rebuilt table")], { xref: false }));
		expect(r.units[0]!.text).toBe("rebuilt table");
	});

	it("reads Flate-compressed content", () => {
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: lines("compressed words"), flate: true },
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
			},
		});
		expect(read(bytes).units[0]!.text).toBe("compressed words");
	});

	it("keeps the joined halves of a word broken at a line end next to the text", () => {
		const r = read(textPdf([lines("the ab-", "sorption line")]));
		expect(r.units[0]!.text).toBe("the ab-\nsorption line");
		expect(r.units[0]!.extra).toBe("absorption");
	});

	it("turns PDF dates into ISO dates", () => {
		expect(pdfDate("D:20240131")).toBe("2024-01-31");
		expect(pdfDate("D:20240131120501Z")).toBe("2024-01-31T12:05:01Z");
		expect(pdfDate("D:20240131120501-05'30'")).toBe("2024-01-31T12:05:01-05:30");
		expect(pdfDate("yesterday")).toBe("yesterday");
	});
});

/** A two-byte Identity-H font. With `toUnicode`, codes map through a ToUnicode CMap; without, through the CID tables. */
const cidPdf = (content: string, opts: { toUnicode?: string; ordering?: string }): Uint8Array => {
	const objects: Record<number, Obj> = {
		1: "<< /Type /Catalog /Pages 2 0 R >>",
		2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
		4: { dict: "", data: content },
		6: `<< /Type /Font /Subtype /Type0 /BaseFont /Walnut-Sans /Encoding /Identity-H /DescendantFonts [7 0 R]${opts.toUnicode ? " /ToUnicode 8 0 R" : ""} >>`,
		7: `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Walnut-Sans /CIDSystemInfo << /Registry (Adobe) /Ordering (${opts.ordering ?? "Identity"}) /Supplement 0 >> /DW 1000 >>`,
	};
	if (opts.toUnicode) objects[8] = { dict: "", data: opts.toUnicode };
	return makePdf({ objects });
};

describe("pdf reader: CID fonts", () => {
	it("maps two-byte codes through a ToUnicode CMap", () => {
		const cmap = [
			"/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
			"1 begincodespacerange <0000> <FFFF> endcodespacerange",
			"2 beginbfchar <0001> <65E5> <0002> <672C> endbfchar",
			"1 beginbfrange <0010> <0012> <0041> endbfrange",
			"endcmap end end",
		].join("\n");
		const r = read(
			cidPdf("BT /F1 12 Tf 72 700 Td <00010002> Tj 0 -20 Td <001000110012> Tj ET", { toUnicode: cmap }),
		);
		expect(r.units[0]!.text).toBe("日本\nABC");
	});

	it("loads a character collection table only when a CID font needs it", () => {
		read(textPdf([lines("plain Latin text")]));
		expect(loadedCidTables()).not.toContain("Japan1");
		// Adobe-Japan1: CID 34 is "A", CID 1125 is the first kanji of the JIS level 1 set, CID 7641 is outside the BMP
		const r = read(cidPdf("BT /F1 12 Tf 72 700 Td <002204651DD9> Tj ET", { ordering: "Japan1" }));
		expect(r.units[0]!.text).toBe("A亜\u{28CDD}");
		expect(loadedCidTables()).toContain("Japan1");
		expect(loadedCidTables()).not.toContain("GB1");
	});
});

describe("pdf reader: glyphs a font does not map", () => {
	it("gives no letter of another script for a glyph an Arabic font's map leaves out", () => {
		// a two-byte font whose ToUnicode maps its Arabic letters; codes 0960 and 0B4C are not in it
		const cmap = [
			"begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange",
			"4 beginbfchar <0001> <0628> <0002> <0627> <0003> <062A> <0004> <0643> endbfchar endcmap",
		].join("\n");
		const r = read(cidPdf("BT /F1 12 Tf 300 700 Td <0001096000020B4C00030004> Tj ET", { toUnicode: cmap }));
		expect(r.units[0]!.text).toBe("كتاب");
	});

	it("gives no Latin letter for a code an Arabic simple font's map leaves out", () => {
		const cmap = [
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange",
			"4 beginbfchar <61> <0628> <62> <0627> <63> <062A> <64> <0643> endbfchar endcmap",
		].join("\n");
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: "BT /F1 12 Tf 300 700 Td (aHbcRd) Tj ET" },
				6: "<< /Type /Font /Subtype /TrueType /BaseFont /Hazel-Naskh /Encoding /WinAnsiEncoding /ToUnicode 7 0 R >>",
				7: { dict: "", data: cmap },
			},
		});
		expect(read(bytes).units[0]!.text).toBe("كتاب");
	});
});

describe("pdf reader: a ToUnicode that gives two glyphs one letter", () => {
	it("takes the letter the embedded font gives a glyph when the ToUnicode gives it another glyph's letter", () => {
		// the font program: a-z on glyphs 0x44.., e acute on glyph 0x70. The ToUnicode gives glyph 0x49 (f) e acute too.
		const program = trueType(
			cmap4([
				[0x61, 0x7a, 0x44 - 0x61],
				[0xe9, 0xe9, 0x70 - 0xe9],
			]),
		);
		const cmap = [
			"begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange",
			"5 beginbfchar <0048> <0065> <0049> <00E9> <0057> <0074> <0070> <00E9> <0003> <0020> endbfchar endcmap",
		].join("\n");
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
				4: {
					dict: "",
					data: "BT /F1 12 Tf 72 700 Td <00480049004900480057000300700057007000030049004800480057> Tj ET",
				},
				6: "<< /Type /Font /Subtype /Type0 /BaseFont /Cobalt-Serif /Encoding /Identity-H /DescendantFonts [7 0 R] /ToUnicode 8 0 R >>",
				7: "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Cobalt-Serif /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 /FontDescriptor 9 0 R /CIDToGIDMap /Identity >>",
				8: { dict: "", data: cmap },
				9: "<< /Type /FontDescriptor /FontName /Cobalt-Serif /Flags 32 /FontFile2 10 0 R >>",
				10: { dict: "", data: program },
			},
		});
		expect(read(bytes).units[0]!.text).toBe("effet été feet");
	});
});

describe("pdf reader: encryption with an empty password", () => {
	const kinds: Security["kind"][] = ["rc4-40", "rc4-128", "aes-128", "aes-256"];
	for (const kind of kinds)
		it(`reads ${kind} content and strings`, () => {
			const bytes = textPdf([lines("secret garden", "behind the wall")], {
				security: { kind } as Security,
				objects: { 9: "<< /Title {{s:Atlas of Moonbridge}} >>" },
				trailer: " /Info 9 0 R",
			});
			const r = read(bytes);
			expect(r.units[0]!.text).toBe("secret garden\nbehind the wall");
			expect(r.meta.title).toBe("Atlas of Moonbridge");
			expect(r.flags).toContain("encrypted-open");
		});

	it("refuses a file that needs a password", () => {
		const bytes = textPdf([lines("locked")], { security: { kind: "rc4-128-password" } });
		expect(readError(bytes).code).toBe("encrypted");
	});
});

describe("pdf reader: layout", () => {
	it("reads rotated text along its own direction", () => {
		const r = read(textPdf(["BT /F1 12 Tf 0 1 -1 0 300 100 Tm (hello) Tj 0 1 -1 0 300 150 Tm (there) Tj ET"]));
		expect(r.units[0]!.text).toBe("hello there");
	});

	it("reads a page with /Rotate the same as an upright one", () => {
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /Rotate 90 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: lines("turned page", "second row") },
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
			},
		});
		expect(read(bytes).units[0]!.text).toBe("turned page\nsecond row");
	});

	it("puts right-to-left text drawn in visual order into reading order", () => {
		// a simple font whose codes 0x61.. map to Hebrew letters: shalom drawn left to right as final-mem, vav, lamed, shin
		const cmap = [
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange",
			"4 beginbfchar <61> <05DD> <62> <05D5> <63> <05DC> <64> <05E9> endbfchar endcmap",
		].join("\n");
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: "BT /F1 12 Tf 300 700 Td (abcd) Tj ET" },
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Cobalt-Hebrew /ToUnicode 7 0 R >>",
				7: { dict: "", data: cmap },
			},
		});
		expect(read(bytes).units[0]!.text).toBe("שלום");
	});

	it("reads Arabic letters drawn one by one in screen order between Latin words in reading order", () => {
		// F2: codes a.. = beh, alef, teh, kaf (each its own run, left to right); F1: Latin
		const cmap = [
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange",
			"4 beginbfchar <61> <0628> <62> <0627> <63> <062A> <64> <0643> endbfchar endcmap",
		].join("\n");
		const glyphs = ["a", "b", "c", "d"].map((c, i) => `1 0 0 1 ${200 + 6 * i} 700 Tm (${c}) Tj`).join(" ");
		const content = `BT /F1 10 Tf 1 0 0 1 30 700 Tm (www.cobalt.example) Tj /F2 10 Tf ${glyphs} /F1 10 Tf 1 0 0 1 300 700 Tm (www.hazel.example) Tj ET`;
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: content },
				5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Atlas-Naskh /FirstChar 97 /LastChar 100 /Widths [600 600 600 600] /ToUnicode 7 0 R >>",
				7: { dict: "", data: cmap },
			},
		});
		expect(read(bytes).units[0]!.text).toBe("www.cobalt.example كتاب www.hazel.example");
	});

	it("keeps right-to-left ActualText in its reading order", () => {
		// the span's glyphs say nothing; its ActualText gives the word "kitab" in reading order
		const bytes = textPdf([
			"BT /F1 12 Tf 300 700 Td /Span <</ActualText <FEFF0643062A06270628>>> BDC (abcd) Tj EMC ET",
		]);
		expect(read(bytes).units[0]!.text).toBe("كتاب");
	});

	it("keeps a Hebrew word whole when its vowel mark is drawn over a letter that comes after it", () => {
		// a simple font: codes a.. = shin, qamats, lamed, vav, final mem; letters 500 wide, the mark none
		const cmap = [
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange",
			"5 beginbfchar <61> <05E9> <62> <05B8> <63> <05DC> <64> <05D5> <65> <05DD> endbfchar endcmap",
		].join("\n");
		const page = (content: string): Uint8Array =>
			makePdf({
				objects: {
					1: "<< /Type /Catalog /Pages 2 0 R >>",
					2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
					3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
					4: { dict: "", data: content },
					6: "<< /Type /Font /Subtype /Type1 /BaseFont /Cobalt-Hebrew /FirstChar 97 /LastChar 101 /Widths [500 0 500 500 500] /ToUnicode 7 0 R >>",
					7: { dict: "", data: cmap },
				},
			});
		const at = (x: number, code: string): string => `1 0 0 1 ${x} 700 Tm (${code}) Tj`;
		// drawn left to right: final mem, vav, lamed, then the mark over shin, then shin
		const word = `BT /F1 12 Tf ${at(100, "e")} ${at(106, "d")} ${at(112, "c")} ${at(121, "b")} ${at(118, "a")} ET`;
		expect(read(page(word)).units[0]!.text).toBe("שָלום");
		// the same letters as two words: the space goes before the mark of the second
		const two = `BT /F1 12 Tf ${at(100, "e")} ${at(106, "d")} ${at(112, "c")} ${at(133, "b")} ${at(130, "a")} ET`;
		expect(read(page(two)).units[0]!.text).toBe("שָ לום");
	});

	/** One page in a simple font whose ToUnicode CMap holds `entries` (code to hex UTF-16), drawing `content`. */
	const mappedPdf = (entries: Record<string, string>, content: string): Uint8Array => {
		const pairs = Object.entries(entries).map(([c, u]) => `<${c}> <${u}>`);
		const cmap = [
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange",
			`${pairs.length} beginbfchar ${pairs.join(" ")} endbfchar endcmap`,
		].join("\n");
		return makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: content },
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Cobalt-Naskh /ToUnicode 7 0 R >>",
				7: { dict: "", data: cmap },
			},
		});
	};

	it("reads a right-to-left word whose two halves one array draws right half first", () => {
		// codes a.. = jeem, dal, yeh: "jadid" drawn as its right half, then a jump back left, then its left half
		const font = { "61": "062C", "62": "062F", "63": "06CC", "64": "0645" };
		const bytes = mappedPdf(font, "BT /F1 12 Tf 300 700 Td [(ba) 2000 (bc)] TJ ET");
		expect(read(bytes).units[0]!.text).toBe("جدید");
	});

	it("keeps the punctuation of a right-to-left line placed to its left on the line", () => {
		// codes a.. = beh, alef, teh, kaf; "!" mapped as itself. Two words drawn one after the other towards the left, then "!"
		const font = { "61": "0628", "62": "0627", "63": "062A", "64": "0643", "21": "0021" };
		const content =
			"BT /F1 12 Tf 1 0 0 1 300 700 Tm (abcd) Tj 1 0 0 1 260 700 Tm (aba) Tj 1 0 0 1 230 700 Tm (!) Tj ET";
		expect(read(mappedPdf(font, content)).units[0]!.text).toBe("كتاب باب !");
		// one word, then its colon drawn to its left: the colon ends the line
		const one = "BT /F1 12 Tf 1 0 0 1 300 700 Tm (abcd) Tj 1 0 0 1 294 700 Tm (:) Tj ET";
		expect(read(mappedPdf({ ...font, "3A": "003A" }, one)).units[0]!.text).toBe("كتاب:");
	});

	it("puts an Arabic mark a font gives in its spacing form on its letter, with no space", () => {
		// codes a.. = ain, lam, meem, shadda with fatha in its spacing (isolated) form; drawn left to right
		const font = { "61": "0639", "62": "0644", "63": "0645", "64": "FC60" };
		const content =
			"BT /F1 12 Tf 1 0 0 1 300 700 Tm (c) Tj 1 0 0 1 308 700 Tm (d) Tj 1 0 0 1 306 700 Tm (b) Tj 1 0 0 1 312 700 Tm (a) Tj ET";
		expect(read(mappedPdf(font, content)).units[0]!.text).toBe("عل\u064e\u0651م");
	});

	it("keeps the letters of an Arabic ligature glyph in the order its ToUnicode gives them", () => {
		// codes: a = the ya-ra ligature, b = beh, c = kaf, d = meem, e = the lam-alef ligature, f = seen
		const font = { "61": "064A0631", "62": "0628", "63": "0643", "64": "0645", "65": "06440627", "66": "0633" };
		// "kabir" and "salam" drawn left to right: the ligature is the leftmost glyph of the first, inside the second
		const bytes = mappedPdf(font, "BT /F1 12 Tf 300 700 Td (abc) Tj ET BT /F1 12 Tf 300 680 Td (def) Tj ET");
		expect(read(bytes).units[0]!.text).toBe("كبير\nسلام");
	});

	it("reads a font whose lam-alef entries are written backwards as before", () => {
		// the ToUnicode gives alef then lam for the lam-alef glyph: the font's table is in screen order
		const font = { "61": "0627", "64": "0645", "65": "06230644", "66": "06270644", "67": "0633" };
		const bytes = mappedPdf(font, "BT /F1 12 Tf 300 700 Td (ddea) Tj ET BT /F1 12 Tf 300 680 Td (dfg) Tj ET");
		expect(read(bytes).units[0]!.text).toBe("الأمم\nسلام");
	});
});

describe("pdf reader: flags", () => {
	it("flags a scanned page without a text layer for OCR", () => {
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 7 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: "q 612 0 0 792 0 0 cm /Im1 Do Q" },
				5: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>",
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
				7: {
					dict: "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode",
					data: "x",
				},
				8: { dict: "", data: lines("typed page") },
			},
		});
		const r = read(bytes);
		expect(r.flags).toContain("needs-ocr");
		expect(r.ocrPages).toEqual([1]);
		expect(r.units.map((u) => u.n)).toEqual([2]);
	});

	it("flags a page of glyph soup as garbled and lists it for OCR", () => {
		// an unknown font program with no mapping: codes come out as private-use characters
		const soup = Array.from({ length: 60 }, (_, i) => (0xe000 + i).toString(16).padStart(4, "0")).join("");
		const r = read(cidPdf(`BT /F1 12 Tf 72 700 Td <${soup}> Tj ET`, {}));
		expect(r.flags).toContain("garbled");
		expect(r.ocrPages).toEqual([1]);
	});
});

describe("pdf reader: limits", () => {
	it("refuses input above the size limit", () => {
		expect(readError(textPdf([lines("x")]), ctx({ maxInputBytes: 100 })).code).toBe("limit");
	});

	it("refuses bytes that are not a PDF", () => {
		const junk = new Uint8Array(5000).map((_, i) => (i * 7919) & 255);
		expect(readError(junk).code).toBe("corrupt");
	});

	it("stops a Flate bomb at the decompression limit, quickly", () => {
		const bomb = new Uint8Array(deflateSync(new Uint8Array(64 << 20)));
		const bytes = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R 7 0 R] /Count 2 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents [4 0 R 5 0 R] >>",
				4: { dict: "/Filter /FlateDecode", data: bomb },
				5: { dict: "", data: lines("after the bomb") },
				6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
				7: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 8 0 R >>",
				8: { dict: "/Filter /FlateDecode", data: bomb },
			},
		});
		const t0 = performance.now();
		const r = read(bytes, ctx({ maxInflatedBytes: 1 << 20 }));
		expect(performance.now() - t0).toBeLessThan(budget(2000));
		expect(r.flags).toContain("truncated");
	});

	it("cuts a file cut short and still reads what is there", () => {
		const full = textPdf([lines("first page words"), lines("second page words"), lines("third page words")]);
		const cut = full.subarray(0, Math.floor(full.length * 0.6));
		const r = read(cut);
		expect(r.units[0]!.text).toBe("first page words");
	});

	it("stops at the unit limit and at the character limit", () => {
		const bytes = textPdf(["one", "two", "three", "four", "five"].map((w) => lines(`page ${w}`)));
		const u = read(bytes, ctx({ maxUnits: 2 }));
		expect(u.units.length).toBe(2);
		expect(u.flags).toContain("truncated");
		const c = read(bytes, ctx({ maxOutputChars: 12 }));
		expect(c.units.map((x) => x.text).join("")).toBe("page onepage");
		expect(c.flags).toContain("truncated");
	});

	it("throws timeout when the deadline has passed", () => {
		expect(readError(textPdf([lines("late")]), ctx({}, { deadline: performance.now() - 1 })).code).toBe("timeout");
	});

	it("stops a long page at the deadline", () => {
		const ops = "BT /F1 12 Tf 72 700 Td " + "(word) Tj 1 0 Td ".repeat(400_000) + "ET";
		const bytes = textPdf([ops, lines("never reached")]);
		const t0 = performance.now();
		let r: FileReadResult | null = null;
		let err: ReadError | null = null;
		try {
			r = read(bytes, ctx({}, { deadline: performance.now() + 30 }));
		} catch (e) {
			err = e as ReadError;
		}
		expect(performance.now() - t0).toBeLessThan(budget(1500));
		if (err) expect(err.code).toBe("timeout");
		else expect(r!.flags).toContain("truncated");
	});
});

describe("pdf reader: running headers and footers", () => {
	/** A page with a header at the top, a footer with its page number at the bottom and its own body between. */
	const page = (n: number, body: string): string =>
		[
			"BT /F1 9 Tf 72 760 Td (Moonbridge Atlas Annual Review) Tj ET",
			`BT /F1 12 Tf 72 700 Td (${body}) Tj 0 -16 Td (Cobalt to the ${["north", "east", "south"][n - 1]}) Tj ET`,
			`BT /F1 9 Tf 72 40 Td (Hazel, et al. Page ${n}) Tj ET`,
		].join("\n");

	it("keeps a line repeated at the top or bottom of every page on the first page only", () => {
		const bytes = textPdf([page(1, "harbour lights"), page(2, "copper kettles"), page(3, "silver birches")]);
		expect(read(bytes).units.map((u) => u.text)).toEqual([
			"Moonbridge Atlas Annual Review\nharbour lights\nCobalt to the north\nHazel, et al. Page 1",
			"copper kettles\nCobalt to the east",
			"silver birches\nCobalt to the south",
		]);
	});

	it("keeps a line repeated in the body, and an edge line that moves", () => {
		const moved = (n: number, y: number): string =>
			`BT /F1 12 Tf 72 ${y} Td (Field notes ${n}) Tj ET BT /F1 12 Tf 72 400 Td (Cobalt and Hazel) Tj ET`;
		const bytes = textPdf([moved(1, 760), moved(2, 600), moved(3, 500)]);
		expect(read(bytes).units.map((u) => u.text)).toEqual([
			"Field notes 1\nCobalt and Hazel",
			"Field notes 2\nCobalt and Hazel",
			"Field notes 3\nCobalt and Hazel",
		]);
	});
});

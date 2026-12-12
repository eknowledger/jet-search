import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { parseCMap } from "../../../src/files/readers/pdf/cmap";
import { PdfDoc } from "../../../src/files/readers/pdf/doc";
import { extractPages } from "../../../src/files/readers/pdf/extract";
import { lzw, lzwHitCap } from "../../../src/files/readers/pdf/filters";
import type { PdfDict } from "../../../src/files/readers/pdf/lexer";
import { makePdf, type Obj } from "./make-pdf";

const enc = new TextEncoder();

/** The textbook decoder (a table of byte arrays), as a reference for the fixed-size one. */
const lzwReference = (b: Uint8Array, early: number): number[] => {
	const out: number[] = [];
	let dict: number[][] = [];
	let bits = 9,
		nextCode = 258,
		prev: number[] | null = null,
		buf = 0,
		bc = 0,
		p = 0;
	const reset = (): void => {
		dict = [];
		for (let i = 0; i < 256; i++) dict[i] = [i];
		bits = 9;
		nextCode = 258;
		prev = null;
	};
	reset();
	for (;;) {
		while (bc < bits && p < b.length) {
			buf = (buf << 8) | b[p++]!;
			bc += 8;
		}
		if (bc < bits) break;
		const code = (buf >> (bc - bits)) & ((1 << bits) - 1);
		bc -= bits;
		buf &= (1 << bc) - 1;
		if (code === 256) {
			reset();
			continue;
		}
		if (code === 257) break;
		const known = code < nextCode ? dict[code] : undefined;
		let entry: number[];
		const pv = prev as number[] | null;
		if (known) entry = known;
		else if (pv) entry = pv.concat(pv[0]!);
		else break;
		out.push(...entry);
		if (pv) dict[nextCode++] = pv.concat(entry[0]!);
		prev = entry;
		bits = nextCode + early >= 2048 ? 12 : nextCode + early >= 1024 ? 11 : nextCode + early >= 512 ? 10 : 9;
	}
	return out;
};

/** A PDF LZW encoder (early change 1), to make streams that use the whole table. */
const lzwEncode = (data: Uint8Array): Uint8Array => {
	const out: number[] = [];
	let acc = 0,
		nbits = 0,
		bits = 9;
	const emit = (code: number): void => {
		acc = (acc << bits) | code;
		nbits += bits;
		while (nbits >= 8) {
			out.push((acc >> (nbits - 8)) & 255);
			nbits -= 8;
		}
		acc &= (1 << nbits) - 1;
	};
	let dict = new Map<string, number>();
	let next = 258;
	const reset = (): void => {
		dict = new Map();
		for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i);
		next = 258;
		bits = 9;
	};
	reset();
	emit(256);
	let w = "";
	for (const byte of data) {
		const c = String.fromCharCode(byte);
		if (dict.has(w + c)) {
			w += c;
			continue;
		}
		emit(dict.get(w)!);
		if (next < 4095) {
			dict.set(w + c, next++);
			// the decoder adds each entry one code later, so it sizes its codes by this count
			bits = next >= 2048 ? 12 : next >= 1024 ? 11 : next >= 512 ? 10 : 9;
		} else {
			emit(256);
			reset();
		}
		w = c;
	}
	if (w) emit(dict.get(w)!);
	emit(257);
	if (nbits) out.push((acc << (8 - nbits)) & 255);
	return Uint8Array.from(out);
};

describe("pdf hardening: LZW", () => {
	it("decodes the same bytes as the textbook decoder, on real and on random streams", () => {
		let seed = 7;
		const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
		const text = enc.encode(Array.from({ length: 4000 }, (_, i) => `word${i % 97} line ${i % 13} `).join(""));
		const coded = lzwEncode(text);
		expect(Array.from(lzw(coded, 1))).toEqual(Array.from(text));
		expect(Array.from(lzw(coded, 1))).toEqual(lzwReference(coded, 1));
		for (let k = 0; k < 300; k++) {
			const n = 1 + Math.floor(rnd() * 3000);
			const b = new Uint8Array(n).map(() => (rnd() < 0.5 ? 0 : Math.floor(rnd() * 256)));
			const early = k & 1;
			expect(Array.from(lzw(b, early))).toEqual(lzwReference(b, early));
		}
	});

	it("stops at the output budget and says so", () => {
		const coded = lzwEncode(new Uint8Array(200_000).fill(65));
		const out = lzw(coded, 1, 1000);
		expect(out.length).toBe(1000);
		expect(lzwHitCap()).toBe(true);
		expect(lzw(coded, 1).length).toBe(200_000);
		expect(lzwHitCap()).toBe(false);
	});

	it("keeps a stream that never resets the table fast", () => {
		// 12-bit codes that keep referring to the newest entries: the table must stay at 4,096 codes
		let seed = 3;
		const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
		const b = new Uint8Array(2_000_000).map(() => Math.floor(rnd() * 255));
		const t0 = performance.now();
		lzw(b, 1, 1 << 24);
		expect(performance.now() - t0).toBeLessThan(budget(1500));
	});
});

describe("pdf hardening: structure", () => {
	it("stays linear on a file of streams without a valid length or endstream", () => {
		const parts = [
			"%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n",
		];
		for (let i = 3; i < 20_000; i++) parts.push(`${i} 0 obj << /Length 99999999 >> stream\nxx\n`);
		parts.push("trailer << /Root 1 0 R >>\n");
		const bytes = enc.encode(parts.join(""));
		const t0 = performance.now();
		const doc = new PdfDoc(bytes);
		expect(doc.rebuilt).toBe(true);
		expect(performance.now() - t0).toBeLessThan(budget(2000));
	});

	it("stops rebuilding the object table at the deadline", () => {
		const parts: string[] = ["%PDF-1.7\n"];
		for (let i = 1; i < 50_000; i++) parts.push(`${i} 0 obj << /Kind /Walnut >> endobj\n`);
		const bytes = enc.encode(parts.join(""));
		const doc = new PdfDoc(bytes, { deadline: performance.now() - 1 });
		expect(doc.limited).toBe("time");
		expect(doc.xref.size).toBe(0);
	});
});

const fontsPdf = (fonts: Record<number, Obj>, names: string[]): Uint8Array =>
	makePdf({
		objects: {
			1: "<< /Type /Catalog /Pages 2 0 R >>",
			2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << ${names.map((n, i) => `/${n} ${100 + i} 0 R`).join(" ")} >> >> /Contents 4 0 R >>`,
			4: { dict: "", data: names.map((n, i) => `BT /${n} 12 Tf 72 ${700 - 14 * i} Td (A) Tj ET`).join("\n") },
			...fonts,
		},
	});
const toUnicode = (entries: number): string =>
	`begincmap 1 begincodespacerange <00> <FF> endcodespacerange ${entries} beginbfchar ${Array.from({ length: entries }, (_, i) => `<${(0x41 + i).toString(16)}> <${(0x61 + i).toString(16).padStart(4, "0")}>`).join(" ")} endbfchar endcmap`;

describe("pdf hardening: CMaps and widths", () => {
	it("parses a ToUnicode CMap shared by many fonts once, even past the font cache", () => {
		const names = Array.from({ length: 450 }, (_, i) => `F${i}`);
		const fonts: Record<number, Obj> = { 9: { dict: "", data: toUnicode(8) } };
		names.forEach(
			(_, i) => (fonts[100 + i] = "<< /Type /Font /Subtype /Type1 /BaseFont /Amber /ToUnicode 9 0 R >>"),
		);
		const bytes = fontsPdf(fonts, names);
		const r = extractPages(bytes);
		expect(r.pages[0]!.text.split("\n").length).toBe(450);
		expect(r.pages[0]!.text.startsWith("a")).toBe(true);
		const doc = r.doc;
		expect(doc.uniCache.size).toBe(1);
		expect(doc.cmapLeft).toBe(8e6 - 8);
	});

	it("stops building CMaps when the document budget is spent", () => {
		const fonts: Record<number, Obj> = {};
		for (let i = 0; i < 3; i++) {
			fonts[100 + i] = `<< /Type /Font /Subtype /Type1 /BaseFont /Amber /ToUnicode ${10 + i} 0 R >>`;
			fonts[10 + i] = { dict: "", data: toUnicode(8) };
		}
		const r = extractPages(fontsPdf(fonts, ["F0", "F1", "F2"]), { maxDocCMapEntries: 12 });
		expect(r.doc.cmapLeft).toBeLessThanOrEqual(0);
		expect(r.stats.counts!.cmapBudget).toBe(1);
		// the third font has no map: its code comes out through its encoding
		expect(r.pages[0]!.text.split("\n")).toEqual(["a", "a", "A"]);
	});

	it("stops building width tables when the document budget is spent", () => {
		const w = (n: number): string => `[0 [${Array(n).fill(500).join(" ")}]]`;
		const font = (i: number): string =>
			`<< /Type /Font /Subtype /Type0 /BaseFont /Hazel /Encoding /Identity-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Hazel /DW 1000 /W ${w(300)} /Seed ${i} >>] >>`;
		const bytes = fontsPdf({ 100: font(0), 101: font(1), 102: font(2) }, ["F0", "F1", "F2"]);
		const doc = new PdfDoc(bytes, { maxDocWidths: 500 });
		const res = doc.get(doc.pageList()[0]!.dict.Resources) as PdfDict;
		const sizes = ["F0", "F1", "F2"].map((n) => doc.buildFont(doc.get((res.Font as PdfDict)[n])).w!.size);
		expect(sizes).toEqual([300, 200, 0]);
	});

	it("keeps the ToUnicode entry cap when a range is not made of two codes", () => {
		const parts = ["begincmap 1 beginbfrange /a /b <0041> endbfrange"];
		for (let k = 0; k < 30; k++)
			parts.push(
				`1 beginbfrange <${(k * 0x10000).toString(16).padStart(8, "0")}> <${(k * 0x10000 + 0xffff).toString(16).padStart(8, "0")}> <4E00> endbfrange`,
			);
		const { map } = parseCMap(enc.encode(parts.join("\n")), { maxEntries: 100_000 });
		expect(map.size).toBeLessThanOrEqual(100_000 + 65_536);
	});
});

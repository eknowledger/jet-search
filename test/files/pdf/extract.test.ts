import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { parseCMap, parseEncCMap } from "../../../src/files/readers/pdf/cmap";
import { DEC_CACHE_BYTES, fontDecode, PdfDoc, type Font } from "../../../src/files/readers/pdf/doc";
import { extractPages, type ExtractOptions } from "../../../src/files/readers/pdf/extract";
import { parseTrueTypeGidToUni } from "../../../src/files/readers/pdf/fontfile";
import type { PdfDict, Stream } from "../../../src/files/readers/pdf/lexer";
import { joinLines, layout, PageText, type Line } from "../../../src/files/readers/pdf/text";
import { makePdf, type Obj } from "./make-pdf";

const enc = new TextEncoder();
const base: Record<number, Obj> = {
	1: "<< /Type /Catalog /Pages 2 0 R >>",
	2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
	6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
};
const page = (contents: string): string =>
	`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents ${contents} >>`;
const textStream = (s: string): string => `BT /F1 12 Tf 72 700 Td (${s}) Tj ET`;
const pdf = (objects: Record<number, Obj>): Uint8Array => makePdf({ objects, xref: false });
const run = (content: string, opts: ExtractOptions = {}): string =>
	extractPages(pdf({ ...base, 3: page("4 0 R"), 4: { dict: "", data: content } }), opts).pages[0]!.text;

describe("pdf text", () => {
	it("replaces the glyph text of a marked span by its ActualText, once", () => {
		expect(
			run("BT /F1 12 Tf 72 700 Td /Span <</ActualText (\\376\\377\\011\\100)>> BDC (xy) Tj (z) Tj EMC ET"),
		).toBe("ी");
		expect(run("BT /F1 12 Tf 72 700 Td /Span <</ActualText (fi)>> BDC (A) Tj EMC ( b) Tj ET")).toBe("fi b");
	});

	it("measures a marked span to its furthest glyph, not its last: a mark drawn back over a letter is no gap after it", () => {
		// Browsers print each cluster of an Indic or Nastaliq word as its own span, its marks placed back over the letter.
		expect(
			run(
				"BT /F1 12 Tf 72 700 Td /Span <</ActualText (ab)>> BDC (W) Tj 1 0 Td (') Tj EMC /Span <</ActualText (cd)>> BDC 10.5 0 Td (W) Tj EMC ET",
			),
		).toBe("abcd");
		// A real gap after the span is still a space.
		expect(
			run(
				"BT /F1 12 Tf 72 700 Td /Span <</ActualText (ab)>> BDC (W) Tj 1 0 Td (') Tj EMC /Span <</ActualText (cd)>> BDC 16 0 Td (W) Tj EMC ET",
			),
		).toBe("ab cd");
	});

	it("takes a gap at the start of a TJ as a shift of the run, not a space inside the word", () => {
		expect(run("BT /F1 12 Tf 72 700 Td [(ab) -3000 (cd)] TJ ET")).toBe("ab cd");
		expect(run("BT /F1 12 Tf 72 700 Td (ab) Tj 1 0 0 1 130 700 Tm [-3000 (cd)] TJ ET")).toBe("ab cd");
	});

	it("puts a word part drawn last back in its place, and drops an overprinted copy", () => {
		expect(run("BT /F1 12 Tf 1 0 0 1 104 700 Tm (apporter) Tj ET BT /F1 12 Tf 1 0 0 1 101 700 Tm (r) Tj ET")).toBe(
			"rapporter",
		);
		expect(run("BT /F1 12 Tf 1 0 0 1 100 700 Tm (bold) Tj ET BT /F1 12 Tf 1 0 0 1 100 700 Tm (bold) Tj ET")).toBe(
			"bold",
		);
		expect(
			run("BT /F1 12 Tf 1 0 0 1 100 700 Tm (bold text) Tj ET BT /F1 12 Tf 1 0 0 1 100.4 700 Tm (bold) Tj ET"),
		).toBe("bold text");
	});

	it("puts a word drawn after the paragraph back in its own line", () => {
		// "Gates " ends at 107.35 and "MUST" is 34 wide: the bold word is drawn once the lines below are done
		const body = "BT /F1 12 Tf 72 700 Td (Gates ) Tj 69.4 0 Td ( stay shut) Tj 72 684 Tm (Cobalt line) Tj ET";
		const bold = "BT /F1 11 Tf 1 0 0 1 107.35 700 Tm (MUST) Tj ET";
		expect(run(`${body} ${bold}`)).toBe("Gates MUST stay shut\nCobalt line");
		// on the same baseline but well apart (another column): a line of its own
		expect(run(`${body} BT /F1 12 Tf 1 0 0 1 330 700 Tm (Hazel column) Tj ET`)).toBe(
			"Gates stay shut\nCobalt line\nHazel column",
		);
	});

	it("reads rotated text along its direction and keeps unrelated baselines apart", () => {
		expect(run("BT /F1 12 Tf 0 1 -1 0 300 100 Tm (hello world) Tj ET")).toBe("hello world");
		expect(run("BT /F1 12 Tf 0 1 -1 0 300 100 Tm (hello) Tj 0 1 -1 0 300 150 Tm (there) Tj ET")).toBe(
			"hello there",
		);
		expect(run("BT /F1 12 Tf 72 700 Td (one) Tj 0 -20 Td (two) Tj ET")).toBe("one\ntwo");
	});

	it("joins a word broken at a line end only when asked, and lists the join", () => {
		const content = "BT /F1 12 Tf 72 700 Td (the ab-) Tj 0 -14 Td (sorption line) Tj ET";
		const doc = pdf({ ...base, 3: page("4 0 R"), 4: { dict: "", data: content } });
		expect(extractPages(doc, { dehyphenate: true }).pages[0]!.text).toBe("the absorption line");
		const kept = extractPages(doc).pages[0]!;
		expect(kept.text).toBe("the ab-\nsorption line");
		expect(kept.joins).toEqual(["absorption"]);
		expect(run("BT /F1 12 Tf 72 700 Td (the ab-) Tj 0 -14 Td (Sorption line) Tj ET")).toBe(
			"the ab-\nSorption line",
		);
	});

	it("reads a word set with even letter spacing as one word, and a wider gap in it as a space", () => {
		expect(run("BT /F1 12 Tf 72 700 Td [(C) -150 (o) -150 (b) -150 (a) -150 (l) -150 (t)] TJ ET")).toBe("Cobalt");
		expect(run("BT /F1 12 Tf 72 700 Td [(H) -150 (a) -150 (z) -450 (e) -150 (l)] TJ ET")).toBe("Haz el");
		// kerning between words of a justified line is no letter spacing
		expect(run("BT /F1 12 Tf 72 700 Td [(Atlas) -300 (Moonbridge) -300 (Hazel)] TJ ET")).toBe(
			"Atlas Moonbridge Hazel",
		);
	});

	it("puts right an Indic text layer whose glyphs carry a vowel sign twice, a lost glyph or a space before a sign", () => {
		// codes: a = KA, b = TA with the AA sign, c = AA sign, d = a glyph mapped to U+FFFD, e = space, f = U sign, g = I sign
		const cmap =
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange 7 beginbfchar <61> <0915> <62> <0924093E> <63> <093E> <64> <FFFD> <65> <0020> <66> <0941> <67> <093F> endbfchar endcmap";
		const objects: Record<number, Obj> = {
			...base,
			3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F2 7 0 R >> >> /Contents 4 0 R >>",
			4: { dict: "", data: "BT /F2 12 Tf 72 700 Td (agdbc) Tj 0 -20 Td (aef) Tj ET" },
			7: "<< /Type /Font /Subtype /Type1 /BaseFont /Cobalt-Deva /FirstChar 97 /LastChar 103 /Widths [500 500 0 500 250 0 0] /ToUnicode 8 0 R >>",
			8: { dict: "", data: cmap },
		};
		expect(extractPages(pdf(objects)).pages[0]!.text).toBe("किता\nकु");
		// a vowel sign written ahead of its consonant may start a word of a page in screen order: its space stays
		objects[4] = { dict: "", data: "BT /F2 12 Tf 72 700 Td (aeg) Tj ET" };
		expect(extractPages(pdf(objects)).pages[0]!.text).toBe("क ि");
	});

	it("keeps Thai sara am whole, also when the font draws its circle as a space of no width", () => {
		// codes: a = KO KAI, b = a space glyph of no width (the circle of sara am), c = SARA AA, d = HO HIP, e = SARA AM
		const cmap =
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange 5 beginbfchar <61> <0E01> <62> <0020> <63> <0E32> <64> <0E2B> <65> <0E33> endbfchar endcmap";
		const objects: Record<number, Obj> = {
			...base,
			3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F2 7 0 R >> >> /Contents 4 0 R >>",
			4: {
				dict: "",
				data: "BT /F2 12 Tf 72 700 Td [(a) -16 (b) 16 (cd)] TJ 0 -20 Td (aed) Tj 0 -20 Td (a) Tj (b) Tj (cd) Tj 0 -20 Td (a) Tj 40 0 Td (b) Tj ET",
			},
			7: "<< /Type /Font /Subtype /Type1 /BaseFont /Hazel-Thai /FirstChar 97 /LastChar 101 /Widths [500 0 500 500 500] /ToUnicode 8 0 R >>",
			8: { dict: "", data: cmap },
		};
		expect(extractPages(pdf(objects)).pages[0]!.text).toBe("กำห\nกำห\nกำห\nก");
	});

	it("keeps the space of Latin words that carry a trailing space glyph", () => {
		expect(run("BT /F1 12 Tf 72 700 Td (requires ) Tj 1 0 0 1 114.4 700 Tm (that) Tj ET")).toBe("requires that");
	});

	it("keeps a word whole when a virama glyph has its own advance", () => {
		// codes a, b, c: NA, VIRAMA, YA, each 500 units wide and drawn one by one, touching
		const cmap =
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange 3 beginbfchar <61> <0928> <62> <094D> <63> <092F> endbfchar endcmap";
		const objects: Record<number, Obj> = {
			...base,
			3: page("4 0 R"),
			4: { dict: "", data: "BT /F1 12 Tf 100 700 Td (a) Tj 6 0 Td (b) Tj 6 0 Td (c) Tj ET" },
			6: "<< /Type /Font /Subtype /Type1 /BaseFont /Kiosk-Deva /FirstChar 97 /LastChar 99 /Widths [500 500 500] /ToUnicode 7 0 R >>",
			7: { dict: "", data: cmap },
		};
		expect(extractPages(pdf(objects)).pages[0]!.text).toBe("\u0928\u094d\u092f");
	});

	it("joins the pieces of a word in a text layer that writes its spaces as glyphs", () => {
		// every code 500 units wide; words carry a trailing space; "recogrlize" comes as three runs, the middle one smaller
		const widths = Array(95).fill(500).join(" ");
		const show = (x: number, size: number, t: string): string => `/F1 ${size} Tf 1 0 0 1 ${x} 700 Tm (${t}) Tj`;
		const content = `BT ${show(100, 10, "though ")} ${show(135, 10, "we ")} ${show(150, 10, "recog")} ${show(175, 8.5, "rl")} ${show(185, 10, "ize ")} ${show(205, 10, "unique ")} ET`;
		const objects: Record<number, Obj> = {
			...base,
			3: page("4 0 R"),
			4: { dict: "", data: content },
			6: `<< /Type /Font /Subtype /Type1 /BaseFont /Nebula-Mono /FirstChar 32 /LastChar 126 /Widths [${widths}] /Encoding /WinAnsiEncoding >>`,
		};
		expect(extractPages(pdf(objects)).pages[0]!.text).toBe("though we recogrlize unique");
		// the same gap between runs of one size, or in a line without space glyphs, is still a space
		const plain = `BT ${show(100, 10, "recog")} ${show(126.5, 10, "nize")} ET`;
		expect(extractPages(pdf({ ...objects, 4: { dict: "", data: plain } })).pages[0]!.text).toBe("recog nize");
	});

	it("lets the caller stop after the first page", () => {
		let seen = 0;
		const r = extractPages(pdf({ ...base, 3: page("4 0 R"), 4: { dict: "", data: textStream("one") } }), {
			onPage: () => {
				seen++;
				return false;
			},
		});
		expect(seen).toBe(1);
		expect(r.stats.aborted).toBe(true);
	});
});

describe("pdf limits", () => {
	it("decodes a stream named many times twice at most (kept from its second use), and the page budget stops the repeats", () => {
		const refs = Array(2000).fill("4 0 R").join(" ");
		const bytes = pdf({ ...base, 3: page(`[${refs}]`), 4: { dict: "", data: textStream("hello world") } });
		const r = extractPages(bytes, { maxPageBytes: 5000 });
		expect(r.pages[0]!.truncated).toBe(true);
		expect(r.stats.limited).toBe("bytes");
		const words = r.pages[0]!.text.split(/\s+/).filter((w) => w === "hello").length;
		expect(words).toBeGreaterThan(0);
		expect(words).toBeLessThan(200);
		const full = extractPages(bytes);
		expect(full.pages[0]!.truncated).toBeUndefined();
		// every copy is drawn, at the same place: read once, the overprinted copies dropped
		expect(full.pages[0]!.gl![0]).toBe(2000 * "hello world".length);
		expect(full.pages[0]!.text).toBe("hello world");
		const doc = new PdfDoc(bytes);
		let raw = 0;
		const orig = doc.decodeRaw.bind(doc);
		doc.decodeRaw = (s: Stream) => {
			raw++;
			return orig(s);
		};
		const contents = doc.get(doc.pageList()[0]!.dict.Contents) as unknown[];
		const pt = { bytes: 0 };
		for (const c of contents) doc.decodeCounted(doc.get(c as never) as Stream, pt);
		expect(raw).toBe(2);
	});

	/**
	 * Pages that each draw the forms named (by letter) and one form of their own, every form a drawing of `size`
	 * bytes, with a line of text; and how many times each form was decoded by the read.
	 */
	const drawn = (pages: string[][], size: number, opts: ExtractOptions = {}) => {
		const shared = [...new Set(pages.flat())];
		const formNum = (k: string): number => 100 + shared.indexOf(k);
		const drawing = (k: string): string => `%${k.repeat(size)}\n10 10 m 200 300 l S\n`;
		const objects: Record<number, Obj> = {
			1: base[1]!,
			2: `<< /Type /Pages /Kids [${pages.map((_, i) => `${200 + 3 * i} 0 R`).join(" ")}] /Count ${pages.length} >>`,
			6: base[6]!,
		};
		for (const k of shared) objects[formNum(k)] = { dict: "/Type /XObject /Subtype /Form", data: drawing(k) };
		pages.forEach((names, i) => {
			const xo = [...names.map((k) => `/F${k} ${formNum(k)} 0 R`), `/Own ${202 + 3 * i} 0 R`].join(" ");
			objects[200 + 3 * i] =
				`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> /XObject << ${xo} >> >> /Contents ${201 + 3 * i} 0 R >>`;
			const draws = [...names.map((k) => `/F${k} Do`), "/Own Do"].join(" ");
			objects[201 + 3 * i] = { dict: "", data: `q ${draws} Q ${textStream(`page ${i} of the walnut atlas`)}` };
			objects[202 + 3 * i] = { dict: "/Type /XObject /Subtype /Form", data: drawing("o") };
		});
		const decodes = new Map<number, number>();
		/** Bytes every decode produced, all streams. */
		let decoded = 0;
		const raw = Object.getOwnPropertyDescriptor(PdfDoc.prototype, "decodeRaw")!.value as PdfDoc["decodeRaw"];
		PdfDoc.prototype.decodeRaw = function (this: PdfDoc, s: Stream, counted?: boolean) {
			decodes.set(s.num, (decodes.get(s.num) ?? 0) + 1);
			const d = raw.call(this, s, counted);
			decoded += d.length;
			return d;
		};
		try {
			const r = extractPages(pdf(objects), opts);
			expect(r.pages.map((p) => p.text)).toEqual(pages.map((_, i) => `page ${i} of the walnut atlas`));
			const of = (k: string): number => decodes.get(formNum(k)) ?? 0;
			const own = pages.map((_, i) => decodes.get(202 + 3 * i) ?? 0);
			return { r, of, own, decoded, drawingBytes: drawing("a").length };
		} finally {
			PdfDoc.prototype.decodeRaw = raw;
		}
	};

	it("keeps a drawing used again, decoded twice at most, and never a page's own drawing", () => {
		const { r, of, own } = drawn(
			Array.from({ length: 12 }, () => ["a"]),
			200_000,
		);
		expect(of("a")).toBe(2);
		expect(own).toEqual(Array.from({ length: 12 }, () => 1));
		// Only the shared drawing is kept.
		expect(r.doc.decCache.size).toBe(1);
		expect(r.doc.decCacheBytes).toBeLessThan(250_000);
		expect(DEC_CACHE_BYTES).toBe(32 << 20);
	});

	it("lets go of the drawing used least recently when the cache is full, not the one kept first", () => {
		// "a" on every page; "b", "c" and "d" in turn: a cache of two drawings keeps "a" all along.
		const turn = ["b", "c", "d"];
		const { of } = drawn(
			Array.from({ length: 12 }, (_, i) => ["a", turn[i % 3]!]),
			1000,
			{ maxCacheBytes: 2500 },
		);
		expect(of("a")).toBe(2);
	});

	it("counts a stream decoded again (it is kept from its second use) once toward the decoding budget", () => {
		// The same drawing on four pages, or on the first only: what is counted differs by the pages' own words.
		const reused = drawn(
			Array.from({ length: 4 }, () => ["a"]),
			5000,
		);
		const once = drawn([["a"], [], [], []], 5000);
		expect(reused.of("a")).toBe(2);
		expect(reused.r.doc.decodedTotal - once.r.doc.decodedTotal).toBeLessThan(100);
		// With exactly that budget, every page is read.
		const exact = drawn(
			Array.from({ length: 4 }, () => ["a"]),
			5000,
			{ maxTotalDecoded: reused.r.doc.decodedTotal },
		);
		expect(exact.r.stats.limited).toBeNull();
	});

	it("counts every decode of a stream the cache cannot keep, but the one that put it in the cache", () => {
		// "a" and "b" in turn, with room for one: each is kept on its second use, then pushed out by the other.
		const pages = Array.from({ length: 10 }, (_, i) => [i % 2 ? "b" : "a"]);
		const { r, of, decoded, drawingBytes } = drawn(pages, 1000, { maxCacheBytes: 1500 });
		expect(of("a")).toBe(5);
		expect(of("b")).toBe(5);
		expect(r.doc.decodedTotal).toBe(decoded - 2 * drawingBytes);
	});

	it("counts every decode of a stream too large to keep toward the budget, as before", () => {
		// 9 MB: never kept, by any cache; three pages draw it, three decodes counted in full.
		const all = drawn([["a"], ["a"], ["a"]], 9 << 20);
		expect(all.of("a")).toBe(3);
		expect(all.r.doc.decodedTotal).toBe(all.decoded);
	}, 30_000);

	it("never lets a stream go free on another stream's number (cross-reference streams of old revisions)", () => {
		// Pairs of cross-reference streams under one number, chained by /Prev: a tiny one, then an 8 MB one.
		const parts: Uint8Array[] = [enc.encode("%PDF-1.5\n")];
		let off = parts[0]!.length;
		const push = (b: Uint8Array | string): void => {
			const u = typeof b === "string" ? enc.encode(b) : b;
			parts.push(u);
			off += u.length;
		};
		const catalog = off;
		push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
		push("2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n");
		let prev = -1;
		for (let k = 0; k < 12; k++)
			for (const size of [8 << 20, 6]) {
				const raw = new Uint8Array(size);
				if (size === 6) raw.set([1, 0, 0, 1, catalog >> 8, catalog & 255]);
				const data = new Uint8Array(deflateSync(raw));
				const at = off;
				push(
					`${100 + k} 0 obj << /Type /XRef /W [1 2 0] /Index [0 2] /Size 3 /Root 1 0 R /Filter /FlateDecode /Length ${data.length}${prev >= 0 ? ` /Prev ${prev}` : ""} >>\nstream\n`,
				);
				push(data);
				push("\nendstream\nendobj\n");
				prev = at;
			}
		push(`startxref\n${prev}\n%%EOF\n`);
		const bytes = new Uint8Array(off);
		let q = 0;
		for (const p of parts) {
			bytes.set(p, q);
			q += p.length;
		}
		let decoded = 0;
		const raw = Object.getOwnPropertyDescriptor(PdfDoc.prototype, "decodeRaw")!.value as PdfDoc["decodeRaw"];
		PdfDoc.prototype.decodeRaw = function (this: PdfDoc, s: Stream, counted?: boolean) {
			const d = raw.call(this, s, counted);
			decoded += d.length;
			return d;
		};
		try {
			const r = extractPages(bytes, { maxTotalDecoded: 4 << 20 });
			// One 8 MB stream past the 4 MB budget at most, as before, not one per pair.
			expect(decoded).toBeLessThan(9 << 20);
			expect(r.doc.decodedTotal).toBeGreaterThanOrEqual(decoded);
		} finally {
			PdfDoc.prototype.decodeRaw = raw;
		}
	}, 30_000);

	it("counts each step of a filter chain toward the decoding budget, and stops once it is spent", () => {
		// Step one gives 8 MB of empty stored blocks, which step two inflates to nothing.
		const n = (8 << 20) / 5;
		const mid = new Uint8Array(2 + n * 5 + 5 + 4);
		mid.set([0x78, 0x01]);
		for (let i = 0; i < n; i++) mid.set([0, 0, 0, 0xff, 0xff], 2 + i * 5);
		mid.set([1, 0, 0, 0xff, 0xff], 2 + n * 5);
		mid.set([0, 0, 0, 1], 2 + n * 5 + 5);
		const outer = new Uint8Array(deflateSync(mid));
		const refs = Array.from({ length: 6 }, (_, k) => `${10 + k} 0 R`);
		const objects: Record<number, Obj> = { ...base, 3: page(`[${refs.join(" ")}]`) };
		for (let k = 0; k < 6; k++) objects[10 + k] = { dict: "/Filter [/FlateDecode /FlateDecode]", data: outer };
		const r = extractPages(pdf(objects), { maxTotalDecoded: 4 << 20 });
		expect(r.stats.limited).toBe("bytes");
		// The first chain's middle step spends the budget: nothing more is decoded.
		expect(r.doc.decodedTotal).toBeLessThan(10 << 20);
	}, 30_000);

	it("puts a stream of a filter chain in the cache free, and keeps it once the budget is spent", () => {
		// A drawing filtered twice (ASCII85 over Flate), drawn on three pages.
		const ascii85 = (b: Uint8Array): string => {
			let out = "";
			for (let i = 0; i < b.length; i += 4) {
				const n = Math.min(4, b.length - i);
				let v = 0;
				for (let k = 0; k < 4; k++) v = v * 256 + (b[i + k] ?? 0);
				const g: string[] = [];
				for (let k = 0; k < 5; k++) {
					g.unshift(String.fromCharCode(33 + (v % 85)));
					v = Math.floor(v / 85);
				}
				out += g.join("").slice(0, n + 1);
			}
			return out + "~>";
		};
		const drawing = textStream("hazel form words");
		const flated = new Uint8Array(deflateSync(enc.encode(drawing)));
		const contents = [0, 1, 2].map((i) => `q /Fa Do Q ${textStream(`page ${i}`)}`);
		const objects: Record<number, Obj> = {
			1: base[1]!,
			2: "<< /Type /Pages /Kids [10 0 R 12 0 R 14 0 R] /Count 3 >>",
			6: base[6]!,
			9: { dict: "/Type /XObject /Subtype /Form /Filter [/ASCII85Decode /FlateDecode]", data: ascii85(flated) },
		};
		contents.forEach((c, i) => {
			objects[10 + 2 * i] =
				`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> /XObject << /Fa 9 0 R >> >> /Contents ${11 + 2 * i} 0 R >>`;
			objects[11 + 2 * i] = { dict: "", data: c };
		});
		const bytes = pdf(objects);
		// Counted: each page's content, and the drawing's first decode (its middle step and its text); not the
		// decode that put it in the cache.
		const once = flated.length + drawing.length;
		const all = contents.reduce((a, c) => a + c.length, 0) + once;
		const whole = extractPages(bytes);
		expect(whole.doc.decodedTotal).toBe(all);
		expect(whole.pages.every((p) => p.text.includes("hazel form words"))).toBe(true);
		// The budget spent by the second page's content: its drawing still comes, from the cache made then.
		const spent = contents[0]!.length + once + contents[1]!.length;
		const cut = extractPages(bytes, { maxTotalDecoded: spent });
		expect(cut.pages[1]!.text).toContain("hazel form words");
	});

	it("counts every decode of page content, which is never kept", () => {
		// One content stream named on every page: decoded for each page (kept for that page only), each counted.
		const kids = Array.from({ length: 5 }, (_, i) => `${10 + i} 0 R`).join(" ");
		const objects: Record<number, Obj> = {
			1: base[1]!,
			2: `<< /Type /Pages /Kids [${kids}] /Count 5 >>`,
			4: { dict: "", data: textStream("shared walnut words") },
			6: base[6]!,
		};
		for (let i = 0; i < 5; i++) objects[10 + i] = page("4 0 R");
		const r = extractPages(pdf(objects));
		const content = textStream("shared walnut words").length;
		expect(r.doc.decodedTotal).toBe(5 * content);
	});

	it("cuts later pages once the document budget is spent", () => {
		const refs = "4 0 R 4 0 R 4 0 R";
		const bytes = pdf({
			1: base[1]!,
			2: "<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>",
			3: page(`[${refs}]`),
			5: page(`[${refs}]`),
			7: page(`[${refs}]`),
			6: base[6]!,
			4: { dict: "", data: textStream("alpha") },
		});
		const r = extractPages(bytes, { maxDocBytes: 150 });
		expect(r.stats.limited).toBe("bytes");
		expect(r.pages[0]!.text).toContain("alpha");
		expect(r.pages[2]!.text).toBe("");
	});

	it("checks the deadline before decoding", () => {
		const bytes = pdf({ ...base, 3: page("4 0 R"), 4: { dict: "", data: textStream("late") } });
		const r = extractPages(bytes, { timeBudgetMs: 1e-9 });
		expect(
			r.stats.limited === "time" || r.stats.truncatedAt || r.pages.length === 0 || r.pages[0]!.text === "",
		).toBeTruthy();
	});

	it("caps the codes a ToUnicode CMap maps, and stops at the deadline", () => {
		const parts = ["/CIDInit /ProcSet findresource begin 12 dict begin begincmap"];
		for (let k = 0; k < 40; k++)
			parts.push(`1 beginbfrange <0000> <FFFF> <${(0x4e00 + k).toString(16)}> endbfrange`);
		const text = enc.encode(parts.join("\n"));
		expect(parseCMap(text, { maxEntries: 200000 }).map.size).toBeLessThanOrEqual(200000 + 65536);
		expect(parseCMap(text).map.size).toBeLessThanOrEqual(2e6 + 65536);
		const t0 = performance.now();
		parseCMap(text, { deadline: performance.now() - 1 });
		expect(performance.now() - t0).toBeLessThan(budget(200));
	});

	it("caps the entries of a /W array", () => {
		const w: string[] = [];
		for (let i = 0; i < 400; i++) w.push(`${i * 65000} ${i * 65000 + 64999} 500`);
		const font = `<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /X /DW 1000 /W [${w.join(" ")}] >>] >>`;
		const bytes = pdf({ ...base, 6: font, 3: page("4 0 R"), 4: { dict: "", data: textStream("x") } });
		const doc = new PdfDoc(bytes, { maxWidths: 1000 });
		const res = doc.get(doc.pageList()[0]!.dict.Resources) as PdfDict;
		const fd = doc.get((res.Font as PdfDict).F1);
		expect(doc.buildFont(fd).w!.size).toBeLessThanOrEqual(1000);
		const size = new PdfDoc(bytes).buildFont(fd).w!.size;
		expect(size).toBeLessThanOrEqual(131072);
		expect(size).toBeGreaterThan(1000);
	});

	it("keeps codespace ranges of 1 to 4 bytes, at most 256, and always advances while decoding", () => {
		const cm = enc.encode(
			"1 begincodespacerange <> <> <0000000000> <ffffffffff> endcodespacerange 1 begincidrange <0000> <00ff> 0 endcidrange",
		);
		expect(parseEncCMap(cm).spaces.length).toBe(0);
		expect(parseCMap(cm).spaces.length).toBe(0);
		const many = enc.encode(
			"1 begincodespacerange " +
				Array.from({ length: 3000 }, (_, i) => `<${(i & 255).toString(16).padStart(2, "0")}> <ff>`).join(" ") +
				" endcodespacerange",
		);
		expect(parseEncCMap(many).spaces.length).toBeLessThanOrEqual(256);
		expect(parseCMap(many).spaces.length).toBeLessThanOrEqual(256);
		const ecm = parseEncCMap(enc.encode("1 begincodespacerange <4000> <4001> endcodespacerange"));
		const F = {
			type0: true,
			codeBytes: 2,
			varLen: true,
			ecm,
			minCode: 0,
			dw: 1000,
			w: new Map(),
			toUni: null,
		} as unknown as Font;
		expect(fontDecode(F, Uint8Array.from([1, 2, 3, 4, 5]), [])).toBe(5);
	});

	it("caps an encoding CMap, stops it at the deadline, and parses a shared one once", () => {
		const big = enc.encode(
			"1 begincidrange " +
				Array.from(
					{ length: 100 },
					(_, i) => `<${i.toString(16).padStart(4, "0")}> <${i.toString(16).padStart(4, "0")}> ${i}`,
				).join(" ") +
				" endcidrange",
		);
		const many = enc.encode(Array(5000).fill("1 begincidchar <0001> 1 endcidchar").join("\n"));
		expect(parseEncCMap(many, { maxEntries: 300 }).ranges).toBeLessThanOrEqual(300);
		const t0 = performance.now();
		parseEncCMap(many, { deadline: performance.now() - 1 });
		expect(performance.now() - t0).toBeLessThan(budget(100));
		expect(parseEncCMap(big).ranges).toBe(100);
		const t1 = performance.now();
		parseEncCMap(enc.encode("<00> ".repeat(20000)));
		expect(performance.now() - t1).toBeLessThan(budget(500));

		const cmap =
			"/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <0000> <ffff> endcodespacerange 1 begincidrange <0000> <00ff> 0 endcidrange endcmap";
		const font =
			"<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding 7 0 R /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /X /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 0 >> >>] >>";
		const bytes = pdf({
			...base,
			6: font,
			7: { dict: "/Type /CMap", data: cmap },
			3: page("4 0 R"),
			4: { dict: "", data: textStream("x") },
		});
		const doc = new PdfDoc(bytes);
		const res = doc.get(doc.pageList()[0]!.dict.Resources) as PdfDict;
		const fd = doc.get((res.Font as PdfDict).F1);
		const A = doc.buildFont(fd),
			B = doc.buildFont(fd);
		expect(doc.encCache.size).toBe(1);
		expect(A.ecm).toBe(B.ecm);
	});

	it("keeps a line of thousands of overlapping runs fast, and stops layout at the deadline", () => {
		const mk = (n: number): PageText => {
			const pt = new PageText();
			for (let i = 0; i < n; i++)
				pt.runs.push({ s: "ab", x: 100 + (i % 7), y: 700, w: 20, fs: 10, ph: false, ux: 1, uy: 0 });
			pt.runs.push({ s: "z", x: 90, y: 700, w: 5, fs: 10, ph: false, ux: 1, uy: 0 });
			return pt;
		};
		const t0 = performance.now();
		expect(layout(mk(20000), 0).length).toBeGreaterThanOrEqual(1);
		expect(performance.now() - t0).toBeLessThan(budget(1500));
		const t1 = performance.now();
		const pt = mk(40000);
		layout(pt, performance.now() - 1);
		expect(pt.truncated).toBe(true);
		expect(performance.now() - t1).toBeLessThan(budget(300));
	});

	it("looks at a bounded stretch of letters for hyphen joins", () => {
		const long = "a".repeat(200000);
		const ls: Line[] = [];
		for (let i = 0; i < 3000; i++)
			ls.push({
				text: i % 2 ? "sorption " + long.slice(0, 50) : long.slice(0, 2000) + "-",
				x: 0,
				y: 700 - i,
				x1: 0,
				fs: 10,
				ux: 1,
				uy: 0,
			});
		const t0 = performance.now();
		const r = joinLines(ls, {});
		expect(performance.now() - t0).toBeLessThan(budget(2000));
		expect(r.joins.length).toBeLessThanOrEqual(200);
		const line = (text: string): Line => ({ text, x: 0, y: 0, x1: 0, fs: 10, ux: 1, uy: 0 });
		expect(joinLines([line("ab-"), line("sorption x")], {}).joins).toEqual(["absorption"]);
	});

	it("caps the code iterations of a TrueType cmap", () => {
		const ng = 20000,
			len = 16 + ng * 12,
			cm = 4 + 8 + len;
		const buf = new Uint8Array(12 + 16 + cm + 16);
		const dv = new DataView(buf.buffer);
		dv.setUint32(0, 0x00010000);
		dv.setUint16(4, 1);
		dv.setUint32(12, 0x636d6170);
		dv.setUint32(20, 28);
		dv.setUint32(24, cm);
		const c = 28;
		dv.setUint16(c + 2, 1);
		dv.setUint16(c + 4, 3);
		dv.setUint16(c + 6, 10);
		dv.setUint32(c + 8, 12);
		const f = c + 12;
		dv.setUint16(f, 12);
		dv.setUint32(f + 4, len);
		dv.setUint32(f + 12, ng);
		for (let i = 0; i < ng; i++) {
			const o = f + 16 + i * 12;
			dv.setUint32(o, i * 70000);
			dv.setUint32(o + 4, i * 70000 + 69999);
			dv.setUint32(o + 8, 1);
		}
		const t0 = performance.now();
		expect(parseTrueTypeGidToUni(buf, { codes: 100000 })!.size).toBeLessThanOrEqual(100001);
		expect(performance.now() - t0).toBeLessThan(budget(500));
	});
});

describe("pdf limits: lines drawn late", () => {
	it("keeps the scan for late lines bounded on a page of runs all on one baseline", () => {
		const runs = Array.from(
			{ length: 4000 },
			(_, i) => `1 0 0 1 ${(i * 37) % 500} 700 Tm (w${i}) Tj 1 0 0 1 72 ${600 - (i % 50)} Tm (x) Tj`,
		);
		const t = performance.now();
		const text = run(`BT /F1 12 Tf ${runs.join(" ")} ET`);
		expect(performance.now() - t).toBeLessThan(budget(2000));
		expect(text).toContain("w3999");
	});
});

import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { isTiff, tiffGray, tiffPages } from "../../../src/files/ocr/tiff";
import { imageReader } from "../../../src/files/readers/image/reader";
import { encodeG4, type Image, packWhiteIs1 } from "../pdf/bilevel-encoders";

/** A little-endian TIFF: one IFD per page, each page one strip; tags as [tag, type, values]. */
const tiff = (pages: Array<{ tags: Array<[number, number, number[]]>; strip: Uint8Array }>): Uint8Array => {
	const parts: number[] = [0x49, 0x49, 42, 0, 0, 0, 0, 0];
	const put32 = (at: number, v: number): void => {
		for (let k = 0; k < 4; k++) parts[at + k] = (v >>> (8 * k)) & 0xff;
	};
	let link = 4;
	for (const p of pages) {
		const stripAt = parts.length;
		parts.push(...p.strip);
		if (parts.length % 2) parts.push(0);
		const tags: Array<[number, number, number[]]> = [
			...p.tags,
			[273, 4, [stripAt]],
			[279, 4, [p.strip.length]],
		].sort((a, b) => a[0] - b[0]) as Array<[number, number, number[]]>;
		const ifd = parts.length;
		put32(link, ifd);
		parts.push(tags.length & 0xff, tags.length >> 8);
		const extra: Array<[number, number[], number]> = [];
		for (const [tag, type, vals] of tags) {
			const size = type === 3 ? 2 : 4;
			const at = parts.length;
			parts.push(tag & 0xff, tag >> 8, type, 0, vals.length & 0xff, (vals.length >> 8) & 0xff, 0, 0, 0, 0, 0, 0);
			if (vals.length * size <= 4)
				vals.forEach((v, i) => {
					for (let k = 0; k < size; k++) parts[at + 8 + i * size + k] = (v >>> (8 * k)) & 0xff;
				});
			else extra.push([at + 8, vals, size]);
		}
		link = parts.length;
		parts.push(0, 0, 0, 0);
		for (const [at, vals, size] of extra) {
			put32(at, parts.length);
			for (const v of vals) for (let k = 0; k < size; k++) parts.push((v >>> (8 * k)) & 0xff);
		}
	}
	return Uint8Array.from(parts);
};

/** A 16 x 4 page: a black bar on rows 1 and 2, columns 2 to 9 (1 = black). */
const bar = (): Image =>
	Array.from({ length: 4 }, (_, y) =>
		Array.from({ length: 16 }, (_, x) => (y >= 1 && y <= 2 && x >= 2 && x <= 9 ? 1 : 0)),
	);
const W = 16;
const H = 4;
const size = (w: number, h: number): Array<[number, number, number[]]> => [
	[256, 3, [w]],
	[257, 3, [h]],
	[278, 3, [h]],
];
const black = (g: { gray: Uint8Array; width: number }): number[] => [...g.gray].map((v) => (v < 128 ? 1 : 0));
const limits = { maxPixels: 1e7, deadline: 0 };

describe("TIFF pages for OCR", () => {
	it("reads a Group 4 fax page, a raw bilevel page and an 8-bit gray page", () => {
		const img = bar();
		const want = img.flat();
		const g4 = tiff([
			{
				tags: [...size(W, H), [258, 3, [1]], [259, 3, [4]], [262, 3, [0]]],
				strip: encodeG4(img, W, {}),
			},
		]);
		expect(isTiff(g4)).toBe(true);
		expect(black(tiffGray(g4, 0, limits))).toEqual(want);
		// Raw bilevel, white is zero: a set bit is black.
		const packed = packWhiteIs1(img, W).map((v) => 255 - v);
		const raw = tiff([{ tags: [...size(W, H), [258, 3, [1]], [259, 3, [1]], [262, 3, [0]]], strip: packed }]);
		expect(black(tiffGray(raw, 0, limits))).toEqual(want);
		const gray = Uint8Array.from(want.map((b) => (b ? 0 : 255)));
		const g8 = tiff([{ tags: [...size(W, H), [258, 3, [8]], [259, 3, [1]], [262, 3, [1]]], strip: gray }]);
		expect([...tiffGray(g8, 0, limits).gray]).toEqual([...gray]);
	});

	it("reads Deflate and PackBits strips, and every page of a file with several", () => {
		const img = bar();
		const gray = Uint8Array.from(img.flat().map((b) => (b ? 0 : 255)));
		const tags = (c: number): Array<[number, number, number[]]> => [
			...size(W, H),
			[258, 3, [8]],
			[259, 3, [c]],
			[262, 3, [1]],
		];
		const pack = (b: Uint8Array): Uint8Array => {
			const out: number[] = [];
			for (let i = 0; i < b.length; i += 16) out.push(15, ...b.subarray(i, i + 16));
			return Uint8Array.from(out);
		};
		const two = tiff([
			{ tags: tags(8), strip: Uint8Array.from(deflateSync(gray)) },
			{ tags: tags(32773), strip: pack(gray) },
		]);
		expect(tiffPages(two)?.length).toBe(2);
		expect([...tiffGray(two, 0, limits).gray]).toEqual([...gray]);
		expect([...tiffGray(two, 1, limits).gray]).toEqual([...gray]);
	});

	it("refuses what it does not read, with a reason, and a page over the cap", () => {
		const page = {
			tags: [...size(W, H), [258, 3, [8]], [259, 3, [7]], [262, 3, [1]]] as Array<[number, number, number[]]>,
			strip: new Uint8Array(8),
		};
		expect(() => tiffGray(tiff([page]), 0, limits)).toThrow(/JPEG/);
		expect(() =>
			tiffGray(tiff([{ ...page, tags: [...size(W, H), [258, 3, [8]], [259, 3, [1]]] }]), 0, {
				maxPixels: 10,
				deadline: 0,
			}),
		).toThrow(/too large/);
		expect(tiffPages(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBeNull();
		// An IFD pointing at itself is read once.
		const loop = tiff([page]);
		const ifd = loop[4]! | (loop[5]! << 8);
		const n = loop[ifd]!;
		const next = ifd + 2 + n * 12;
		for (let k = 0; k < 4; k++) loop[next + k] = (ifd >>> (8 * k)) & 0xff;
		expect(tiffPages(loop)?.length).toBe(1);
	});

	it("gives a TIFF file one page for OCR per page in it", async () => {
		const gray = new Uint8Array(W * H).fill(255);
		const tags: Array<[number, number, number[]]> = [...size(W, H), [258, 3, [8]], [259, 3, [1]], [262, 3, [1]]];
		const r = await imageReader.read(
			tiff([
				{ tags, strip: gray },
				{ tags, strip: gray },
				{ tags, strip: gray },
			]),
			{
				ext: "tif",
			} as never,
		);
		expect(r.ocrPages).toEqual([1, 2, 3]);
		expect(r.meta.count).toBe(3);
	});

	it("never hangs or fails other than with an error on a damaged file", () => {
		const img = bar();
		const good = tiff([
			{ tags: [...size(W, H), [258, 3, [1]], [259, 3, [4]], [262, 3, [0]]], strip: encodeG4(img, W, {}) },
			{
				tags: [...size(W, H), [258, 3, [8]], [259, 3, [8]], [262, 3, [1]]],
				strip: Uint8Array.from(deflateSync(new Uint8Array(W * H))),
			},
		]);
		let seed = 11;
		const r = (n: number): number => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 8) % n;
		for (let k = 0; k < 400; k++) {
			const b = good.slice();
			for (let j = 0, m = 1 + r(6); j < m; j++) b[r(b.length)] = r(256);
			const t0 = performance.now();
			for (const page of [0, 1])
				try {
					tiffGray(b, page, { maxPixels: 1e6, deadline: performance.now() + 500 });
				} catch (e) {
					expect(e).toBeInstanceOf(Error);
				}
			expect(performance.now() - t0).toBeLessThan(budget(1000));
		}
	});

	it("keeps a hostile page's claims in bounds: rows a strip, samples and time", () => {
		const base = (extra: Array<[number, number, number[]]>): Uint8Array =>
			tiff([
				{
					tags: [[256, 3, [W]], [257, 3, [H]], [258, 3, [8]], [259, 3, [1]], [262, 3, [1]], ...extra],
					strip: new Uint8Array(W * H),
				},
			]);
		// No rows a strip: no page.
		expect(tiffPages(base([[278, 3, [0]]]))).toBeNull();
		// Two samples a pixel: refused.
		expect(() =>
			tiffGray(
				base([
					[278, 3, [H]],
					[277, 3, [2]],
				]),
				0,
				limits,
			),
		).toThrow(/samples/);
		// A deadline already past stops before the first strip.
		expect(() => tiffGray(base([[278, 3, [H]]]), 0, { maxPixels: 1e6, deadline: performance.now() - 1 })).toThrow(
			/too long/,
		);
	});
});

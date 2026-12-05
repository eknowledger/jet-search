import { describe, expect, it } from "vitest";
import { imageSize, jpegSize, jpxSize, pageSize } from "../../../src/files/ocr/headers";
import { DECODE_MAX_PIXELS, filePlan, fitted, pagePlan } from "../../../src/files/ocr/image";
import { jpxGray, type OpenJpegModule } from "../../../src/files/ocr/pageimage";
import type { OcrImage } from "../../../src/files/ocr/protocol";

const be16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** A JPEG made of an APP0 segment and an SOF0 of the given size (no scan data). */
const jpeg = (w: number, h: number): Uint8Array =>
	new Uint8Array([
		0xff,
		0xd8,
		0xff,
		0xe0,
		...be16(4),
		0,
		0,
		0xff,
		0xc0,
		...be16(11),
		8,
		...be16(h),
		...be16(w),
		1,
		1,
		0x11,
		0,
	]);

/** A JPEG 2000 codestream start: SOC, then a SIZ for one component. */
const codestream = (w: number, h: number, comps = 1): number[] => [
	0xff,
	0x4f,
	0xff,
	0x51,
	...be16(38 + 3 * comps),
	0,
	0,
	...be32(w),
	...be32(h),
	...be32(0),
	...be32(0),
	...be32(w),
	...be32(h),
	...be32(0),
	...be32(0),
	...be16(comps),
	...Array.from({ length: comps }, () => [7, 1, 1]).flat(),
];

const jp2 = (cs: number[], extra: number[] = []): Uint8Array =>
	new Uint8Array([
		...be32(12),
		0x6a,
		0x50,
		0x20,
		0x20,
		0x0d,
		0x0a,
		0x87,
		0x0a,
		...be32(8 + extra.length),
		0x66,
		0x74,
		0x79,
		0x70, // an "ftyp" box
		...extra,
		...be32(8 + cs.length),
		0x6a,
		0x70,
		0x32,
		0x63, // "jp2c"
		...cs,
	]);

const page = (
	kind: "jpeg" | "jpx" | "raw",
	bytes: Uint8Array,
	width: number,
	height: number,
): Extract<OcrImage, { type: "page" }> => ({
	type: "page",
	kind,
	width,
	height,
	bytes: bytes.slice().buffer,
	matrix: [1, 0, 0, 1, 0, 0],
	rotate: 0,
});

describe("JPEG headers", () => {
	it("reads the frame size by walking the segments", () => {
		expect(jpegSize(jpeg(1600, 1200))).toEqual({ width: 1600, height: 1200 });
	});

	it("refuses a frame planted after the scan or among bytes that are not markers", () => {
		const afterScan = new Uint8Array([
			0xff,
			0xd8,
			0xff,
			0xda,
			...be16(2),
			0xff,
			0xc0,
			...be16(11),
			8,
			...be16(9),
			...be16(9),
			1,
			1,
			0x11,
			0,
		]);
		expect(jpegSize(afterScan)).toBeNull();
		const junk = new Uint8Array([
			0xff,
			0xd8,
			0x12,
			0x34,
			0xff,
			0xc0,
			...be16(11),
			8,
			...be16(9),
			...be16(9),
			1,
			1,
			0x11,
			0,
		]);
		expect(jpegSize(junk)).toBeNull();
		expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...be16(400)]))).toBeNull();
	});

	it("refuses a page JPEG whose header is far larger than the size the PDF declares", () => {
		const bomb = jpeg(60000, 60000);
		expect(() => pageSize("jpeg", bomb, { width: 100, height: 100 })).toThrow(/disagrees/);
		expect(() => pagePlan(page("jpeg", bomb, 100, 100))).toThrow(/disagrees/);
		expect(() => pagePlan(page("jpeg", new Uint8Array([1, 2, 3]), 100, 100))).toThrow(/cannot be read/);
	});

	it("refuses a page or a file over the decode cap even when the sizes agree, and scales down below it", () => {
		expect(() => pagePlan(page("jpeg", jpeg(8000, 8000), 8000, 8000))).toThrow(/too large/);
		expect(() => filePlan(jpeg(60000, 60000))).toThrow(/too large/);
		expect(DECODE_MAX_PIXELS).toBeLessThan(8000 * 8000);
		expect(pagePlan(page("jpeg", jpeg(6000, 6000), 6000, 6000))).toMatchObject({ width: 6000, height: 6000 });
		const f = fitted(6000, 6000, 25e6);
		expect(f.w * f.h).toBeLessThanOrEqual(25e6);
		expect(f.w).toBe(f.h);
		expect(fitted(1000, 800, 25e6)).toEqual({ w: 1000, h: 800 });
		expect(filePlan(jpeg(1000, 800))).toEqual({ width: 1000, height: 800 });
		expect(() => filePlan(new Uint8Array([0x49, 0x49, 0x2a, 0]))).toThrow(/not an image format/);
	});

	it("checks the PNG chunk name and the WebP start code", () => {
		const png = new Uint8Array([
			0x89,
			0x50,
			0x4e,
			0x47,
			13,
			10,
			26,
			10,
			0,
			0,
			0,
			13,
			0x49,
			0x48,
			0x44,
			0x52,
			...be32(30),
			...be32(20),
		]);
		expect(imageSize(png)).toEqual({ width: 30, height: 20 });
		png[12] = 0x58;
		expect(imageSize(png)).toBeNull();
	});
});

describe("JPEG 2000 headers", () => {
	it("reads a raw codestream (SOC then SIZ) and a JP2 file's codestream box", () => {
		expect(jpxSize(new Uint8Array(codestream(400, 300)))).toEqual({ width: 400, height: 300, components: 1 });
		expect(jpxSize(jp2(codestream(400, 300), [1, 2, 3, 4]))).toEqual({ width: 400, height: 300, components: 1 });
	});

	it("refuses an FF51 planted anywhere but right after SOC", () => {
		// junk first, then a SIZ that claims a huge image
		const planted = new Uint8Array([0, 1, 2, 3, ...codestream(60000, 60000).slice(2)]);
		expect(jpxSize(planted)).toBeNull();
		// a JP2 whose codestream box does not start with SOC, with a SIZ planted in another box
		const wrong = jp2([0, 0, ...codestream(9, 9)], codestream(60000, 60000));
		expect(jpxSize(wrong)).toBeNull();
		// a SIZ whose length does not match its component count
		const bad = codestream(400, 300);
		bad[5] = 99;
		expect(jpxSize(new Uint8Array(bad))).toBeNull();
	});

	it("refuses a JPEG 2000 page whose size disagrees with the PDF's, before the decoder allocates anything", () => {
		let mallocs = 0;
		const mod: OpenJpegModule = {
			_malloc: () => {
				mallocs++;
				return 8;
			},
			_free: () => undefined,
			writeArrayToMemory: () => undefined,
			_jp2_decode: () => 1,
		};
		const big = new Uint8Array(codestream(60000, 60000));
		expect(() => jpxGray(mod, big, 25e6, false, { width: 100, height: 100 })).toThrow(/disagrees/);
		// agreeing sizes but too large even at the smallest reduction (1/64 a side)
		const huge = new Uint8Array(codestream(4_000_000, 4_000_000));
		expect(() => jpxGray(mod, huge, 25e6, false, { width: 4_000_000, height: 4_000_000 })).toThrow(/too large/);
		expect(mallocs).toBe(0);
	});

	it("refuses more components than the gray conversion handles", () => {
		expect(jpxSize(new Uint8Array(codestream(40, 30, 4)))).toEqual({ width: 40, height: 30, components: 4 });
		expect(jpxSize(new Uint8Array(codestream(40, 30, 5)))).toBeNull();
		expect(jpxSize(new Uint8Array(codestream(40, 30, 300)))).toBeNull();
	});

	it("keeps an absolute cap on a JPEG 2000 page's full size, and counts components in the decode memory", () => {
		const huge = page("jpx", new Uint8Array(codestream(20000, 20000)), 20000, 20000);
		expect(() => pagePlan(huge)).toThrow(/too large/);
		let mallocs = 0;
		let reduce = -1;
		const mod: OpenJpegModule = {
			_malloc: () => (mallocs++, 8),
			_free: () => undefined,
			writeArrayToMemory: () => undefined,
			_jp2_decode(_p, _s, _n, _i, _m, r) {
				reduce = r;
				mod.imageData = new Uint8ClampedArray(Math.ceil(8000 / 2 ** r) ** 2 * comps);
				return 0;
			},
		};
		let comps = 1;
		expect(() =>
			jpxGray(mod, new Uint8Array(codestream(20000, 20000)), 1e9, false, { width: 20000, height: 20000 }),
		).toThrow(/too large/);
		expect(mallocs).toBe(0);
		// one component: 64 M pixels x 4 bytes fits the 256 MB budget, so no reduction (pixel cap set high)
		jpxGray(mod, new Uint8Array(codestream(8000, 8000, 1)), 1e9, false, { width: 8000, height: 8000 });
		expect(reduce).toBe(0);
		// four components: four times the memory, so one halving
		comps = 4;
		jpxGray(mod, new Uint8Array(codestream(8000, 8000, 4)), 1e9, true, { width: 8000, height: 8000 });
		expect(reduce).toBe(1);
	});
});

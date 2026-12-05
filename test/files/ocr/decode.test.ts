import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resample } from "../../../src/files/ocr/resample";
import { makeDecoder } from "../../../src/files/ocr/image";

/** A bitmap of RGBA pixels, which says when it is closed. */
class FakeBitmap {
	closed = false;
	constructor(
		readonly width: number,
		readonly height: number,
		readonly data: Uint8ClampedArray,
	) {}
	close(): void {
		this.closed = true;
	}
}

/**
 * A 2D canvas: white fills, bitmaps drawn at their own size (source over, as the browser does), pixels read
 * back. Each read's row count is noted.
 */
class FakeCanvas {
	static reads: number[] = [];
	private px: Uint8ClampedArray;
	constructor(
		public width: number,
		public height: number,
	) {
		this.px = new Uint8ClampedArray(width * height * 4);
	}
	getContext() {
		const W = this.width;
		const px = this.px;
		return {
			fillStyle: "",
			fillRect: (x: number, y: number, w: number, h: number) => {
				for (let j = y; j < y + h; j++) px.fill(255, (j * W + x) * 4, (j * W + x + w) * 4);
			},
			drawImage: (bmp: FakeBitmap, ...a: number[]) => {
				const [sx, sy, sw, sh, dx, dy] = a.length === 2 ? [0, 0, bmp.width, bmp.height, a[0]!, a[1]!] : a;
				if (a.length === 8) expect([a[6], a[7]]).toEqual([sw, sh]);
				for (let j = 0; j < sh!; j++)
					for (let i = 0; i < sw!; i++) {
						const s = ((sy! + j) * bmp.width + sx! + i) * 4;
						const t = ((dy! + j) * W + dx! + i) * 4;
						const al = bmp.data[s + 3]! / 255;
						for (let k = 0; k < 3; k++)
							px[t + k] = Math.round(bmp.data[s + k]! * al + px[t + k]! * (1 - al));
						px[t + 3] = 255;
					}
			},
			getImageData: (x: number, y: number, w: number, h: number) => {
				FakeCanvas.reads.push(h);
				const data = new Uint8ClampedArray(w * h * 4);
				for (let j = 0; j < h; j++)
					data.set(px.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4);
				return { data, width: w, height: h };
			},
		};
	}
}

const noise = (n: number): Uint8ClampedArray =>
	Uint8ClampedArray.from({ length: n }, (_, i) => (i % 4 === 3 ? 255 : (i * 2654435761) >>> 24));
const made: FakeBitmap[] = [];

beforeEach(() => {
	made.length = 0;
	FakeCanvas.reads = [];
	vi.stubGlobal("OffscreenCanvas", FakeCanvas);
	vi.stubGlobal(
		"ImageData",
		class {
			constructor(
				readonly data: Uint8ClampedArray,
				readonly width: number,
				readonly height: number,
			) {}
		},
	);
	vi.stubGlobal(
		"createImageBitmap",
		async (src: { data: Uint8ClampedArray; width: number; height: number }, o?: object) => {
			expect(o && "resizeWidth" in o).toBeFalsy();
			const b = new FakeBitmap(src.width, src.height, src.data);
			made.push(b);
			return b;
		},
	);
});
afterEach(() => vi.unstubAllGlobals());

const pixels = (width: number, height: number, data = noise(width * height * 4)) => ({
	type: "pixels" as const,
	width,
	height,
	channels: 4 as const,
	data: data.buffer as ArrayBuffer,
});

describe("decoding a picture for OCR", () => {
	it("reads a picture under the cap as it is, and lets go of its bitmap once read", async () => {
		const img = pixels(30, 20);
		const src = new Uint8ClampedArray(img.data.slice(0));
		const d = await makeDecoder(async () => null)(img, 1000, Infinity);
		expect([d.width, d.height]).toEqual([30, 20]);
		expect(d.rgba().data).toEqual(src);
		expect(made[0]?.closed).toBe(true);
		// a scaled copy, by Jet's box filter, from the pixels read
		expect([...(await d.scaled(10, 5))]).toEqual([...resample({ data: src, width: 30, height: 20 }, 10, 5)]);
	});

	it("scales a picture over the cap down as its rows are read, a band at a time, never by the browser", async () => {
		const img = pixels(40, 600);
		const src = new Uint8ClampedArray(img.data.slice(0));
		const d = await makeDecoder(async () => null)(img, 6000, Infinity);
		expect(d.width * d.height).toBeLessThanOrEqual(6000);
		const rgba = d.rgba();
		expect(rgba.data).toEqual(resample({ data: src, width: 40, height: 600 }, d.width, d.height));
		// bands of at most 256 rows, every row once
		expect(FakeCanvas.reads).toEqual([256, 256, 88]);
		expect(made[0]?.closed).toBe(true);
	});

	it("makes the checker's copy from the bitmap in bands, and reads the whole picture only when asked", async () => {
		const img = pixels(40, 600);
		const src = new Uint8ClampedArray(img.data.slice(0));
		const d = await makeDecoder(async () => null)(img, 1e6, Infinity);
		expect([...(await d.scaled(8, 120))]).toEqual([...resample({ data: src, width: 40, height: 600 }, 8, 120)]);
		expect(FakeCanvas.reads).toEqual([256, 256, 88]);
		expect(made[0]?.closed).toBe(false);
		// PP-OCR asks for the picture: read whole, once, and then its copies come from it
		expect(d.rgba().data).toEqual(src);
		await d.scaled(20, 300);
		expect(FakeCanvas.reads).toEqual([256, 256, 88, 600]);
		expect(made[0]?.closed).toBe(true);
	});

	it("makes the size asked next in the same pass, the same pixels as alone, and finds it when asked", async () => {
		const img = pixels(120, 600);
		const src = new Uint8ClampedArray(img.data.slice(0));
		const d = await makeDecoder(async () => null)(img, 1e6, Infinity);
		const small = [...(await d.scaled(20, 100, { w: 40, h: 200 }))];
		expect(FakeCanvas.reads).toEqual([256, 256, 88]);
		const large = [...(await d.scaled(40, 200))];
		// no second read of the picture
		expect(FakeCanvas.reads).toEqual([256, 256, 88]);
		const whole = { data: src, width: 120, height: 600 };
		expect(small).toEqual([...resample(whole, 20, 100)]);
		expect(large).toEqual([...resample(whole, 40, 200)]);
	});

	it("keeps no copy a pass that failed half-way wrote over", async () => {
		const img = pixels(30, 600);
		const src = new Uint8ClampedArray(img.data.slice(0));
		const d = await makeDecoder(async () => null)(img, 1e6, Infinity);
		await d.scaled(15, 300);
		// the next pass fails at its second band
		const read = FakeCanvas.prototype.getContext;
		let bands = 0;
		FakeCanvas.prototype.getContext = function (this: FakeCanvas) {
			const ctx = read.call(this);
			const get = ctx.getImageData;
			ctx.getImageData = (...a: [number, number, number, number]) => {
				if (++bands === 2) throw new Error("lost the canvas");
				return get(...a);
			};
			return ctx;
		};
		await expect(d.scaled(10, 200)).rejects.toThrow("lost the canvas");
		FakeCanvas.prototype.getContext = read;
		// the size made before is made again, not taken from arrays the failed pass wrote into
		expect([...(await d.scaled(15, 300))]).toEqual([...resample({ data: src, width: 30, height: 600 }, 15, 300)]);
	});

	it("reads a picture with transparency as on white paper, whole or in bands", async () => {
		// opaque black on the left half, fully transparent black on the right
		const data = new Uint8ClampedArray(20 * 300 * 4);
		for (let i = 0; i < 20 * 300; i++) data[i * 4 + 3] = i % 20 < 10 ? 255 : 0;
		const decode = makeDecoder(async () => null);
		const half = (d: ArrayLike<number>, w: number): number[] => [d[0]!, d[(w - 1) * 4]!];
		const banded = await decode(pixels(20, 300, data.slice()), 1e6, Infinity);
		expect(half(await banded.scaled(10, 150), 10)).toEqual([0, 255]);
		banded.close();
		const whole = await decode(pixels(20, 300, data.slice()), 1e6, Infinity);
		expect(half(whole.rgba().data, 20)).toEqual([0, 255]);
	});

	it("turns a page the PDF rotates by moving its pixels, never on a canvas", async () => {
		// a 3 x 2 gray page, 1 2 3 / 4 5 6, which the PDF turns a quarter clockwise
		const page = {
			type: "page" as const,
			kind: "raw" as const,
			width: 3,
			height: 2,
			bpc: 8,
			bytes: Uint8Array.from([1, 2, 3, 4, 5, 6]).buffer as ArrayBuffer,
			matrix: [1, 0, 0, 1, 0, 0],
			rotate: 90,
		};
		const d = await makeDecoder(async () => null)(page, 1e6, Infinity);
		expect([d.width, d.height]).toEqual([2, 3]);
		const gray = (px: ArrayLike<number>): number[] => Array.from({ length: px.length / 4 }, (_, i) => px[i * 4]!);
		expect(gray(d.rgba().data)).toEqual([4, 1, 5, 2, 6, 3]);
		expect(gray(await d.scaled(2, 3))).toEqual([4, 1, 5, 2, 6, 3]);
		d.close();
		expect(made[0]?.closed).toBe(true);
	});

	it("decodes one picture at a time: the next only once the last is closed, its copies in the same arrays", async () => {
		const decode = makeDecoder(async () => null);
		const first = await decode(pixels(30, 20), 1000, Infinity);
		await expect(decode(pixels(30, 20), 1000, Infinity)).rejects.toThrow(/still open/);
		const kept = [...(await first.scaled(10, 5))];
		first.close();
		const second = await decode(pixels(30, 20, new Uint8ClampedArray(30 * 20 * 4).fill(255)), 1000, Infinity);
		expect([...(await second.scaled(10, 5))]).not.toEqual(kept);
		second.close();
		// closing the first again does not free the decoder while the second is open
		const third = await decode(pixels(2, 2), 1000, Infinity);
		first.close();
		await expect(decode(pixels(2, 2), 1000, Infinity)).rejects.toThrow(/still open/);
		third.close();
		// a picture that fails to decode leaves the decoder free
		await expect(decode({ type: "encoded", bytes: new ArrayBuffer(4) }, 1000, Infinity)).rejects.toThrow();
		(await decode(pixels(2, 2), 1000, Infinity)).close();
	});

	it("scales a turned page from its bitmap before it is read, and keeps only its upright pixels after", async () => {
		// a 40 x 600 gray page the PDF turns a quarter clockwise: 600 x 40 upright
		const gray = Uint8Array.from({ length: 40 * 600 }, (_, i) => (i * 37) % 256);
		const page = {
			type: "page" as const,
			kind: "raw" as const,
			width: 40,
			height: 600,
			bpc: 8,
			bytes: gray.buffer as ArrayBuffer,
			matrix: [1, 0, 0, 1, 0, 0],
			rotate: 90,
		};
		const d = await makeDecoder(async () => null)(page, 1e6, Infinity);
		expect([d.width, d.height]).toEqual([600, 40]);
		const before = [...(await d.scaled(150, 10))];
		expect(made[0]?.closed).toBe(false);
		const rgba = d.rgba();
		expect(rgba.data.length).toBe(600 * 40 * 4);
		expect(made[0]?.closed).toBe(true);
		// upright: the page's left column, read from its bottom, is the top row
		expect(rgba.data[0]).toBe(gray[599 * 40]);
		expect(before).toEqual([...resample(rgba, 150, 10)]);
		// from the upright pixels now, alike
		expect([...(await d.scaled(150, 20))]).toEqual([...resample(rgba, 150, 20)]);
		d.close();
	});

	it("gives a turned page the same copies before and after it is read, in all eight placements", async () => {
		// 41 x 603: neither side a whole number of blocks, so the left-out edges must match
		const gray = Uint8Array.from({ length: 41 * 603 }, (_, i) => (i * 97 + (i >> 5) * 13) % 256);
		for (const matrix of [
			[1, 0, 0, 1, 0, 0],
			[-1, 0, 0, 1, 0, 0],
		])
			for (const rotate of [0, 90, 180, 270]) {
				const page = {
					type: "page" as const,
					kind: "raw" as const,
					width: 41,
					height: 603,
					bpc: 8,
					bytes: gray.slice().buffer as ArrayBuffer,
					matrix,
					rotate,
				};
				const decode = makeDecoder(async () => null);
				const sizeOf = (d: { width: number; height: number }) => ({
					w: Math.floor(d.width / 4.3),
					h: Math.floor(d.height / 4.3),
				});
				const early = await decode(page, 1e6, Infinity);
				const s = sizeOf(early);
				// a size and the next, made in one pass from the bitmap
				const next = { w: Math.floor(early.width / 2.2), h: Math.floor(early.height / 2.2) };
				const before = [...(await early.scaled(s.w, s.h, next))];
				const beforeNext = [...(await early.scaled(next.w, next.h))];
				early.close();
				const late = await decode(page, 1e6, Infinity);
				late.rgba();
				const after = [...(await late.scaled(s.w, s.h))];
				const afterNext = [...(await late.scaled(next.w, next.h))];
				late.close();
				const worst = (a: number[], b: number[]): number =>
					a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i]!)), 0);
				// the same pixels for flips and half turns; within a level for quarter turns (the cubic's axes
				// are summed in the other order)
				const allowed = rotate % 180 ? 1 : 0;
				expect(worst(before, after), `${matrix} ${rotate}`).toBeLessThanOrEqual(allowed);
				expect(worst(beforeNext, afterNext), `${matrix} ${rotate} next`).toBeLessThanOrEqual(allowed);
			}
	});

	it("makes each scaled copy in the decoder's own arrays: the same size twice is scaled once", async () => {
		const decode = makeDecoder(async () => null);
		const d = await decode(pixels(30, 20), 1000, Infinity);
		const a = await d.scaled(10, 5);
		expect(await d.scaled(10, 5)).toBe(a);
		d.close();
		const e = await decode(pixels(30, 20), 1000, Infinity);
		expect((await e.scaled(10, 5)).buffer).toBe(a.buffer);
	});
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boxScale } from "../../../src/files/ocr/downscale";
import { makeDecoder } from "../../../src/files/ocr/image";

/** A bitmap of RGBA pixels, which says when it is closed and whether it was asked to resize. */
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

/** A 2D canvas that draws a bitmap at an offset (no scaling) and reads its pixels back, as on white. */
class FakeCanvas {
	static reads: number[] = [];
	private drawn: { bmp: FakeBitmap; dy: number } | null = null;
	constructor(
		public width: number,
		public height: number,
	) {}
	getContext() {
		return {
			fillStyle: "",
			fillRect: () => undefined,
			drawImage: (bmp: FakeBitmap, dx: number, dy: number) => {
				expect(dx).toBe(0);
				this.drawn = { bmp, dy };
			},
			getImageData: (x: number, y: number, w: number, h: number) => {
				const { bmp, dy } = this.drawn!;
				FakeCanvas.reads.push(h);
				const top = y - dy;
				return { data: bmp.data.slice(top * bmp.width * 4, (top + h) * bmp.width * 4), width: w, height: h };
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

const pixels = (width: number, height: number) => ({
	type: "pixels" as const,
	width,
	height,
	channels: 4 as const,
	data: noise(width * height * 4).buffer as ArrayBuffer,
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
		expect([...(await d.scaled(10, 5))]).toEqual([...boxScale({ data: src, width: 30, height: 20 }, 10, 5)]);
	});

	it("scales a picture over the cap down as its rows are read, a band at a time, never by the browser", async () => {
		const img = pixels(40, 600);
		const src = new Uint8ClampedArray(img.data.slice(0));
		const d = await makeDecoder(async () => null)(img, 6000, Infinity);
		expect(d.width * d.height).toBeLessThanOrEqual(6000);
		const rgba = d.rgba();
		expect(rgba.data).toEqual(boxScale({ data: src, width: 40, height: 600 }, d.width, d.height));
		// bands of at most 256 rows, every row once
		expect(FakeCanvas.reads).toEqual([256, 256, 88]);
		expect(made[0]?.closed).toBe(true);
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

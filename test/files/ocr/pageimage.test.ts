import { describe, expect, it } from "vitest";
import { jpxSize } from "../../../src/files/ocr/headers";
import { fromScanImage, jpxGray, type OpenJpegModule, rawGray, upright } from "../../../src/files/ocr/pageimage";

describe("page images: upright", () => {
	it("leaves a plain placement as it is", () => {
		expect(upright(100, 200, [612, 0, 0, 792, 0, 0], 0)).toEqual({
			m: [1, 0, 0, 1, 0, 0],
			width: 100,
			height: 200,
		});
	});

	it("turns a page with /Rotate 90 clockwise", () => {
		// the stored top row becomes the right column: (x, y) -> (h - y, x)
		expect(upright(100, 200, [612, 0, 0, 792, 0, 0], 90)).toEqual({
			m: [0, 1, -1, 0, 200, 0],
			width: 200,
			height: 100,
		});
		expect(upright(100, 200, [612, 0, 0, 792, 0, 0], 270)).toEqual({
			m: [0, -1, 1, 0, 0, 100],
			width: 200,
			height: 100,
		});
	});

	it("undoes an image drawn turned or flipped by its matrix", () => {
		// drawn turned a quarter (its rows run up the page): the matrix [0 b -c 0] makes it upright on the page
		const u = upright(100, 200, [0, 612, -792, 0, 792, 0], 0);
		expect(u.width).toBe(200);
		expect(u.height).toBe(100);
		// a matrix that flips the image upside down (d < 0) is flipped back
		expect(upright(100, 200, [612, 0, 0, -792, 0, 792], 0)).toEqual({
			m: [1, 0, 0, -1, 0, 200],
			width: 100,
			height: 200,
		});
		// an image drawn a quarter turn counter-clockwise on a page turned clockwise reads upright as stored
		expect(upright(100, 200, [0, 612, -792, 0, 792, 0], 90).m.slice(0, 4)).toEqual([1, 0, 0, 1]);
	});
});

describe("page images: pixels", () => {
	it("unpacks 1-bit rows (1 = white, rows padded to a byte)", () => {
		// 10 pixels wide: 2 bytes per row
		const g = rawGray(new Uint8Array([0b10100000, 0b01000000, 0xff, 0xc0]), 10, 2, 1);
		expect(Array.from(g.subarray(0, 10))).toEqual([255, 0, 255, 0, 0, 0, 0, 0, 0, 255]);
		expect(Array.from(g.subarray(10))).toEqual(Array(10).fill(255));
		expect(rawGray(new Uint8Array([1, 2, 3, 4]), 2, 2, 8)).toEqual(new Uint8Array([1, 2, 3, 4]));
		expect(() => rawGray(new Uint8Array(1), 10, 2, 1)).toThrow();
	});

	it("decodes JPEG 2000 through the module, reduced to fit the pixel cap", () => {
		// a codestream with only a SIZ marker: 400 x 300, 3 components
		const siz = new Uint8Array(64);
		siz.set([0xff, 0x4f, 0xff, 0x51, 0, 47, 0, 0]);
		const dv = new DataView(siz.buffer);
		dv.setUint32(8, 400);
		dv.setUint32(12, 300);
		dv.setUint16(40, 3);
		expect(jpxSize(siz)).toEqual({ width: 400, height: 300, components: 3 });
		let reduce = -1;
		const mod: OpenJpegModule = {
			_malloc: () => 8,
			_free: () => undefined,
			writeArrayToMemory: () => undefined,
			_jp2_decode(_p, _s, _n, _i, _m, r) {
				reduce = r;
				const w = Math.ceil(400 / 2 ** r);
				const h = Math.ceil(300 / 2 ** r);
				mod.imageData = new Uint8ClampedArray(w * h * 3).fill(200);
				return 0;
			},
		};
		const out = jpxGray(mod, siz, 40_000, false, { width: 400, height: 300 });
		expect(reduce).toBe(1);
		expect(out).toMatchObject({ width: 200, height: 150 });
		expect(out.gray[0]).toBe(200);
	});

	it("hands out a copy of a reader's page image and nothing for 'none'", () => {
		const bytes = new Uint8Array([1, 2, 3]);
		const img = fromScanImage({
			kind: "jpeg",
			width: 3,
			height: 1,
			bytes,
			matrix: [1, 0, 0, 1, 0, 0, 9],
			rotate: 90,
		});
		expect(img).toMatchObject({ type: "page", kind: "jpeg", rotate: 90, matrix: [1, 0, 0, 1, 0, 0] });
		if (img?.type !== "page") throw new Error("not a page");
		expect(new Uint8Array(img.bytes)).toEqual(bytes);
		expect(img.bytes).not.toBe(bytes.buffer);
		expect(
			fromScanImage({ kind: "none", width: 0, height: 0, bytes: new Uint8Array(0), matrix: [], rotate: 0 }),
		).toBeNull();
	});
});

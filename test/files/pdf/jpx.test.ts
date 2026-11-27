import { describe, expect, it } from "vitest";
import {
	decodeJpxImage,
	jpxSize,
	openJpegDecoder,
	type JpxDecoder,
	type OpenJpegModule,
} from "../../../src/files/readers/pdf/jpx";
import type { ScanImage } from "../../../src/files/readers/pdf/scan-images";

/** A codestream head: SOC, then a SIZ marker for an image of `w` x `h` with `c` components. */
const codestream = (w: number, h: number, c: number): Uint8Array => {
	const b = new Uint8Array(4 + 38 + 3 * c + 8);
	const dv = new DataView(b.buffer);
	dv.setUint16(0, 0xff4f); // SOC
	dv.setUint16(2, 0xff51); // SIZ
	dv.setUint16(4, 38 + 3 * c);
	dv.setUint32(8, w + 10); // Xsiz
	dv.setUint32(12, h + 20); // Ysiz
	dv.setUint32(16, 10); // XOsiz
	dv.setUint32(20, 20); // YOsiz
	dv.setUint16(40, c);
	return b;
};
const jpxImage = (bytes: Uint8Array, channels?: number): ScanImage => ({
	kind: "jpx",
	width: 4,
	height: 2,
	bytes,
	filter: "JPXDecode",
	matrix: [600, 0, 0, 800, 0, 0],
	box: [0, 0, 600, 800],
	rotate: 0,
	role: "color",
	...(channels ? { channels } : {}),
});

describe("JPEG 2000 page images", () => {
	it("reads the size from the SIZ marker", () => {
		expect(jpxSize(codestream(2550, 3300, 3))).toEqual({ width: 2550, height: 3300, components: 3 });
		expect(jpxSize(new Uint8Array(100))).toBeNull();
	});

	it("turns the decoder's colour pixels into gray rows", () => {
		const fake: JpxDecoder = {
			decode: () => ({ width: 2, height: 1, channels: 3, pixels: Uint8Array.from([255, 255, 255, 0, 0, 0]) }),
		};
		expect(decodeJpxImage(jpxImage(new Uint8Array(1)), fake)).toMatchObject({
			kind: "raw",
			width: 2,
			height: 1,
			bpc: 8,
			channels: 1,
			bytes: Uint8Array.from([255, 0]),
		});
	});

	it("gives a reason instead of throwing, and leaves other images alone", () => {
		const broken: JpxDecoder = {
			decode: () => {
				throw new Error("bad codestream");
			},
		};
		expect(decodeJpxImage(jpxImage(new Uint8Array(1)), broken)).toMatchObject({ kind: "none", reason: "corrupt" });
		expect(decodeJpxImage(jpxImage(new Uint8Array(1)), broken, { deadline: performance.now() - 1 })).toMatchObject({
			kind: "none",
			reason: "timeout",
		});
		const jpeg = { ...jpxImage(new Uint8Array(1)), kind: "jpeg" as const };
		expect(decodeJpxImage(jpeg, broken)).toBe(jpeg);
	});

	it("asks OpenJPEG for a reduced resolution when the image is over the pixel cap", () => {
		const calls: number[] = [];
		const mod: OpenJpegModule = {
			_malloc: () => 8,
			_free: () => {},
			writeArrayToMemory: () => {},
			_jp2_decode(_p, _s, _n, _i, _m, reduce) {
				calls.push(reduce);
				const w = Math.ceil(4000 / 2 ** reduce),
					h = Math.ceil(3000 / 2 ** reduce);
				mod.imageData = new Uint8ClampedArray(w * h).fill(200);
				return 0;
			},
		};
		const out = decodeJpxImage(jpxImage(codestream(4000, 3000, 1)), openJpegDecoder(mod), { maxPixels: 1_000_000 });
		expect(calls).toEqual([2]);
		expect(out).toMatchObject({ kind: "raw", width: 1000, height: 750 });
		expect(out.bytes[0]).toBe(200);
		const failing: OpenJpegModule = { ...mod, _jp2_decode: () => 1, errorMessages: "broken" };
		expect(decodeJpxImage(jpxImage(codestream(10, 10, 1)), openJpegDecoder(failing))).toMatchObject({
			kind: "none",
			reason: "corrupt",
		});
	});
});

import { describe, expect, it } from "vitest";
import { imageSize } from "../../../src/files/ocr/headers";

const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
const le32 = (n: number): number[] => [...le16(n & 0xffff), ...le16(n >>> 16)];

describe("image sizes from headers", () => {
	it("reads PNG, GIF, BMP and JPEG headers", () => {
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
			73,
			72,
			68,
			82,
			...be32(3000),
			...be32(4000),
		]);
		expect(imageSize(png)).toEqual({ width: 3000, height: 4000 });
		const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...le16(640), ...le16(480)]);
		expect(imageSize(gif)).toEqual({ width: 640, height: 480 });
		const bmp = new Uint8Array(26);
		bmp.set([0x42, 0x4d]);
		bmp.set(le32(1024), 18);
		bmp.set(le32(-768 >>> 0), 22);
		expect(imageSize(bmp)).toEqual({ width: 1024, height: 768 });
		// SOI, an APP0 segment of 4 bytes, then SOF0 with height 1200 and width 1600
		const jpg = new Uint8Array([
			0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x04, 0xb0, 0x06, 0x40, 3, 0, 0, 0,
		]);
		expect(imageSize(jpg)).toEqual({ width: 1600, height: 1200 });
	});

	it("knows nothing of other bytes (TIFF, text)", () => {
		expect(imageSize(new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]))).toBeNull();
		expect(imageSize(new TextEncoder().encode("plain text, not a picture"))).toBeNull();
	});
});

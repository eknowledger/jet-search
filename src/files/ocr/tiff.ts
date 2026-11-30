import { inflateRaw } from "../readers/common/inflate";
import { decodeCCITT } from "../readers/pdf/ccitt";
import { lzw } from "../readers/pdf/filters";
import { tiffPages } from "./tiff-pages";

export { isTiff, TIFF_MAX_PAGES, type TiffPage, tiffPages } from "./tiff-pages";

/**
 * TIFF scans and faxes for OCR, which the browser cannot decode: each page (IFD) of a classic TIFF, its strips
 * uncompressed, CCITT (modified Huffman, Group 3, Group 4), LZW, Deflate or PackBits, as 8-bit gray (0 black,
 * 255 white). Gray, bilevel, RGB, palette and CIELab (its lightness) pages, chunky only. Tiled, JPEG-in-TIFF and BigTIFF files are
 * refused with a reason. Every offset and size is checked against the file and the caps first. Pure.
 */

const reverseBits = (b: Uint8Array): Uint8Array => {
	const out = new Uint8Array(b.length);
	for (let i = 0; i < b.length; i++) {
		let v = b[i]!;
		v = ((v & 0xf0) >> 4) | ((v & 0x0f) << 4);
		v = ((v & 0xcc) >> 2) | ((v & 0x33) << 2);
		out[i] = ((v & 0xaa) >> 1) | ((v & 0x55) << 1);
	}
	return out;
};

const packBits = (b: Uint8Array, max: number): Uint8Array => {
	const out = new Uint8Array(max);
	let o = 0;
	for (let i = 0; i < b.length && o < max;) {
		const n = (b[i++]! << 24) >> 24;
		if (n >= 0) {
			for (let k = 0; k <= n && i < b.length && o < max; k++) out[o++] = b[i++]!;
		} else if (n !== -128) {
			const v = b[i++] ?? 0;
			for (let k = 0; k < 1 - n && o < max; k++) out[o++] = v;
		}
	}
	return out.subarray(0, o);
};

export type TiffGray = { width: number; height: number; gray: Uint8Array };

/**
 * Page `index` (0-based) of a TIFF as 8-bit gray. Throws with a plain reason for what it does not read, or when
 * the page is over `maxPixels`.
 */
export const tiffGray = (b: Uint8Array, index: number, limits: { maxPixels: number; deadline: number }): TiffGray => {
	const page = tiffPages(b)?.[index];
	if (!page) throw new Error("no such TIFF page");
	const { width: W, height: H } = page;
	if (W * H > limits.maxPixels) throw new Error("the TIFF page is too large");
	if (page.tiled) throw new Error("tiled TIFF pages are not read");
	if (page.planar !== 1 && page.samples > 1) throw new Error("planar TIFF pages are not read");
	const bps = page.bits[0] ?? 1;
	const spp = page.samples;
	if (!(bps === 1 && spp === 1) && bps !== 8) throw new Error(`TIFF pages of ${bps} bits are not read`);
	if (spp !== 1 && spp !== 3 && spp !== 4) throw new Error(`TIFF pages of ${spp} samples a pixel are not read`);
	const rowBytes = Math.ceil((W * bps * spp) / 8);
	// The bytes the page decodes to, capped as the pixels are (four bytes a pixel, as RGBA).
	if (rowBytes * H > limits.maxPixels * 4) throw new Error("the TIFF page is too large");
	const out = new Uint8Array(rowBytes * H);
	let row = 0;
	for (const [off, len] of page.strips) {
		if (row >= H) break;
		if (limits.deadline && performance.now() > limits.deadline) throw new Error("the TIFF page took too long");
		if (off + len > b.length || len <= 0) throw new Error("a TIFF strip lies outside the file");
		const rows = Math.min(page.rowsPerStrip, H - row);
		const want = rows * rowBytes;
		let src = b.subarray(off, off + len);
		if (page.fillOrder === 2) src = reverseBits(src);
		let data: Uint8Array;
		switch (page.compression) {
			case 1:
				data = src;
				break;
			case 2:
			case 3:
			case 4: {
				const g3 = page.compression === 3;
				data = decodeCCITT(
					src,
					{
						K: page.compression === 4 ? -1 : g3 && page.t4 & 1 ? 1 : 0,
						Columns: W,
						Rows: rows,
						EncodedByteAlign: page.compression === 2 || (g3 && !!(page.t4 & 4)),
						EndOfLine: g3,
						EndOfBlock: false,
						// The decoder writes 1 for white; that is how a bilevel page is read below.
						BlackIs1: false,
					},
					{ maxBytes: want, deadline: limits.deadline },
				);
				break;
			}
			case 5:
				data = lzw(src, 1, want);
				break;
			case 8:
			case 32946:
				data = inflateRaw(src.subarray(2), want);
				break;
			case 32773:
				data = packBits(src, want);
				break;
			case 7:
				throw new Error("JPEG-compressed TIFF pages are not read");
			default:
				throw new Error(`TIFF compression ${page.compression} is not read`);
		}
		out.set(data.subarray(0, Math.min(want, out.length - row * rowBytes)), row * rowBytes);
		row += rows;
	}
	// Bilevel from CCITT is 1 = white; raw bilevel follows the page's photometric (0: white is 0).
	const ccitt = page.compression >= 2 && page.compression <= 4;
	const whiteIsOne = ccitt ? true : page.photometric === 1;
	const gray = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) {
		const r = y * rowBytes;
		if (bps === 1) {
			for (let x = 0; x < W; x++) {
				const bit = (out[r + (x >> 3)]! >> (7 - (x & 7))) & 1;
				gray[y * W + x] = bit === (whiteIsOne ? 1 : 0) ? 255 : 0;
			}
			continue;
		}
		if (page.predictor === 2)
			for (let x = spp; x < W * spp; x++) out[r + x] = (out[r + x]! + out[r + x - spp]!) & 0xff;
		for (let x = 0; x < W; x++) {
			const p = r + x * spp;
			let v: number;
			if (page.photometric === 3 && page.colorMap) {
				const m = page.colorMap;
				const i = out[p]!;
				v = (0.299 * (m[i] ?? 0) + 0.587 * (m[256 + i] ?? 0) + 0.114 * (m[512 + i] ?? 0)) / 257;
			} else if (page.photometric === 8 || page.photometric === 9) v = out[p]!;
			else if (spp >= 3) v = 0.299 * out[p]! + 0.587 * out[p + 1]! + 0.114 * out[p + 2]!;
			else v = page.photometric === 0 ? 255 - out[p]! : out[p]!;
			gray[y * W + x] = v;
		}
	}
	return { width: W, height: H, gray };
};

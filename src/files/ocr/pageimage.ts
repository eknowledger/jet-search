import { pageSize, type Size } from "./headers";
import type { PictureImage } from "./core";

/**
 * Scanned PDF pages as the PDF reader hands them out: a JPEG, a JPEG 2000 codestream, or raw gray rows (decoded
 * CCITT, JBIG2, Flate), with the matrix that places the image on the page and the page's /Rotate. Pure helpers:
 * the turn and flip that make the page upright, raw rows to gray, and the OpenJPEG call for JPEG 2000.
 */

/** A page image from the PDF reader (its `pageImages`), as far as OCR needs it. */
export type ScanImageLike = {
	kind: "jpeg" | "jpx" | "raw" | "none";
	width: number;
	height: number;
	bytes: Uint8Array;
	channels?: number;
	bpc?: number;
	matrix: number[];
	rotate: number;
};

/** A page image for the OCR worker (its own copy of the bytes, so they can be handed over); null for "none". */
export const fromScanImage = (img: ScanImageLike): PictureImage | null => {
	if (img.kind === "none" || !img.bytes.length) return null;
	return {
		type: "page",
		kind: img.kind,
		width: img.width,
		height: img.height,
		bytes: img.bytes.slice().buffer,
		channels: img.channels,
		bpc: img.bpc,
		matrix: img.matrix.slice(0, 6),
		rotate: img.rotate,
	};
};

/**
 * How to draw the stored image so the page reads upright: a canvas transform [a b c d tx ty] from stored pixels to
 * the upright picture (axis turns and flips only; a slight deskew is left as it is) and the upright size.
 */
export type Upright = { m: [number, number, number, number, number, number]; width: number; height: number };

const snap = (x: number, y: number): [number, number] =>
	Math.abs(x) >= Math.abs(y) ? [Math.sign(x) || 1, 0] : [0, Math.sign(y) || 1];

export const upright = (w: number, h: number, matrix: readonly number[], rotate: number): Upright => {
	const [a = 1, b = 0, c = 0, d = 1] = matrix;
	// stored +x (along a row) and +y (down the rows: the unit square's v falls) on the page, with y down
	let xd: [number, number] = [a, -b];
	let yd: [number, number] = [-c, d];
	const turns = ((Math.round(rotate / 90) % 4) + 4) % 4;
	for (let i = 0; i < turns; i++) {
		// the page's /Rotate turns it clockwise for reading: (x, y) -> (-y, x) with y down
		xd = [-xd[1], xd[0]];
		yd = [-yd[1], yd[0]];
	}
	let X = snap(xd[0], xd[1]);
	let Y = snap(yd[0], yd[1]);
	if (X[0] * Y[1] - X[1] * Y[0] === 0) {
		X = [1, 0];
		Y = [0, 1];
	}
	const xs = [0, X[0] * w, Y[0] * h, X[0] * w + Y[0] * h];
	const ys = [0, X[1] * w, Y[1] * h, X[1] * w + Y[1] * h];
	return {
		m: [X[0], X[1], Y[0], Y[1], 0 - Math.min(...xs) + 0, 0 - Math.min(...ys) + 0],
		width: Math.abs(X[0]) * w + Math.abs(Y[0]) * h,
		height: Math.abs(X[1]) * w + Math.abs(Y[1]) * h,
	};
};

/** Raw rows to 8-bit gray (0 black, 255 white): bpc 1 is packed bits, MSB first, rows padded to a byte, 1 = white. */
export const rawGray = (bytes: Uint8Array, w: number, h: number, bpc: number): Uint8Array => {
	if (bpc === 8) {
		if (bytes.length < w * h) throw new Error("the page image is shorter than its size says");
		return bytes.subarray(0, w * h);
	}
	if (bpc !== 1) throw new Error(`raw page images of ${bpc} bits are not read`);
	const stride = (w + 7) >> 3;
	if (bytes.length < stride * h) throw new Error("the page image is shorter than its size says");
	const out = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		const row = y * stride;
		const o = y * w;
		for (let x = 0; x < w; x++) out[o + x] = (bytes[row + (x >> 3)]! >> (7 - (x & 7))) & 1 ? 255 : 0;
	}
	return out;
};

/** The parts of pdf.js's OpenJPEG Emscripten module that are used. */
export type OpenJpegModule = {
	_malloc(size: number): number;
	_free(ptr: number): void;
	_jp2_decode(
		ptr: number,
		size: number,
		numComponents: number,
		indexed: boolean,
		smask: boolean,
		reduce: number,
	): number;
	writeArrayToMemory(bytes: Uint8Array, ptr: number): void;
	imageData?: Uint8ClampedArray | Uint8Array | null;
	errorMessages?: string;
};

/** The largest JPEG 2000 image accepted at full resolution (it is decoded reduced, but a bigger one is refused). */
export const JPX_MAX_FULL_PIXELS = 160_000_000;
/** The most memory the decoder's output may take: pixels x components x 4 bytes (OpenJPEG keeps 32-bit samples). */
export const JPX_MAX_DECODE_BYTES = 256 * 1024 * 1024;

/**
 * A JPEG 2000 image to 8-bit gray, reduced (each step halves both sides) until it fits `maxPixels` and the memory
 * budget. `cmyk`: the PDF calls its four components CMYK (else a fourth component is alpha). The size, the
 * components and the caps are checked against the header before the decoder allocates anything.
 */
export const jpxGray = (
	mod: OpenJpegModule,
	bytes: Uint8Array,
	maxPixels: number,
	cmyk: boolean,
	declared: Size,
): { gray: Uint8Array; width: number; height: number } => {
	const size = pageSize("jpx", bytes, declared);
	if (size.width * size.height > JPX_MAX_FULL_PIXELS) throw new Error("the JPEG 2000 image is too large");
	const at = (r: number): { w: number; h: number } => ({
		w: Math.ceil(size.width / 2 ** r),
		h: Math.ceil(size.height / 2 ** r),
	});
	const over = (r: number): boolean => {
		const { w, h } = at(r);
		return w * h > maxPixels || w * h * size.components * 4 > JPX_MAX_DECODE_BYTES;
	};
	let reduce = 0;
	while (reduce < 6 && over(reduce)) reduce++;
	if (over(reduce)) throw new Error("the JPEG 2000 image is too large");
	const { w: width, h: height } = at(reduce);
	const ptr = mod._malloc(bytes.length);
	let px: Uint8ClampedArray | Uint8Array | null | undefined;
	try {
		mod.writeArrayToMemory(bytes, ptr);
		const ret = mod._jp2_decode(ptr, bytes.length, 0, false, false, reduce);
		px = mod.imageData;
		mod.imageData = null;
		if (ret || !px) {
			const msg = mod.errorMessages || "JPEG 2000 decoding failed";
			delete mod.errorMessages;
			throw new Error(msg);
		}
	} finally {
		mod._free(ptr);
	}
	const n = width * height;
	const ch = Math.round(px.length / n);
	if (ch < 1 || ch * n !== px.length) throw new Error("JPEG 2000 size mismatch");
	const gray = new Uint8Array(n);
	if (ch === 1) gray.set(px.subarray(0, n));
	else if (ch === 2) for (let i = 0; i < n; i++) gray[i] = px[2 * i]!;
	else if (ch === 3 || (ch === 4 && !cmyk))
		for (let i = 0, q = 0; i < n; i++, q += ch)
			gray[i] = (77 * px[q]! + 150 * px[q + 1]! + 29 * px[q + 2]! + 128) >> 8;
	else if (ch === 4)
		for (let i = 0, q = 0; i < n; i++, q += 4)
			gray[i] = 255 - Math.min(255, (77 * px[q]! + 150 * px[q + 1]! + 29 * px[q + 2]!) / 256 + px[q + 3]!);
	else throw new Error(`JPEG 2000 images of ${ch} components are not read`);
	return { gray, width, height };
};

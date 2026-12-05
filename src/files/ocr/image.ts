import {
	type Decode,
	type Decoded,
	type Orientation,
	orientInPlace,
	orientPixels,
	type PictureImage,
	swapsSides,
} from "./core";
import { type Edges, Resampler, type Target } from "./resample";
import { imageSize, pageSize } from "./headers";
import { JPX_MAX_FULL_PIXELS, jpxGray, type OpenJpegModule, rawGray, upright } from "./pageimage";
import { Scratch } from "./ppocr";
import type { OcrImage } from "./protocol";
import { tiffGray } from "./tiff";

/**
 * Decoding pictures in the OCR worker, with the browser's own decoders (JPEG, PNG, GIF, BMP, WebP), at their
 * own size; every scaling is Jet's own (resample.ts), never the browser's resize, which filled Chromium's
 * discardable memory. The size is read from the file's own header first (headers.ts): a picture over the
 * pixel cap is scaled down after decoding, and one over DECODE_MAX_PIXELS is refused before any decoding.
 */

/**
 * The largest picture decoded at all, by its header's size: it is decoded at full size before it is scaled,
 * so this bounds the memory of one decode (40 M pixels: 160 MB as RGBA).
 */
export const DECODE_MAX_PIXELS = 40_000_000;

/**
 * Rows of a picture over the pixel cap read from its bitmap at a time, as it is scaled down: its full RGBA is
 * never in memory beside the scaled one (256 rows of a 40 MP photo: about 8 MB).
 */
const BAND_ROWS = 256;

/**
 * A page image's size, from its header, checked against the PDF's size and the decode cap. Throws on any
 * mismatch or excess; nothing has been decoded yet.
 */
export const pagePlan = (img: Extract<OcrImage, { type: "page" }>): { width: number; height: number } => {
	const size = pageSize(img.kind, new Uint8Array(img.bytes), { width: img.width, height: img.height });
	// JPEG and raw rows are decoded in full; JPEG 2000 is decoded reduced, under a larger cap on its full size
	const cap = img.kind === "jpx" ? JPX_MAX_FULL_PIXELS : DECODE_MAX_PIXELS;
	if (size.width * size.height > cap) throw new Error("the page image is too large");
	return size;
};

/** The same for an image file: its header's size, checked against the decode cap. */
export const filePlan = (bytes: Uint8Array): { width: number; height: number } => {
	const size = imageSize(bytes);
	if (!size) throw new Error("not an image format Jet can read (JPEG, PNG, GIF, BMP or WebP)");
	if (size.width * size.height > DECODE_MAX_PIXELS) throw new Error("the picture is too large");
	return size;
};

/** The size a w x h picture is scaled down to, to have at most `max` pixels (its own when it has). */
export const fitted = (w: number, h: number, max: number): { w: number; h: number } => {
	if (w * h <= max) return { w, h };
	const s = Math.sqrt(max / (w * h));
	return { w: Math.max(1, Math.floor(w * s)), h: Math.max(1, Math.floor(h * s)) };
};

const toRgba = (img: Extract<OcrImage, { type: "pixels" }>): Uint8ClampedArray<ArrayBuffer> => {
	const src = new Uint8Array(img.data);
	const n = img.width * img.height;
	if (src.length < n * img.channels) throw new Error("the page image is shorter than its size says");
	const out = new Uint8ClampedArray(n * 4);
	for (let i = 0, p = 0; i < n; i++, p += img.channels) {
		const o = i * 4;
		if (img.channels === 1) out[o] = out[o + 1] = out[o + 2] = src[p]!;
		else {
			out[o] = src[p]!;
			out[o + 1] = src[p + 1]!;
			out[o + 2] = src[p + 2]!;
		}
		out[o + 3] = img.channels === 4 ? src[p + 3]! : 255;
	}
	return out;
};

/** Draws a bitmap on white (pictures with transparency read as on paper) and returns its pixels. */
const pixelsOf = (bmp: ImageBitmap): ImageData => {
	const c = new OffscreenCanvas(bmp.width, bmp.height);
	try {
		const ctx = c.getContext("2d", { willReadFrequently: true });
		if (!ctx) throw new Error("no 2D canvas in the OCR worker");
		ctx.fillStyle = "#fff";
		ctx.fillRect(0, 0, bmp.width, bmp.height);
		ctx.drawImage(bmp, 0, 0);
		return ctx.getImageData(0, 0, bmp.width, bmp.height);
	} finally {
		// The canvas's own pixels go now, not when the garbage collector finds it (a photo's are tens of MB).
		c.width = 0;
		c.height = 0;
	}
};

/**
 * A bitmap's pixels scaled to each target, drawn on white a band of rows at a time and scaled as they come,
 * so its full RGBA is never in memory.
 */
const scaleBitmap = (bmp: ImageBitmap, targets: readonly Target[], edges?: Edges): void => {
	const scaler = new Resampler(bmp.width, bmp.height, targets, edges);
	const band = Math.min(BAND_ROWS, bmp.height);
	const c = new OffscreenCanvas(bmp.width, band);
	try {
		const ctx = c.getContext("2d", { willReadFrequently: true });
		if (!ctx) throw new Error("no 2D canvas in the OCR worker");
		ctx.fillStyle = "#fff";
		for (let y = 0; y < bmp.height; y += band) {
			const rows = Math.min(band, bmp.height - y);
			ctx.fillRect(0, 0, bmp.width, band);
			// only the band's rows of the bitmap are drawn
			ctx.drawImage(bmp, 0, y, bmp.width, rows, 0, 0, bmp.width, rows);
			scaler.push(ctx.getImageData(0, 0, bmp.width, rows).data, rows);
		}
	} finally {
		c.width = 0;
		c.height = 0;
	}
};

/**
 * A decoded picture: its bitmap at its own size, read as RGBA at most `maxPixels` large (scaled down when
 * larger) only when that is asked (PP-OCR's lines, Tesseract), the bitmap then closed. Its scaled copies are
 * made into `scratch`, the size asked and the one it says comes next in one pass, both kept until another
 * size is asked (each is read before then): from that RGBA once it is read, else from the bitmap in bands
 * (the checker's, on a picture it may find no text in). For a page that is turned, the two ways give
 * identical copies for flips and half turns, and copies within one level for quarter turns (the cubic sums
 * the two axes in the other order, in 32-bit floats).
 */
const decoded = (bmp: ImageBitmap, maxPixels: number, scratch: Scratch, turn: Orientation | null = null): Decoded => {
	// the bitmap's size scaled to the cap, and the picture's once turned upright
	const { w, h } = fitted(bmp.width, bmp.height, maxPixels);
	const swap = !!turn && swapsSides(turn);
	const [W, H] = swap ? [h, w] : [w, h];
	/** The upright RGBA, once read. */
	let rgba: ImageData | null = null;
	let open: ImageBitmap | null = bmp;
	const bitmap = (): ImageBitmap => {
		if (!open) throw new Error("the picture was closed");
		return open;
	};
	const full = (): ImageData => {
		if (rgba) return rgba;
		const b = bitmap();
		let read: ImageData;
		if (w === b.width && h === b.height) read = pixelsOf(b);
		else {
			const out = new Uint8ClampedArray(w * h * 4);
			scaleBitmap(b, [{ w, h, out }]);
			read = new ImageData(out, w, h);
		}
		b.close();
		open = null;
		if (!turn) rgba = read;
		else if (!swap) {
			// a flip or half turn moves the pixels where they are
			orientInPlace(read.data, w, h, turn);
			rgba = read;
		} else {
			// a quarter turn into a new array, the one read then let go of: two full RGBAs for the turn's time
			// (35 MB more at 300 dpi A4, 100 MB at the pixel cap)
			rgba = new ImageData(orientPixels(read.data, w, h, turn, new Uint8ClampedArray(w * h * 4)), W, H);
		}
		return rgba;
	};
	/** The copies the last pass made, by size: the checker's second look and the detector find theirs. */
	let kept = new Map<string, Uint8Array>();
	const scaled = async (sw: number, sh: number, next?: { w: number; h: number }): Promise<Uint8Array> => {
		const known = kept.get(`${sw}x${sh}`);
		if (known) return known;
		// the pass writes over the kept copies' arrays: none is kept until it is done
		kept = new Map();
		const sizes = [{ w: sw, h: sh }];
		if (next && (next.w !== sw || next.h !== sh)) sizes.push(next);
		const slots = sizes.map((s, i) => scratch.u8(i ? "scaled-next" : "scaled", s.w * s.h * 4));
		if (rgba) {
			const targets = sizes.map((s, i) => ({ ...s, out: slots[i]! }));
			new Resampler(rgba.width, rgba.height, targets).push(rgba.data, rgba.height);
		} else if (!turn)
			scaleBitmap(
				bitmap(),
				sizes.map((s, i) => ({ ...s, out: slots[i]! })),
			);
		else {
			// Scaled the bitmap's way up, then turned. The blocks leave out what the upright picture's leave
			// out: the stored sides that end up at its right and bottom.
			const [a, b, c, d] = turn;
			const edges = { left: a === -1 || b === -1, top: c === -1 || d === -1 };
			if (!swap) {
				scaleBitmap(
					bitmap(),
					sizes.map((s, i) => ({ ...s, out: slots[i]! })),
					edges,
				);
				sizes.forEach((s, i) => orientInPlace(slots[i]!, s.w, s.h, turn));
			} else {
				// a quarter turn: each copy made at the bitmap's size, then turned into its slot
				const stored = sizes.map((s, i) => ({
					w: s.h,
					h: s.w,
					out: scratch.u8(i ? "turning-next" : "turning", s.w * s.h * 4),
				}));
				scaleBitmap(bitmap(), stored, edges);
				stored.forEach((t, i) => orientPixels(t.out, t.w, t.h, turn, slots[i]!));
			}
		}
		kept = new Map(sizes.map((s, i) => [`${s.w}x${s.h}`, slots[i]!]));
		return slots[0]!;
	};
	return {
		width: W,
		height: H,
		rgba: full,
		scaled,
		close: () => {
			open?.close();
			open = null;
			rgba = null;
			kept = new Map();
		},
	};
};

/** Gray rows to an ImageData (opaque). */
const grayImage = (gray: Uint8Array, w: number, h: number): ImageData => {
	const rgba = new Uint8ClampedArray(w * h * 4);
	for (let i = 0, o = 0; i < w * h; i++, o += 4) {
		rgba[o] = rgba[o + 1] = rgba[o + 2] = gray[i]!;
		rgba[o + 3] = 255;
	}
	return new ImageData(rgba, w, h);
};

/**
 * How a page image is turned and flipped so the page reads upright, or null when it reads so already: its
 * pixels are moved once scaled to the pixel cap (decoded), not drawn turned on a canvas at full size.
 */
const uprightTurn = (bmp: ImageBitmap, matrix: readonly number[], rotate: number): Orientation | null => {
	// only the transform's axes are used, which do not depend on the size
	const [a, b, c, d] = upright(bmp.width, bmp.height, matrix, rotate).m;
	return a === 1 && b === 0 && c === 0 && d === 1 ? null : [a, b, c, d];
};

/** The decoder, with the JPEG 2000 module when the scan pack has it (loaded on the first JPEG 2000 page). */
export const makeDecoder = (jpx: () => Promise<OpenJpegModule | null>): Decode => {
	/** The scaled copies of every picture this decoder makes, one at a time, in the same arrays. */
	const scratch = new Scratch();
	const decode = async (img: PictureImage, maxPixels: number, deadline: number): Promise<Decoded> => {
		if (img.type === "page") {
			const bytes = new Uint8Array(img.bytes);
			const size = pagePlan(img);
			let bmp: ImageBitmap;
			if (img.kind === "jpeg") bmp = await createImageBitmap(new Blob([bytes]), { imageOrientation: "none" });
			else if (img.kind === "raw") {
				const gray = rawGray(bytes, size.width, size.height, img.bpc ?? 8);
				bmp = await createImageBitmap(grayImage(gray, size.width, size.height));
			} else {
				const mod = await jpx();
				if (!mod) throw new Error("JPEG 2000 pages need the scan pack's decoder");
				const j = jpxGray(mod, bytes, maxPixels, img.channels === 4, { width: img.width, height: img.height });
				bmp = await createImageBitmap(grayImage(j.gray, j.width, j.height));
			}
			return decoded(bmp, maxPixels, scratch, uprightTurn(bmp, img.matrix, img.rotate));
		}
		if (img.type === "tiff") {
			const t = tiffGray(new Uint8Array(img.bytes), img.page, { maxPixels: DECODE_MAX_PIXELS, deadline });
			return decoded(await createImageBitmap(grayImage(t.gray, t.width, t.height)), maxPixels, scratch);
		}
		if (img.type === "pixels") {
			if (img.width * img.height > DECODE_MAX_PIXELS) throw new Error("the picture is too large");
			const data = new ImageData(toRgba(img), img.width, img.height);
			return decoded(await createImageBitmap(data), maxPixels, scratch);
		}
		const bytes = new Uint8Array(img.bytes);
		filePlan(bytes);
		// upright by its EXIF orientation, so its size may be its header's turned
		const bmp = await createImageBitmap(new Blob([bytes]), { imageOrientation: "from-image" });
		return decoded(bmp, maxPixels, scratch);
	};
	/** The picture being decoded or still open (its copies are in `scratch`), by number; 0 for none. */
	let current = 0;
	let made = 0;
	return async (img, maxPixels, deadline) => {
		if (current) throw new Error("the OCR decoder's last picture is still open (it reads one at a time)");
		const mine = ++made;
		current = mine;
		let d: Decoded;
		try {
			d = await decode(img, maxPixels, deadline);
		} catch (e) {
			current = 0;
			throw e;
		}
		return {
			...d,
			// a picture closed twice frees only itself
			close: () => {
				if (current === mine) current = 0;
				d.close();
			},
		};
	};
};

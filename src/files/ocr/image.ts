import type { Decode, Decoded } from "./core";
import { imageSize, pageSize } from "./headers";
import { JPX_MAX_FULL_PIXELS, jpxGray, type OpenJpegModule, rawGray, upright } from "./pageimage";
import type { OcrImage } from "./protocol";
import { tiffGray } from "./tiff";

/**
 * Decoding pictures in the OCR worker, with the browser's own decoders (JPEG, PNG, GIF, BMP, WebP) and scaler.
 * The size is read from the file's own header first (headers.ts): a picture over the pixel cap is scaled down
 * after decoding, and one over DECODE_MAX_PIXELS is refused before any decoding.
 */

/**
 * The largest picture decoded at all, by its header's size: the browser decodes at full size before it scales,
 * so this bounds the memory of one decode (40 M pixels: 160 MB as RGBA).
 */
export const DECODE_MAX_PIXELS = 40_000_000;

/**
 * The size a page image is decoded at and scaled to: from its header, checked against the PDF's size and the
 * decode cap. Throws on any mismatch or excess; nothing has been decoded yet.
 */
export const pagePlan = (
	img: Extract<OcrImage, { type: "page" }>,
	maxPixels: number,
): { size: { width: number; height: number }; w: number; h: number } => {
	const size = pageSize(img.kind, new Uint8Array(img.bytes), { width: img.width, height: img.height });
	// JPEG and raw rows are decoded in full; JPEG 2000 is decoded reduced, under a larger cap on its full size
	const cap = img.kind === "jpx" ? JPX_MAX_FULL_PIXELS : DECODE_MAX_PIXELS;
	if (size.width * size.height > cap) throw new Error("the page image is too large");
	return { size, ...fit(size.width, size.height, maxPixels) };
};

/** The same for an image file: its header's size, the decode cap, the size it is scaled to. */
export const filePlan = (
	bytes: Uint8Array,
	maxPixels: number,
): { size: { width: number; height: number }; w: number; h: number } => {
	const size = imageSize(bytes);
	if (!size) throw new Error("not an image format Jet can read (JPEG, PNG, GIF, BMP or WebP)");
	if (size.width * size.height > DECODE_MAX_PIXELS) throw new Error("the picture is too large");
	return { size, ...fit(size.width, size.height, maxPixels) };
};

const fit = (w: number, h: number, max: number): { w: number; h: number } => {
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
	const ctx = c.getContext("2d", { willReadFrequently: true });
	if (!ctx) throw new Error("no 2D canvas in the OCR worker");
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, bmp.width, bmp.height);
	ctx.drawImage(bmp, 0, 0);
	const data = ctx.getImageData(0, 0, bmp.width, bmp.height);
	// The canvas's own pixels go now, not when the garbage collector finds it (a photo's are tens of MB).
	c.width = 0;
	c.height = 0;
	return data;
};

const rgbOf = (d: ImageData): Uint8Array => {
	const n = d.width * d.height;
	const out = new Uint8Array(n * 3);
	const s = d.data;
	for (let i = 0; i < n; i++) {
		out[i * 3] = s[i * 4]!;
		out[i * 3 + 1] = s[i * 4 + 1]!;
		out[i * 3 + 2] = s[i * 4 + 2]!;
	}
	return out;
};

const decoded = (bmp: ImageBitmap): Decoded => {
	let rgba: ImageData | null = null;
	let rgb: Uint8Array | null = null;
	return {
		width: bmp.width,
		height: bmp.height,
		rgba: () => (rgba ??= pixelsOf(bmp)),
		// PP-OCR reads only the RGB: the RGBA it is made from is kept only when Tesseract asked for it.
		rgb: () => (rgb ??= rgbOf(rgba ?? pixelsOf(bmp))),
		scaled: async (w, h) => {
			const s = await createImageBitmap(bmp, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
			try {
				return rgbOf(pixelsOf(s));
			} finally {
				s.close();
			}
		},
		close: () => {
			bmp.close();
			rgba = null;
			rgb = null;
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

/** A bitmap turned and flipped so the page reads upright (a new bitmap; the old one is closed). */
const turned = async (bmp: ImageBitmap, matrix: readonly number[], rotate: number): Promise<ImageBitmap> => {
	const u = upright(bmp.width, bmp.height, matrix, rotate);
	if (u.m[0] === 1 && u.m[1] === 0 && u.m[2] === 0 && u.m[3] === 1) return bmp;
	const c = new OffscreenCanvas(u.width, u.height);
	const ctx = c.getContext("2d");
	if (!ctx) throw new Error("no 2D canvas in the OCR worker");
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, u.width, u.height);
	ctx.setTransform(...u.m);
	ctx.drawImage(bmp, 0, 0);
	bmp.close();
	return c.transferToImageBitmap();
};

/** The decoder, with the JPEG 2000 module when the scan pack has it (loaded on the first JPEG 2000 page). */
export const makeDecoder =
	(jpx: () => Promise<OpenJpegModule | null>): Decode =>
	async (img, maxPixels, deadline) => {
		if (img.type === "page") {
			const bytes = new Uint8Array(img.bytes);
			const { size, w, h } = pagePlan(img, maxPixels);
			const resize = w === size.width ? {} : { resizeWidth: w, resizeHeight: h, resizeQuality: "high" as const };
			let bmp: ImageBitmap;
			if (img.kind === "jpeg")
				bmp = await createImageBitmap(new Blob([bytes]), { imageOrientation: "none", ...resize });
			else if (img.kind === "raw") {
				const gray = rawGray(bytes, size.width, size.height, img.bpc ?? 8);
				bmp = await createImageBitmap(grayImage(gray, size.width, size.height), resize);
			} else {
				const mod = await jpx();
				if (!mod) throw new Error("JPEG 2000 pages need the scan pack's decoder");
				const j = jpxGray(mod, bytes, maxPixels, img.channels === 4, { width: img.width, height: img.height });
				bmp = await createImageBitmap(grayImage(j.gray, j.width, j.height));
			}
			return decoded(await turned(bmp, img.matrix, img.rotate));
		}
		if (img.type === "tiff") {
			const t = tiffGray(new Uint8Array(img.bytes), img.page, { maxPixels: DECODE_MAX_PIXELS, deadline });
			const { w, h } = fit(t.width, t.height, maxPixels);
			const data = grayImage(t.gray, t.width, t.height);
			return decoded(
				w === t.width
					? await createImageBitmap(data)
					: await createImageBitmap(data, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" }),
			);
		}
		if (img.type === "pixels") {
			if (img.width * img.height > DECODE_MAX_PIXELS) throw new Error("the picture is too large");
			const data = new ImageData(toRgba(img), img.width, img.height);
			const { w, h } = fit(img.width, img.height, maxPixels);
			const bmp =
				w === img.width
					? await createImageBitmap(data)
					: await createImageBitmap(data, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
			return decoded(bmp);
		}
		const bytes = new Uint8Array(img.bytes);
		const { size, w, h } = filePlan(bytes, maxPixels);
		const blob = new Blob([bytes]);
		const bmp =
			w === size.width && h === size.height
				? await createImageBitmap(blob, { imageOrientation: "from-image" })
				: await createImageBitmap(blob, {
						imageOrientation: "from-image",
						resizeWidth: w,
						resizeHeight: h,
						resizeQuality: "high",
					});
		return decoded(bmp);
	};

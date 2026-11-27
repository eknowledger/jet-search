import type { Decode, Decoded } from "./core";
import { jpxGray, type OpenJpegModule, rawGray, upright } from "./pageimage";
import type { OcrImage } from "./protocol";

/**
 * Decoding pictures in the OCR worker, with the browser's own decoders (JPEG, PNG, GIF, BMP, WebP) and
 * scaler. The size is read from the header first: a picture over the pixel cap is decoded scaled down,
 * and one far over it is refused before any decoding.
 */

/** Width and height from an image header, or null when the format is not known here. */
export const imageSize = (b: Uint8Array): { width: number; height: number } | null => {
	const u16 = (i: number, le = false): number => (le ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!);
	const u32 = (i: number, le = false): number =>
		le
			? (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0
			: ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
	if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
		return { width: u32(16), height: u32(20) };
	if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46)
		return { width: u16(6, true), height: u16(8, true) };
	if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4d)
		return { width: Math.abs(u32(18, true) | 0), height: Math.abs(u32(22, true) | 0) };
	if (b.length >= 30 && u32(0) === 0x52494646 && u32(8) === 0x57454250) {
		const kind = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
		if (kind === "VP8 ") return { width: u16(26, true) & 0x3fff, height: u16(28, true) & 0x3fff };
		if (kind === "VP8L") {
			const v = u32(21, true);
			return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 };
		}
		if (kind === "VP8X")
			return {
				width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
				height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
			};
		return null;
	}
	if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
		let i = 2;
		while (i + 9 < b.length) {
			if (b[i] !== 0xff) {
				i++;
				continue;
			}
			const m = b[i + 1]!;
			if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
				i += m === 0xff ? 1 : 2;
				continue;
			}
			// start of frame (not DHT 0xc4, JPG 0xc8, DAC 0xcc)
			if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
				return { width: u16(i + 7), height: u16(i + 5) };
			i += 2 + u16(i + 2);
		}
		return null;
	}
	return null;
};

/** Pictures this many times over the pixel cap are refused rather than scaled. */
const REFUSE_FACTOR = 16;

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
	return ctx.getImageData(0, 0, bmp.width, bmp.height);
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
		rgb: () => (rgb ??= rgbOf((rgba ??= pixelsOf(bmp)))),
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
	async (img, maxPixels) => {
		if (img.type === "page") {
			if (img.width * img.height > maxPixels * REFUSE_FACTOR) throw new Error("the page image is too large");
			const { w, h } = fit(img.width, img.height, maxPixels);
			const resize = w === img.width ? {} : { resizeWidth: w, resizeHeight: h, resizeQuality: "high" as const };
			let bmp: ImageBitmap;
			if (img.kind === "jpeg")
				bmp = await createImageBitmap(new Blob([img.bytes]), { imageOrientation: "none", ...resize });
			else if (img.kind === "raw") {
				const gray = rawGray(new Uint8Array(img.bytes), img.width, img.height, img.bpc ?? 8);
				bmp = await createImageBitmap(grayImage(gray, img.width, img.height), resize);
			} else {
				const mod = await jpx();
				if (!mod) throw new Error("JPEG 2000 pages need the scan pack's decoder");
				const j = jpxGray(mod, new Uint8Array(img.bytes), maxPixels, img.channels === 4);
				bmp = await createImageBitmap(grayImage(j.gray, j.width, j.height));
			}
			return decoded(await turned(bmp, img.matrix, img.rotate));
		}
		if (img.type === "pixels") {
			if (img.width * img.height > maxPixels * REFUSE_FACTOR) throw new Error("the page image is too large");
			const data = new ImageData(toRgba(img), img.width, img.height);
			const { w, h } = fit(img.width, img.height, maxPixels);
			const bmp =
				w === img.width
					? await createImageBitmap(data)
					: await createImageBitmap(data, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
			return decoded(bmp);
		}
		const bytes = new Uint8Array(img.bytes);
		const size = imageSize(bytes);
		if (!size) throw new Error("not an image format Jet can read (JPEG, PNG, GIF, BMP or WebP)");
		if (size.width * size.height > maxPixels * REFUSE_FACTOR) throw new Error("the picture is too large");
		const { w, h } = fit(size.width, size.height, maxPixels);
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

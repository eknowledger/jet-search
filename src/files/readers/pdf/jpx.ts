/**
 * JPEG 2000 page images to gray rows, through a decoder that is not part of this bundle: the OCR pack brings a
 * WebAssembly build of OpenJPEG, and the OCR worker passes it in. This file only reads the image size, chooses a
 * reduction so the result stays under the pixel cap, and turns the decoder's pixels into gray.
 */
import type { ScanImage } from "./scan-images";

/** A JPEG 2000 decoder: bytes (codestream or JP2 file) to interleaved 8-bit pixels. */
export type JpxDecoder = {
	decode(
		bytes: Uint8Array,
		opts: { maxPixels: number },
	): { width: number; height: number; channels: number; pixels: Uint8Array | Uint8ClampedArray };
};

/** Image size and components from the SIZ marker of a codestream (also inside a JP2 file); null when there is none. */
export const jpxSize = (b: Uint8Array): { width: number; height: number; components: number } | null => {
	const u32 = (p: number): number => ((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!) >>> 0;
	for (let i = 0; i + 40 < b.length && i < 1 << 20; i++) {
		if (b[i] !== 0xff || b[i + 1] !== 0x51) continue;
		// SIZ: Lsiz(2) Rsiz(2) Xsiz Ysiz XOsiz YOsiz XTsiz YTsiz XTOsiz YTOsiz (4 each) Csiz(2)
		const p = i + 6;
		const width = u32(p) - u32(p + 8),
			height = u32(p + 4) - u32(p + 12);
		const components = (b[p + 32]! << 8) | b[p + 33]!;
		if (width > 0 && height > 0 && components > 0 && components < 17) return { width, height, components };
	}
	return null;
};

/** The parts of the Emscripten module of the OpenJPEG build in pdf.js that the decoder uses. */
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
	imageData?: Uint8ClampedArray | null;
	errorMessages?: string;
};

/**
 * A `JpxDecoder` over an initialised OpenJPEG module (from the OCR pack). Large images are decoded at a reduced
 * resolution (each step halves both sides) so they fit the pixel cap.
 */
export const openJpegDecoder = (module: OpenJpegModule): JpxDecoder => ({
	decode: (bytes, { maxPixels }) => {
		const size = jpxSize(bytes);
		if (!size) throw new Error("no JPEG 2000 size marker");
		let reduce = 0;
		while (reduce < 6 && Math.ceil(size.width / 2 ** reduce) * Math.ceil(size.height / 2 ** reduce) > maxPixels)
			reduce++;
		const width = Math.ceil(size.width / 2 ** reduce),
			height = Math.ceil(size.height / 2 ** reduce);
		if (width * height > maxPixels) throw new Error("JPEG 2000 image over the pixel cap");
		const ptr = module._malloc(bytes.length);
		try {
			module.writeArrayToMemory(bytes, ptr);
			// 0 components: the image's own (1 gray, 3 colour, 4 CMYK or colour with alpha)
			const ret = module._jp2_decode(ptr, bytes.length, 0, false, false, reduce);
			const pixels = module.imageData;
			module.imageData = null;
			if (ret || !pixels) {
				const msg = module.errorMessages || "JPEG 2000 decode failed";
				delete module.errorMessages;
				throw new Error(msg);
			}
			const channels = Math.round(pixels.length / (width * height));
			if (channels < 1 || channels * width * height !== pixels.length) throw new Error("JPEG 2000 size mismatch");
			return { width, height, channels, pixels };
		} finally {
			module._free(ptr);
		}
	},
});

/**
 * A "jpx" page image decoded to 8-bit gray rows ("raw", 0 = black, 255 = white), within the pixel cap and the
 * deadline. Other images are returned unchanged; a failure gives kind "none" with a reason.
 */
export const decodeJpxImage = (
	img: ScanImage,
	decoder: JpxDecoder,
	opts: { maxPixels?: number; deadline?: number } = {},
): ScanImage => {
	if (img.kind !== "jpx") return img;
	const maxPixels = opts.maxPixels ?? 40e6;
	const none = (reason: ScanImage["reason"]): ScanImage => ({
		...img,
		kind: "none",
		bytes: new Uint8Array(0),
		reason,
	});
	if (opts.deadline && performance.now() > opts.deadline) return none("timeout");
	let out: ReturnType<JpxDecoder["decode"]>;
	try {
		out = decoder.decode(img.bytes, { maxPixels });
	} catch (e) {
		return none(/pixel cap/.test(String((e as Error).message)) ? "limit" : "corrupt");
	}
	const { width, height, channels, pixels } = out;
	const n = width * height;
	if (n > maxPixels || n <= 0 || pixels.length < n * channels) return none(n > maxPixels ? "limit" : "corrupt");
	const gray = new Uint8Array(n);
	if (channels === 1) gray.set(pixels.subarray(0, n));
	else if (channels === 2) for (let i = 0; i < n; i++) gray[i] = pixels[2 * i]!;
	else if (channels === 3 || (channels === 4 && img.channels !== 4))
		// colour (with alpha when the PDF does not call it CMYK)
		for (let i = 0, q = 0; i < n; i++, q += channels)
			gray[i] = (77 * pixels[q]! + 150 * pixels[q + 1]! + 29 * pixels[q + 2]! + 128) >> 8;
	else if (channels === 4)
		for (let i = 0, q = 0; i < n; i++, q += 4)
			gray[i] =
				255 -
				Math.min(255, (77 * pixels[q]! + 150 * pixels[q + 1]! + 29 * pixels[q + 2]!) / 256 + pixels[q + 3]!);
	else return none("unsupported");
	return { ...img, kind: "raw", width, height, channels: 1, bpc: 8, bytes: gray };
};

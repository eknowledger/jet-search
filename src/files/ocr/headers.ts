/**
 * Picture sizes read from the file's own header, the size a decoder will really allocate, so every pixel cap is
 * checked before anything is decoded. Strict: a header that does not parse, or a page image whose header
 * disagrees with the size the PDF declares, is refused rather than guessed.
 */

export type Size = { width: number; height: number };
/** A JPEG 2000 image's size and its number of components. */
export type JpxSize = Size & { components: number };

/** Components a JPEG 2000 page image may have: gray, gray and alpha, colour, CMYK or colour and alpha. */
export const JPX_MAX_COMPONENTS = 4;

const u16be = (b: Uint8Array, i: number): number => (b[i]! << 8) | b[i + 1]!;
const u16le = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8);
const u32be = (b: Uint8Array, i: number): number =>
	((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const u32le = (b: Uint8Array, i: number): number =>
	(b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;

/**
 * The frame size of a JPEG: the first SOF segment (SOF0 to SOF15, not DHT, JPG or DAC), walking the marker
 * segments from SOI. Stops at SOS (no frame before the scan), at a byte that is not a marker, or at the end.
 */
export const jpegSize = (b: Uint8Array): Size | null => {
	if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
	let i = 2;
	while (i + 4 <= b.length) {
		if (b[i] !== 0xff) return null;
		let m = b[i + 1]!;
		// fill bytes before a marker
		while (m === 0xff && i + 2 < b.length) {
			i++;
			m = b[i + 1]!;
		}
		if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
			i += 2;
			continue;
		}
		if (m === 0xd9 || m === 0xda) return null;
		const len = u16be(b, i + 2);
		if (len < 2 || i + 2 + len > b.length) return null;
		if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
			if (len < 8) return null;
			const height = u16be(b, i + 5);
			const width = u16be(b, i + 7);
			return width > 0 && height > 0 ? { width, height } : null;
		}
		i += 2 + len;
	}
	return null;
};

/** The size of an image file: PNG, GIF, BMP, WebP or JPEG; null for anything else (TIFF and HEIC are not read). */
export const imageSize = (b: Uint8Array): Size | null => {
	if (b.length >= 24 && u32be(b, 0) === 0x89504e47 && u32be(b, 4) === 0x0d0a1a0a && u32be(b, 12) === 0x49484452) {
		const width = u32be(b, 16);
		const height = u32be(b, 20);
		return width > 0 && height > 0 && width < 2 ** 31 && height < 2 ** 31 ? { width, height } : null;
	}
	if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
		const width = u16le(b, 6);
		const height = u16le(b, 8);
		return width > 0 && height > 0 ? { width, height } : null;
	}
	if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4d) {
		const width = Math.abs(u32le(b, 18) | 0);
		const height = Math.abs(u32le(b, 22) | 0);
		return width > 0 && height > 0 ? { width, height } : null;
	}
	if (b.length >= 30 && u32be(b, 0) === 0x52494646 && u32be(b, 8) === 0x57454250) {
		const kind = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
		if (kind === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)
			return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
		if (kind === "VP8L" && b[20] === 0x2f) {
			const v = u32le(b, 21);
			return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 };
		}
		if (kind === "VP8X")
			return {
				width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
				height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
			};
		return null;
	}
	return jpegSize(b);
};

/** The image size in a SIZ segment that starts at `p` (the FF51 marker). */
const sizAt = (b: Uint8Array, p: number): JpxSize | null => {
	if (p + 42 > b.length || b[p] !== 0xff || b[p + 1] !== 0x51) return null;
	const lsiz = u16be(b, p + 2);
	const x = u32be(b, p + 6);
	const y = u32be(b, p + 10);
	const x0 = u32be(b, p + 14);
	const y0 = u32be(b, p + 18);
	const comps = u16be(b, p + 38);
	if (lsiz !== 38 + 3 * comps || comps < 1 || comps > JPX_MAX_COMPONENTS || x0 >= x || y0 >= y) return null;
	return { width: x - x0, height: y - y0, components: comps };
};

/**
 * The size and components of a JPEG 2000 image (at most JPX_MAX_COMPONENTS): a raw codestream (SOC FF4F, then SIZ FF51 at once), or a JP2 file whose boxes
 * are walked to the contiguous codestream box (jp2c), which must start the same way. Nothing else is accepted.
 */
export const jpxSize = (b: Uint8Array): JpxSize | null => {
	if (b.length >= 4 && b[0] === 0xff && b[1] === 0x4f) return sizAt(b, 2);
	// JP2 signature box: length 12, type "jP  ", content 0D0A870A
	if (b.length < 12 || u32be(b, 0) !== 12 || u32be(b, 4) !== 0x6a502020 || u32be(b, 8) !== 0x0d0a870a) return null;
	let p = 12;
	for (let n = 0; n < 64 && p + 8 <= b.length; n++) {
		let len = u32be(b, p);
		const type = u32be(b, p + 4);
		let head = 8;
		if (len === 1) {
			if (p + 16 > b.length || u32be(b, p + 8) !== 0) return null;
			len = u32be(b, p + 12);
			head = 16;
		} else if (len === 0) len = b.length - p;
		if (len < head || p + len > b.length) return null;
		if (type === 0x6a703263) {
			const c = p + head;
			return b[c] === 0xff && b[c + 1] === 0x4f ? sizAt(b, c + 2) : null;
		}
		p += len;
	}
	return null;
};

/**
 * The size to decode a scanned page's image at: its header's, which must be the size the PDF declares (a JPEG
 * or JPEG 2000 whose header says otherwise is refused). Raw rows are the declared size by construction.
 */
export const pageSize = (kind: "jpeg" | "jpx" | "raw", bytes: Uint8Array, declared: Size): JpxSize => {
	if (kind === "raw") return { ...declared, components: 1 };
	const s: JpxSize | null =
		kind === "jpeg" ? ((j) => (j ? { ...j, components: 3 } : null))(jpegSize(bytes)) : jpxSize(bytes);
	if (!s) throw new Error(`the page's ${kind === "jpeg" ? "JPEG" : "JPEG 2000"} header cannot be read`);
	if (s.width !== declared.width || s.height !== declared.height)
		throw new Error(`the page image's header (${s.width} x ${s.height}) disagrees with its size in the PDF`);
	return s;
};

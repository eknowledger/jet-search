/**
 * The images of a scanned page, for OCR: finds the image XObjects (and inline images) a page draws, keeps those that
 * cover most of the page, and decodes them as far as OCR needs: JPEG passes through, other images become 1-bit or
 * 8-bit gray rows. Image data is read only for the images handed out. Bounded by a pixel cap, the deadline and the
 * decompression budget.
 */
import type { PdfDoc } from "./doc";
import { CC, Cmd, EOF, Lexer, Stream, type PdfDict, type PdfObj, type Tok } from "./lexer";

export type ScanImage = {
	/**
	 * "jpeg": `bytes` is a JPEG file; "jpx": `bytes` is a JPEG 2000 codestream or JP2 file (the OCR worker
	 * decodes it with the OpenJPEG build in the OCR pack); "raw": rows of gray pixels; "none": not handed out, see `reason`.
	 */
	kind: "jpeg" | "jpx" | "raw" | "none";
	width: number;
	height: number;
	/** JPEG or JPEG 2000 bytes, or raw rows (top row first). */
	bytes: Uint8Array;
	/** Raw: always 1 (gray). JPEG and JPEG 2000: the components the PDF declares (1 gray, 3 colour, 4 CMYK), when it does. */
	channels?: number;
	/** Raw: 1 = packed bits, MSB first, rows padded to a byte, 1 = white; 8 = one byte per pixel, 0 = black, 255 = white. */
	bpc?: number;
	/** The image's own filter as the file names it ("DCTDecode", "CCITTFaxDecode", ..., "none"). */
	filter: string;
	reason?: "limit" | "timeout" | "unsupported" | "corrupt";
	/** The image's unit square mapped to the page (points): [a b c d e f]; the first row is at the top for a plain placement. */
	matrix: number[];
	/** Where it lands on the page: [x0, y0, x1, y1] in points. */
	box: number[];
	/** The page's /Rotate (0, 90, 180, 270): turn the image by this much clockwise to read it upright. */
	rotate: number;
	inline?: boolean;
	/**
	 * What the layer is likely to hold, best for OCR first: "text" (1-bit images and masks: the text of layered scans),
	 * then "gray", then "color" (on layered scans usually the background with the text taken out).
	 */
	role: "text" | "gray" | "color";
	/** Found as the soft mask (/SMask) or the stencil mask (/Mask) of another image, at that image's place. */
	layer?: "smask" | "mask";
	/** In probe mode: how the image is stored ("bpc 1 gray mask"). */
	info?: string;
};

export type ScanImageOptions = {
	/** Most pixels handed out for one page (default 40 M). */
	maxPixels?: number;
	/** `performance.now()` value after which decoding stops; 0 = none. */
	deadline?: number;
	/** Most bytes any decompression of one image may produce (default 256 MiB). */
	maxInflatedBytes?: number;
	/** Share of the page the kept images must cover together (default 0.4). */
	minCover?: number;
	/** Only describe the images (filter, size), do not read or decode their data. */
	probe?: boolean;
};

/** Bilevel decoders, wired in by the caller (CCITT and JBIG2 live in their own modules). */
export type BilevelDecoders = {
	ccitt: (data: Uint8Array, parms: PdfDict, limits: { maxBytes: number; deadline: number }) => Uint8Array;
	jbig2: (
		data: Uint8Array,
		globals: Uint8Array | null,
		limits: { maxPixels: number; deadline: number },
	) => { width: number; height: number; data: Uint8Array };
};

type Mat = number[];
const mul = (a: Mat, b: Mat): Mat => [
	a[0]! * b[0]! + a[1]! * b[2]!,
	a[0]! * b[1]! + a[1]! * b[3]!,
	a[2]! * b[0]! + a[3]! * b[2]!,
	a[2]! * b[1]! + a[3]! * b[3]!,
	a[4]! * b[0]! + a[5]! * b[2]! + b[4]!,
	a[4]! * b[1]! + a[5]! * b[3]! + b[5]!,
];
const boxOf = (m: Mat): number[] => {
	const xs = [m[4]!, m[4]! + m[0]!, m[4]! + m[2]!, m[4]! + m[0]! + m[2]!];
	const ys = [m[5]!, m[5]! + m[1]!, m[5]! + m[3]!, m[5]! + m[1]! + m[3]!];
	return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

type Found = {
	stream: Stream;
	m: Mat;
	inline: boolean;
	layer?: "smask" | "mask";
	role?: ScanImage["role"];
	/** Has a 1-bit mask layer: then the mask holds the shapes and this image only their colour. */
	masked?: boolean;
};

/** Inline image keys and names in their short forms. */
const INLINE_KEYS: Record<string, string> = {
	W: "Width",
	H: "Height",
	BPC: "BitsPerComponent",
	CS: "ColorSpace",
	F: "Filter",
	DP: "DecodeParms",
	IM: "ImageMask",
	D: "Decode",
	I: "Interpolate",
};
const INLINE_NAMES: Record<string, string> = {
	"/G": "/DeviceGray",
	"/RGB": "/DeviceRGB",
	"/CMYK": "/DeviceCMYK",
	"/I": "/Indexed",
	"/AHx": "/ASCIIHexDecode",
	"/A85": "/ASCII85Decode",
	"/LZW": "/LZWDecode",
	"/Fl": "/FlateDecode",
	"/RL": "/RunLengthDecode",
	"/CCF": "/CCITTFaxDecode",
	"/DCT": "/DCTDecode",
};
const longName = (v: PdfObj): PdfObj =>
	typeof v === "string" ? (INLINE_NAMES[v] ?? v) : Array.isArray(v) ? v.map(longName) : v;

/** Walks a content stream for the images it draws, with their placement (q/Q, cm, forms up to 4 deep). */
const findImages = (
	doc: PdfDoc,
	data: Uint8Array,
	res: PdfDict,
	ctm0: Mat,
	depth: number,
	out: Found[],
	deadline: number,
): void => {
	if (depth > 4 || out.length > 500) return;
	const lx = new Lexer(data);
	const ops: Tok[] = [];
	const stack: Mat[] = [];
	let ctm = ctm0;
	let guard = 0;
	const xobj = doc.get(res && res.XObject) as PdfDict | null;
	const num = (i: number): number => {
		const v = ops[ops.length - 6 + i];
		return typeof v === "number" ? v : 0;
	};
	for (;;) {
		const t = lx.read();
		if (t === EOF) break;
		if (++guard > 5e6 || (deadline && (guard & 4095) === 0 && performance.now() > deadline)) break;
		if (!(t instanceof Cmd)) {
			ops.push(t);
			if (ops.length > 16) ops.shift();
			continue;
		}
		switch (t.c) {
			case "q":
				if (stack.length < 64) stack.push(ctm);
				break;
			case "Q":
				if (stack.length) ctm = stack.pop()!;
				break;
			case "cm":
				if (ops.length >= 6) ctm = mul([num(0), num(1), num(2), num(3), num(4), num(5)], ctm);
				break;
			case "Do": {
				const nm = ops[ops.length - 1];
				const x = xobj && typeof nm === "string" ? doc.get(xobj[nm.slice(1)]) : null;
				if (x instanceof Stream) {
					if (x.dict.Subtype === "/Image") out.push({ stream: x, m: ctm, inline: false });
					else if (x.dict.Subtype === "/Form") {
						const fm = doc.get(x.dict.Matrix);
						const m =
							Array.isArray(fm) && fm.length === 6 ? mul(fm.map((v) => doc.get(v)) as Mat, ctm) : ctm;
						try {
							findImages(
								doc,
								doc.decode(x),
								(doc.get(x.dict.Resources) || res) as PdfDict,
								m,
								depth + 1,
								out,
								deadline,
							);
						} catch {
							/* a broken form does not stop the page */
						}
					}
				}
				break;
			}
			case "BI": {
				// inline image: key/value pairs up to ID, then the data up to EI
				const dict: PdfDict = {};
				for (let k = 0; k < 64; k++) {
					const key = lx.read();
					if (key === EOF || (key instanceof Cmd && key.c === "ID")) break;
					const v = lx.read();
					if (typeof key === "string" && key[0] === "/" && !(v instanceof Cmd)) {
						const kn = key.slice(1);
						dict[INLINE_KEYS[kn] ?? kn] = longName(v);
					}
				}
				const b = data;
				let p = lx.p + 1;
				const start = p;
				while (
					p + 2 < b.length &&
					!(
						b[p] === 69 &&
						b[p + 1] === 73 &&
						CC[b[p - 1]!] === 1 &&
						(p + 2 >= b.length || CC[b[p + 2]!] === 1)
					)
				)
					p++;
				lx.p = p + 2;
				out.push({
					stream: new Stream(dict, b.subarray(start, Math.max(start, p - 1)), -1, 0),
					m: ctm,
					inline: true,
				});
				break;
			}
			default:
				break;
		}
		ops.length = 0;
	}
};

type ColorSpace = {
	n: number;
	kind: "gray" | "rgb" | "cmyk" | "lab" | "ink" | "indexed";
	base?: ColorSpace;
	palette?: Uint8Array;
	hival?: number;
};

const colorSpace = (doc: PdfDoc, v: PdfObj, depth = 0): ColorSpace | null => {
	v = doc.get(v);
	if (depth > 4) return null;
	if (typeof v === "string") {
		switch (v) {
			case "/DeviceGray":
			case "/CalGray":
			case "/G":
				return { n: 1, kind: "gray" };
			case "/DeviceRGB":
			case "/CalRGB":
			case "/RGB":
				return { n: 3, kind: "rgb" };
			case "/DeviceCMYK":
			case "/CMYK":
				return { n: 4, kind: "cmyk" };
			default:
				return null;
		}
	}
	if (!Array.isArray(v) || !v.length) return null;
	const head = doc.get(v[0]);
	if (v.length === 1) return colorSpace(doc, head, depth + 1);
	switch (head) {
		case "/ICCBased": {
			const s = doc.get(v[1]);
			const n = s instanceof Stream ? doc.get(s.dict.N) : null;
			if (n === 1) return { n: 1, kind: "gray" };
			if (n === 3) return { n: 3, kind: "rgb" };
			if (n === 4) return { n: 4, kind: "cmyk" };
			return s instanceof Stream ? colorSpace(doc, s.dict.Alternate, depth + 1) : null;
		}
		case "/CalGray":
			return { n: 1, kind: "gray" };
		case "/CalRGB":
			return { n: 3, kind: "rgb" };
		case "/Lab":
			return { n: 3, kind: "lab" };
		case "/Separation":
			return { n: 1, kind: "ink" };
		case "/DeviceN": {
			const names = doc.get(v[1]);
			return { n: Array.isArray(names) ? Math.max(1, names.length) : 1, kind: "ink" };
		}
		case "/Indexed":
		case "/I": {
			const base = colorSpace(doc, v[1], depth + 1);
			const hival = doc.get(v[2]);
			let lut = doc.get(v[3]);
			if (lut instanceof Stream) lut = doc.decode(lut);
			if (!base || typeof hival !== "number" || !(lut instanceof Uint8Array)) return null;
			return { n: 1, kind: "indexed", base, palette: lut, hival: Math.max(0, Math.min(255, hival | 0)) };
		}
		default:
			return null;
	}
};

/** One pixel's components (0..1 after /Decode) to a gray byte. */
const toGray = (cs: ColorSpace, c: number[]): number => {
	switch (cs.kind) {
		case "gray":
			return c[0]! * 255;
		case "rgb":
			return (0.299 * c[0]! + 0.587 * c[1]! + 0.114 * c[2]!) * 255;
		case "cmyk":
			return 255 * (1 - Math.min(1, 0.3 * c[0]! + 0.59 * c[1]! + 0.11 * c[2]! + c[3]!));
		case "lab":
			return (c[0]! / 100) * 255;
		default: {
			let s = 0;
			for (const x of c) s += x;
			return 255 * (1 - Math.min(1, s / c.length));
		}
	}
};

/** Samples to 8-bit gray rows, through /Decode and the colour space (indexed palettes included). */
const grayRows = (
	src: Uint8Array,
	w: number,
	h: number,
	bpc: number,
	cs: ColorSpace,
	decode: number[] | null,
): Uint8Array => {
	const n = cs.n,
		max = (1 << bpc) - 1,
		rowBytes = (w * n * bpc + 7) >> 3;
	const out = new Uint8Array(w * h);
	const dmin: number[] = [],
		dk: number[] = [];
	for (let k = 0; k < n; k++) {
		const lo = decode && decode.length >= 2 * n ? decode[2 * k]! : cs.kind === "indexed" ? 0 : 0;
		const hi = decode && decode.length >= 2 * n ? decode[2 * k + 1]! : cs.kind === "indexed" ? max : 1;
		dmin.push(lo);
		dk.push((hi - lo) / max);
	}
	const comps = Array.from({ length: n }, () => 0);
	const base = cs.base,
		pal = cs.palette,
		bn = base ? base.n : 0;
	// gray of every palette entry, once
	let lut: Uint8Array | null = null;
	if (cs.kind === "indexed" && base && pal) {
		lut = new Uint8Array(256);
		const bc = Array.from({ length: bn }, () => 0);
		for (let i = 0; i <= cs.hival!; i++) {
			for (let k = 0; k < bn; k++)
				bc[k] = (pal[i * bn + k] ?? 0) / (base.kind === "lab" && k === 0 ? 255 / 100 : 255);
			lut[i] = Math.max(0, Math.min(255, Math.round(toGray(base, bc))));
		}
	}
	// fast paths: one component through a 256-entry table (gray, indexed, ink, any /Decode), plain 8-bit RGB
	if (n === 1 && bpc <= 8) {
		const level = new Uint8Array(max + 1);
		for (let s = 0; s <= max; s++) {
			const v = dmin[0]! + s * dk[0]!;
			const g = lut ? lut[Math.max(0, Math.min(cs.hival!, Math.round(v)))]! : toGray(cs, [v]);
			level[s] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
		}
		if (bpc === 8) {
			for (let y = 0; y < h; y++) {
				const row = y * rowBytes,
					o = y * w;
				for (let x = 0; x < w; x++) out[o + x] = level[src[row + x] ?? 0]!;
			}
			return out;
		}
		const per = 8 / bpc;
		for (let y = 0; y < h; y++) {
			const row = y * rowBytes,
				o = y * w;
			for (let x = 0; x < w; x++) {
				const byte = src[row + ((x / per) | 0)] ?? 0;
				out[o + x] = level[(byte >> (8 - bpc - (x % per) * bpc)) & max]!;
			}
		}
		return out;
	}
	if (cs.kind === "rgb" && bpc === 8 && !decode) {
		for (let i = 0, y = 0; y < h; y++) {
			const row = y * rowBytes;
			for (let x = 0; x < w; x++, i++) {
				const q = row + 3 * x;
				out[i] = (77 * (src[q] ?? 0) + 150 * (src[q + 1] ?? 0) + 29 * (src[q + 2] ?? 0) + 128) >> 8;
			}
		}
		return out;
	}
	for (let y = 0; y < h; y++) {
		const row = y * rowBytes;
		let bit = 0;
		for (let x = 0; x < w; x++) {
			for (let k = 0; k < n; k++) {
				let s: number;
				if (bpc === 8) s = src[row + x * n + k] ?? 0;
				else if (bpc === 16) s = src[row + 2 * (x * n + k)] ?? 0;
				else {
					const byte = src[row + (bit >> 3)] ?? 0;
					s = (byte >> (8 - bpc - (bit & 7))) & max;
					bit += bpc;
				}
				comps[k] = bpc === 16 ? dmin[k]! + (s * 257 * (dk[k]! * max)) / 65535 : dmin[k]! + s * dk[k]!;
			}
			const g = lut ? lut[Math.max(0, Math.min(cs.hival!, Math.round(comps[0]!)))]! : toGray(cs, comps);
			out[y * w + x] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
		}
	}
	return out;
};

/** 1-bit samples to packed rows where 1 = white: `invert` when a set sample means black (masks, ink, a 1 0 /Decode). */
const bitRows = (src: Uint8Array, w: number, h: number, invert: boolean): Uint8Array => {
	const rb = (w + 7) >> 3;
	const out = new Uint8Array(rb * h);
	out.set(src.subarray(0, Math.min(src.length, out.length)));
	if (invert) for (let i = 0; i < out.length; i++) out[i] = out[i]! ^ 0xff;
	return out;
};

const FILTER_NAME = (f: string | null): string => (f ? f.slice(1) : "none");

/** Decodes one found image. */
const decodeImage = (
	doc: PdfDoc,
	f: Found,
	rotate: number,
	pixelsLeft: number,
	opts: Required<Omit<ScanImageOptions, "probe" | "minCover">>,
	probe: boolean,
	dec: BilevelDecoders | null,
): ScanImage => {
	const d = f.stream.dict;
	const g = (k: string): PdfObj => doc.get(d[k]);
	const w = (g("Width") as number) | 0,
		h = (g("Height") as number) | 0;
	// a stencil /Mask paints where its samples are 0, like an image mask; a soft mask is opacity: 1 is ink
	const mask = g("ImageMask") === true || f.layer === "mask";
	const soft = f.layer === "smask";
	const filters = g("Filter");
	const last = Array.isArray(filters) ? doc.get(filters[filters.length - 1]) : filters;
	const lastName = typeof last === "string" ? last : null;
	const base: ScanImage = {
		kind: "none",
		width: w,
		height: h,
		bytes: new Uint8Array(0),
		filter: FILTER_NAME(lastName),
		matrix: f.m,
		box: boxOf(f.m),
		rotate,
		role: f.role ?? "color",
	};
	if (f.inline) base.inline = true;
	if (f.layer) base.layer = f.layer;
	if (w <= 0 || h <= 0) return { ...base, reason: "corrupt" };
	if (w * h > pixelsLeft) return { ...base, reason: "limit" };
	if (probe) {
		const cs0 = doc.get(d.ColorSpace);
		const head = Array.isArray(cs0) ? doc.get(cs0[0]) : cs0;
		const bits = g("BitsPerComponent");
		const csName = typeof head === "string" ? head.slice(1) : "?";
		return { ...base, info: `bpc ${typeof bits === "number" ? bits : "?"} ${mask ? "mask" : csName}` };
	}
	if (opts.deadline && performance.now() > opts.deadline) return { ...base, reason: "timeout" };
	const cs = mask ? { n: 1, kind: "gray" as const } : colorSpace(doc, g("ColorSpace"));
	let bpc = mask ? 1 : (g("BitsPerComponent") as number) | 0;
	const n = cs ? cs.n : 1;
	const rowBytes = (w * n * (bpc || 8) + 7) >> 3;
	const maxOut = Math.min(opts.maxInflatedBytes, (rowBytes + 1) * h + 4096);
	let r: { data: Uint8Array; filter: string | null; parms: PdfObj };
	try {
		r = doc.decodeFilters(f.stream, maxOut);
	} catch {
		return { ...base, reason: "corrupt" };
	}
	const parms = (r.parms || {}) as PdfDict;
	let data = r.data;
	if (r.filter === "/DCTDecode" || r.filter === "/DCT") {
		return { ...base, kind: "jpeg", bytes: data, channels: cs ? cs.n : 3 };
	}
	if (r.filter === "/JPXDecode") {
		const jpx: ScanImage = { ...base, kind: "jpx", bytes: data };
		if (cs) jpx.channels = cs.n;
		return jpx;
	}
	if (r.filter === "/CCITTFaxDecode" || r.filter === "/CCF") {
		if (!dec) return { ...base, reason: "unsupported" };
		const p: PdfDict = {};
		for (const k of Object.keys(parms)) p[k] = doc.get(parms[k]);
		if (p.Columns === undefined) p.Columns = w;
		if (p.Rows === undefined) p.Rows = h;
		try {
			data = dec.ccitt(data, p, { maxBytes: ((w + 7) >> 3) * h, deadline: opts.deadline });
		} catch {
			return { ...base, reason: "corrupt" };
		}
		bpc = 1;
	} else if (r.filter === "/JBIG2Decode") {
		if (!dec) return { ...base, reason: "unsupported" };
		const gl = doc.get(parms.JBIG2Globals);
		try {
			const out = dec.jbig2(data, gl instanceof Stream ? doc.decode(gl) : null, {
				maxPixels: pixelsLeft,
				deadline: opts.deadline,
			});
			data = out.data;
		} catch {
			return { ...base, reason: "corrupt" };
		}
		bpc = 1;
	} else if (r.filter !== null) return { ...base, reason: "unsupported" };
	if (!cs) return { ...base, reason: "unsupported" };
	if (![1, 2, 4, 8, 16].includes(bpc)) return { ...base, reason: "unsupported" };
	const dv = g("Decode");
	const decode = Array.isArray(dv) ? dv.map((x) => doc.get(x) as number) : null;
	if (n === 1 && bpc === 1 && cs.kind !== "indexed") {
		const flip = decode && decode.length >= 2 && decode[0]! > decode[1]!;
		// gray and masks (0 marks the page): a set bit is white; a separation: a set bit is ink
		const inkOnSet = cs.kind === "ink" || soft;
		return {
			...base,
			kind: "raw",
			channels: 1,
			bpc: 1,
			bytes: bitRows(data, w, h, inkOnSet !== !!flip),
		};
	}
	const gray = grayRows(data, w, h, bpc, cs, decode);
	if (soft) for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i]!;
	return { ...base, kind: "raw", channels: 1, bpc: 8, bytes: gray };
};

/** Raw strips of one width placed one under the other with the same horizontal placement: one image, top strip first. */
const stitch = (imgs: ScanImage[]): ScanImage[] => {
	if (imgs.length < 2 || imgs.some((x) => x.kind !== "raw")) return imgs;
	const a = imgs[0]!;
	const plain = (x: ScanImage): boolean =>
		Math.abs(x.matrix[1]!) < 1e-6 && Math.abs(x.matrix[2]!) < 1e-6 && x.matrix[0]! > 0 && x.matrix[3]! > 0;
	if (!imgs.every((x) => plain(x) && x.width === a.width && x.bpc === a.bpc)) return imgs;
	const tol = Math.max(1, a.matrix[0]! * 0.01);
	if (!imgs.every((x) => Math.abs(x.matrix[0]! - a.matrix[0]!) < tol && Math.abs(x.matrix[4]! - a.matrix[4]!) < tol))
		return imgs;
	const order = imgs.slice().sort((x, y) => y.box[3]! - x.box[3]!);
	for (let i = 1; i < order.length; i++) {
		const gap = order[i - 1]!.box[1]! - order[i]!.box[3]!;
		if (Math.abs(gap) > Math.max(1, order[i]!.matrix[3]! * 0.05)) return imgs;
	}
	const rows = order.reduce((s, x) => s + x.height, 0);
	const bytes = new Uint8Array(order.reduce((s, x) => s + x.bytes.length, 0));
	let q = 0;
	for (const x of order) {
		bytes.set(x.bytes, q);
		q += x.bytes.length;
	}
	const top = order[0]!,
		bottom = order[order.length - 1]!;
	const box = [a.box[0]!, bottom.box[1]!, a.box[2]!, top.box[3]!];
	return [
		{
			...top,
			height: rows,
			bytes,
			box,
			matrix: [box[2]! - box[0]!, 0, 0, box[3]! - box[1]!, box[0]!, box[1]!],
		},
	];
};

/** The images that cover most of page `pageNo` (1-based), decoded for OCR; empty when the page is not a scan. */
export const scanImages = (
	doc: PdfDoc,
	pageNo: number,
	opts: ScanImageOptions = {},
	dec: BilevelDecoders | null = null,
): ScanImage[] => {
	const o = {
		maxPixels: opts.maxPixels ?? 40e6,
		deadline: opts.deadline ?? 0,
		maxInflatedBytes: opts.maxInflatedBytes ?? 1 << 28,
	};
	const minCover = opts.minCover ?? 0.4;
	const pr = doc.pageList()[pageNo - 1];
	if (!pr) return [];
	const { dict, inh } = pr;
	const res = (doc.get(dict.Resources || inh.Resources) || {}) as PdfDict;
	const pb = (doc.get(inh.CropBox) || doc.get(inh.MediaBox) || [0, 0, 612, 792]) as PdfObj[];
	const nb = pb.map((v) => doc.get(v) as number);
	const px0 = Math.min(nb[0]!, nb[2]!),
		px1 = Math.max(nb[0]!, nb[2]!),
		py0 = Math.min(nb[1]!, nb[3]!),
		py1 = Math.max(nb[1]!, nb[3]!);
	const pageArea = (px1 - px0) * (py1 - py0) || 612 * 792;
	const rot = doc.get(inh.Rotate);
	const rotate = typeof rot === "number" ? (((Math.round(rot / 90) * 90) % 360) + 360) % 360 : 0;
	const contents = doc.get(dict.Contents);
	const parts: Stream[] = [];
	if (contents instanceof Stream) parts.push(contents);
	else if (Array.isArray(contents))
		for (const c of contents) {
			const s = doc.get(c);
			if (s instanceof Stream) parts.push(s);
		}
	const found: Found[] = [];
	for (const s of parts) {
		try {
			findImages(doc, doc.decode(s, false), res, [1, 0, 0, 1, 0, 0], 0, found, o.deadline);
		} catch {
			/* a broken part does not stop the page */
		}
	}
	// keep the images that take a real share of the page, once each
	const seen = new Set<Stream>();
	const kept: { f: Found; area: number }[] = [];
	for (const f of found) {
		if (seen.has(f.stream)) continue;
		seen.add(f.stream);
		const b = boxOf(f.m);
		const area =
			Math.max(0, Math.min(b[2]!, px1) - Math.max(b[0]!, px0)) *
			Math.max(0, Math.min(b[3]!, py1) - Math.max(b[1]!, py0));
		if (area >= 0.005 * pageArea && kept.length < 400) kept.push({ f, area });
	}
	const cover = kept.reduce((s, k) => s + k.area, 0) / pageArea;
	if (cover < minCover) return [];
	// layered scans: a 1-bit soft mask or stencil mask of an image (the text of the page) is a layer of its own, at the
	// image's place; 8-bit soft masks are transparency, not text, and are left out
	const oneBit = (st: Stream): boolean => {
		const d = st.dict;
		const flt = doc.get(d.Filter);
		const last = Array.isArray(flt) ? doc.get(flt[flt.length - 1]) : flt;
		return (
			doc.get(d.ImageMask) === true ||
			doc.get(d.BitsPerComponent) === 1 ||
			last === "/CCITTFaxDecode" ||
			last === "/CCF" ||
			last === "/JBIG2Decode"
		);
	};
	const cands: { f: Found; area: number }[] = [];
	for (const k of kept) {
		cands.push(k);
		for (const key of ["SMask", "Mask"] as const) {
			const ms = doc.get(k.f.stream.dict[key]);
			if (ms instanceof Stream && !seen.has(ms) && (key === "Mask" || oneBit(ms))) {
				seen.add(ms);
				k.f.masked = true;
				cands.push({
					f: { stream: ms, m: k.f.m, inline: false, layer: key === "SMask" ? "smask" : "mask" },
					area: k.area,
				});
			}
		}
	}
	// rank by what OCR can read: 1-bit text layers first, then gray, then colour; larger first within a rank
	const roleOf = (f: Found): ScanImage["role"] => {
		const d = f.stream.dict;
		if (f.layer || (!f.masked && oneBit(f.stream))) return "text";
		const cs = colorSpace(doc, d.ColorSpace);
		return cs && cs.n === 1 && cs.kind !== "indexed"
			? "gray"
			: cs && cs.kind === "indexed" && cs.base?.n === 1
				? "gray"
				: "color";
	};
	const RANK = { text: 0, gray: 1, color: 2 };
	for (const c of cands) c.f.role = roleOf(c.f);
	const ranked = cands
		.map((c, i) => ({ ...c, i }))
		.sort((a, b) => RANK[a.f.role!] - RANK[b.f.role!] || b.area - a.area || a.i - b.i);
	let left = o.maxPixels;
	const out: ScanImage[] = [];
	for (const { f } of ranked) {
		const img = decodeImage(doc, f, rotate, left, o, !!opts.probe, dec);
		if (img.kind !== "none" || opts.probe) left -= img.width * img.height;
		out.push(img);
	}
	if (opts.probe) return out;
	// strips of one layer are joined; layers stay apart, in rank order
	const layers: ScanImage[] = [];
	for (const role of ["text", "gray", "color"] as const) {
		const group = out.filter((x) => x.role === role);
		layers.push(...(group.length > 1 && group.every((x) => x.kind === "raw") ? stitch(group) : group));
	}
	return layers;
};

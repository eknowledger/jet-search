/**
 * Text drawn in Windows metafiles (EMF and WMF pictures, also gzip-compressed .emz and .wmz), as Office files
 * embed them for charts, diagrams and pasted drawings. Read: EMF EMR_EXTTEXTOUTW/A, EMR_SMALLTEXTOUT and the
 * DrawString records of EMF+ (in EMR_COMMENT); WMF META_TEXTOUT and META_EXTTEXTOUT, 8-bit text in the
 * character set of the last font created. Fragments on one baseline are joined, a new baseline starts a line.
 * Bounded: every record must fit in what is left, the record count and the characters are capped, the
 * budget's deadline is checked as it goes.
 */

import { makeBudget, type Budget } from "../common/budget";
import { inflateRaw } from "../common/inflate";

const u16 = (b: Uint8Array, o: number): number => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const i16 = (b: Uint8Array, o: number): number => (u16(b, o) << 16) >> 16;
const u32 = (b: Uint8Array, o: number): number =>
	((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0;
const i32 = (b: Uint8Array, o: number): number => u32(b, o) | 0;

const MAX_RECORDS = 1_000_000;
const MAX_CHARS = 1 << 20;

/** Windows font character sets to TextDecoder labels. */
const CHARSET: Record<number, string> = {
	0: "windows-1252",
	77: "macintosh",
	128: "shift_jis",
	129: "euc-kr",
	134: "gbk",
	136: "big5",
	161: "windows-1253",
	162: "windows-1254",
	163: "windows-1258",
	177: "windows-1255",
	178: "windows-1256",
	186: "windows-1257",
	204: "windows-1251",
	222: "windows-874",
	238: "windows-1250",
};
const decoders = new Map<string, TextDecoder>();
const dec = (label: string): TextDecoder => {
	let d = decoders.get(label);
	if (!d) {
		d = new TextDecoder(label);
		decoders.set(label, d);
	}
	return d;
};
const d16 = new TextDecoder("utf-16le");

/** Collects drawn fragments into lines: same baseline joins, a new baseline starts a line. */
class Lines {
	private readonly out: string[] = [];
	private line = "";
	private lastY = NaN;
	private lastLen = 0;
	private chars = 0;

	add(text: string, y: number): void {
		// eslint-disable-next-line no-control-regex -- control characters in drawn strings are layout bytes
		const t = text.replace(/[\u0000-\u001f\ufffd]/g, " ");
		if (!t.trim() || this.chars > MAX_CHARS) return;
		this.chars += t.length;
		if (Math.abs(y - this.lastY) <= 2) {
			// single glyphs drawn one by one make one word; longer runs are words or phrases
			this.line += this.lastLen === 1 && t.length === 1 ? t : " " + t;
		} else {
			if (this.line.trim()) this.out.push(this.line.trim());
			this.line = t;
		}
		this.lastY = y;
		this.lastLen = t.length;
	}

	text(): string {
		if (this.line.trim()) this.out.push(this.line.trim());
		this.line = "";
		return this.out.join("\n");
	}
}

export const isGzip = (b: Uint8Array): boolean => b[0] === 0x1f && b[1] === 0x8b;

/** The bytes of a gzip member (the .emz/.wmz form), inflated under a cap; null when it is not gzip. */
export const gunzip = (b: Uint8Array, maxOut: number): Uint8Array | null => {
	if (b.length < 18 || b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 8) return null;
	const flg = b[3]!;
	let p = 10;
	if (flg & 4) p += 2 + u16(b, p);
	if (flg & 8) while (p < b.length && b[p++] !== 0);
	if (flg & 16) while (p < b.length && b[p++] !== 0);
	if (flg & 2) p += 2;
	if (p >= b.length) return null;
	return inflateRaw(b.subarray(p), maxOut);
};

const emfPlusStrings = (b: Uint8Array, start: number, end: number, lines: Lines, budget: Budget): void => {
	// EMR_COMMENT: type, size, dataSize, then "EMF+" (0x2B464D45) and EMF+ records
	let p = start;
	while (p + 12 <= end) {
		budget.tick();
		const type = u16(b, p);
		const size = u32(b, p + 4);
		const dataSize = u32(b, p + 8);
		if (size < 12 || p + size > end || dataSize > size - 12) return;
		if (type === 0x401c && dataSize >= 28) {
			// EmfPlusDrawString: brush id, format id, length (characters), layout rectangle (4 floats), string
			const n = u32(b, p + 20);
			const s0 = p + 12 + 28;
			if (n > 0 && s0 + n * 2 <= p + size)
				lines.add(
					d16.decode(b.subarray(s0, s0 + n * 2)),
					new DataView(b.buffer, b.byteOffset + p + 28, 4).getFloat32(0, true),
				);
		}
		p += size;
	}
};

const emfText = (b: Uint8Array, budget: Budget): string => {
	const lines = new Lines();
	let p = 0;
	let n = 0;
	while (p + 8 <= b.length && n++ < MAX_RECORDS) {
		budget.tick();
		const type = u32(b, p);
		const size = u32(b, p + 4);
		if (size < 8 || size % 4 !== 0 || p + size > b.length) break;
		if (type === 14) break; // EMR_EOF
		if (type === 84 || type === 83) {
			// EMR_EXTTEXTOUTW / A: bounds (16), graphics mode, scales, then EmrText: reference point, chars, offString
			const y = i32(b, p + 40);
			const chars = u32(b, p + 44);
			const off = u32(b, p + 48);
			const wide = type === 84;
			const len = wide ? chars * 2 : chars;
			if (chars > 0 && off >= 8 && off + len <= size)
				lines.add(
					wide
						? d16.decode(b.subarray(p + off, p + off + len))
						: dec("windows-1252").decode(b.subarray(p + off, p + off + len)),
					y,
				);
		} else if (type === 108) {
			// EMR_SMALLTEXTOUT: x, y, chars, options, mode, scales, [bounds unless ETO_NO_RECT], text
			const y = i32(b, p + 12);
			const chars = u32(b, p + 16);
			const opts = u32(b, p + 20);
			const s = p + 36 + (opts & 0x100 ? 0 : 16);
			const small = (opts & 0x200) !== 0;
			const len = small ? chars : chars * 2;
			if (chars > 0 && s + len <= p + size)
				lines.add(
					small ? dec("windows-1252").decode(b.subarray(s, s + len)) : d16.decode(b.subarray(s, s + len)),
					y,
				);
		} else if (type === 70 && size >= 16 && u32(b, p + 12) === 0x2b464d45)
			emfPlusStrings(b, p + 16, p + size, lines, budget);
		p += size;
	}
	return lines.text();
};

const wmfText = (b: Uint8Array, budget: Budget): string => {
	const lines = new Lines();
	let p = u32(b, 0) === 0x9ac6cdd7 ? 22 : 0; // the placeable header
	const headerWords = u16(b, p + 2);
	if (headerWords !== 9) return "";
	p += 18;
	let charset = "windows-1252";
	let n = 0;
	while (p + 6 <= b.length && n++ < MAX_RECORDS) {
		budget.tick();
		const size = u32(b, p) * 2;
		const fn = u16(b, p + 4);
		if (size < 6 || p + size > b.length) break;
		if (fn === 0) break; // META_EOF
		if (fn === 0x02fb && size >= 6 + 14) {
			// META_CREATEFONTINDIRECT: the character set is byte 13 of the LOGFONT
			charset = CHARSET[b[p + 6 + 13]!] ?? "windows-1252";
		} else if (fn === 0x0521) {
			// META_TEXTOUT: length, string (padded to even), y, x
			const len = u16(b, p + 6);
			const s = p + 8;
			if (len > 0 && s + len + 4 <= p + size)
				lines.add(dec(charset).decode(b.subarray(s, s + len)), i16(b, s + ((len + 1) & ~1)));
		} else if (fn === 0x0a32) {
			// META_EXTTEXTOUT: y, x, length, options, [rectangle if opaque or clipped], string
			const y = i16(b, p + 6);
			const len = u16(b, p + 10);
			const opts = u16(b, p + 12);
			const s = p + 14 + (opts & 0x06 ? 8 : 0);
			if (len > 0 && s + len <= p + size) lines.add(dec(charset).decode(b.subarray(s, s + len)), y);
		}
		p += size;
	}
	return lines.text();
};

/**
 * The text drawn in an EMF or WMF picture, "" when there is none or it is not one. The bytes must already be
 * decompressed (`gunzip` for .emz/.wmz, once, by the caller under its budget): gzip here is never opened.
 */
export const metafileText = (bytes: Uint8Array, budget: Budget = makeBudget()): string => {
	const b = bytes;
	if (b.length >= 44 && u32(b, 0) === 1 && u32(b, 40) === 0x464d4520) return emfText(b, budget); // " EMF"
	if (b.length >= 18 && (u32(b, 0) === 0x9ac6cdd7 || ((u16(b, 0) === 1 || u16(b, 0) === 2) && u16(b, 2) === 9)))
		return wmfText(b, budget);
	return "";
};

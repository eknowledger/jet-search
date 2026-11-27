/**
 * MOBI, AZW and AZW3 books (Palm database): record 0 holds the header, the text records are PalmDOC LZ77
 * (compression 2), stored (1) or HUFF/CDIC (17480); the text is HTML. Books with DRM are refused.
 */

import { budgetFor, makeBudget, type Budget } from "../../common/budget";
import { guardSync, newDoc, toResult } from "../../common/doc";
import { ReadError, type FileReader } from "../../types";
import { htmlToText } from "../html";

const u16 = (b: Uint8Array, o: number): number => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32 = (b: Uint8Array, o: number): number =>
	(((b[o] ?? 0) << 24) | ((b[o + 1] ?? 0) << 16) | ((b[o + 2] ?? 0) << 8) | (b[o + 3] ?? 0)) >>> 0;
const ascii = (b: Uint8Array): string => String.fromCharCode(...b);

const palmLz77 = (inp: Uint8Array, cap: number): Uint8Array => {
	const out = new Uint8Array(cap);
	let o = 0;
	let i = 0;
	const n = inp.length;
	while (i < n && o < cap - 16) {
		const c = inp[i++]!;
		if (c === 0 || (c >= 9 && c <= 0x7f)) out[o++] = c;
		else if (c <= 8) {
			for (let k = 0; k < c && i < n; k++) out[o++] = inp[i++]!;
		} else if (c >= 0xc0) {
			out[o++] = 0x20;
			out[o++] = c ^ 0x80;
		} else {
			const c2 = (c << 8) | (inp[i++] ?? 0);
			const dist = (c2 >> 3) & 0x7ff;
			const len = (c2 & 7) + 3;
			if (dist === 0 || dist > o) break;
			for (let k = 0; k < len; k++, o++) out[o] = out[o - dist]!;
		}
	}
	return out.subarray(0, o);
};

type Phrase = { b: Uint8Array; flag: number };

const loadHuff = (huff: Uint8Array, cdics: Uint8Array[], budget: Budget): ((data: Uint8Array) => Uint8Array) => {
	if (ascii(huff.subarray(0, 4)) !== "HUFF") throw new Error("no HUFF");
	const off1 = u32(huff, 8);
	const off2 = u32(huff, 12);
	const dict1 = new Uint32Array(256);
	for (let i = 0; i < 256; i++) dict1[i] = u32(huff, off1 + i * 4);
	const mincode = new Float64Array(33);
	const maxcode = new Float64Array(33);
	for (let l = 1; l <= 32; l++) {
		mincode[l] = u32(huff, off2 + (l - 1) * 8) * 2 ** (32 - l);
		maxcode[l] = (u32(huff, off2 + (l - 1) * 8 + 4) + 1) * 2 ** (32 - l) - 1;
	}
	const phrases: Phrase[] = [];
	for (const c of cdics) {
		if (ascii(c.subarray(0, 4)) !== "CDIC") throw new Error("no CDIC");
		const total = u32(c, 8);
		const bits = u32(c, 12);
		// a count past the offsets that are there is damage: never read beyond them
		const n = Math.min(2 ** bits, total - phrases.length, Math.max(0, (c.length - 16) >> 1));
		for (let i = 0; i < n; i++) {
			budget.tick();
			const off = u16(c, 16 + i * 2);
			const bl = u16(c, 16 + off);
			phrases.push({ b: c.subarray(18 + off, 18 + off + (bl & 0x7fff)), flag: bl & 0x8000 });
		}
	}
	const dec = (data: Uint8Array, depth = 0): Uint8Array => {
		if (depth > 16) throw new Error("huff recursion");
		const parts: Uint8Array[] = [];
		let size = 0;
		const bitsTotal = data.length * 8;
		let pos = 0;
		const win = (p: number): number => {
			const by = p >> 3;
			const sh = p & 7;
			const hi =
				(((data[by] ?? 0) << 24) |
					((data[by + 1] ?? 0) << 16) |
					((data[by + 2] ?? 0) << 8) |
					(data[by + 3] ?? 0)) >>>
				0;
			const v = ((hi * 2 ** sh) % 4294967296) + ((data[by + 4] ?? 0) >> (8 - sh)) * (sh ? 1 : 0);
			return v >>> 0;
		};
		while (pos < bitsTotal) {
			budget.tick();
			const code = win(pos);
			const v = dict1[code >>> 24]!;
			let cl = v & 0x1f;
			let mx: number;
			if (cl === 0) throw new Error("bad huff code");
			if (v & 0x80) mx = ((v >>> 8) + 1) * 2 ** (32 - cl) - 1;
			else {
				while (cl < 32 && code < mincode[cl]!) cl++;
				mx = maxcode[cl]!;
			}
			pos += cl;
			if (pos > bitsTotal) break;
			const idx = Math.floor((mx - code) / 2 ** (32 - cl));
			const ph = phrases[idx];
			if (!ph) throw new Error("bad phrase idx");
			let bytes = ph.b;
			if (!ph.flag) {
				ph.flag = 1;
				ph.b = bytes = dec(bytes, depth + 1);
			}
			parts.push(bytes);
			size += bytes.length;
			if (size > 64e6) throw new Error("huff output cap");
		}
		const out = new Uint8Array(size);
		let q = 0;
		for (const p of parts) {
			out.set(p, q);
			q += p.length;
		}
		return out;
	};
	return dec;
};

export type MobiText = { html: string; compression: number; records: number };

export const extractMobi = (u8: Uint8Array, { maxBytes = 64e6, budget = makeBudget() } = {}): MobiText => {
	const kind = ascii(u8.subarray(60, 68));
	if (kind !== "BOOKMOBI" && kind !== "TEXtREAd") throw new Error("not PalmDB mobi");
	const nrec = u16(u8, 76);
	const offs: number[] = [];
	for (let i = 0; i < nrec; i++) offs.push(u32(u8, 78 + i * 8));
	offs.push(u8.length);
	const r0 = u8.subarray(offs[0], offs[1]);
	const comp = u16(r0, 0);
	const nText = u16(r0, 8);
	const hasMobi = ascii(r0.subarray(16, 20)) === "MOBI";
	const enc = hasMobi ? u32(r0, 28) : 1252;
	if (u16(r0, 12) !== 0) throw new Error("encrypted (DRM)");
	let huff: ((data: Uint8Array) => Uint8Array) | null = null;
	if (comp === 17480) {
		const hi = u32(r0, 0x70);
		const hc = Math.min(u32(r0, 0x74), nrec + 1); // never more CDIC records than the book has
		huff = loadHuff(
			u8.subarray(offs[hi], offs[hi + 1]),
			Array.from({ length: Math.max(0, hc - 1) }, (_, k) => u8.subarray(offs[hi + 1 + k], offs[hi + 2 + k])),
			budget,
		);
	} else if (comp !== 1 && comp !== 2) throw new ReadError("unsupported", "unsupported compression " + String(comp));
	const extraFlags = hasMobi && r0.length > 0xf4 ? u16(r0, 0xf2) : 0;
	const parts: Uint8Array[] = [];
	let total = 0;
	for (let i = 1; i <= nText && i < nrec; i++) {
		budget.tick();
		let rec = u8.subarray(offs[i], offs[i + 1]);
		let end = rec.length;
		// trailing entries, each ending in a backward varint of its size: read unsigned, at most 4 bytes, and the
		// end never leaves the record (a signed size used to push it far past the record and the walk back crawled)
		for (let b = 15; b >= 1; b--)
			if (extraFlags & (1 << b)) {
				let sz = 0;
				let sh = 0;
				let k = Math.min(end, rec.length) - 1;
				for (;;) {
					const v = rec[k] ?? 0;
					sz += (v & 0x7f) * 2 ** sh;
					sh += 7;
					if (v & 0x80 || k <= 0 || sh >= 28) break;
					k--;
				}
				end = Math.max(0, Math.min(end, rec.length) - sz);
			}
		if (extraFlags & 1) end -= ((rec[end - 1] ?? 0) & 3) + 1;
		rec = rec.subarray(0, Math.max(0, end));
		const o = comp === 2 ? palmLz77(rec, 4096 * 2 + 64) : comp === 17480 && huff ? huff(rec) : rec;
		if (o !== rec) budget.charge(o.length); // decompressed bytes count against the file's budget
		parts.push(o);
		total += o.length;
		if (total > maxBytes) break;
	}
	const bytes = new Uint8Array(total);
	let p = 0;
	for (const x of parts) {
		bytes.set(x, p);
		p += x.length;
	}
	return {
		html: new TextDecoder(enc === 65001 ? "utf-8" : "windows-1252").decode(bytes),
		compression: comp,
		records: nText,
	};
};

const isMobi = (head: Uint8Array): boolean => {
	if (head.length < 68) return false;
	const kind = ascii(head.subarray(60, 68));
	return kind === "BOOKMOBI" || kind === "TEXtREAd";
};

/** MOBI books: the HTML as text, one unit "book" cut into slices; the HTML title goes to unit 0. */
export const mobiReader: FileReader = {
	id: "mobi",
	version: 1,
	exts: ["mobi", "azw", "azw3", "prc"],
	sniff: isMobi,
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			const r = extractMobi(bytes, { budget: budgetFor(ctx) });
			const h = htmlToText(r.html, ctx.deadline);
			const doc = newDoc("mobi");
			if (h.title) doc.meta.title = h.title;
			doc.units.push({ ref: "book", text: h.text });
			return toResult(doc, ctx, "mobi", { slice: true });
		}),
};

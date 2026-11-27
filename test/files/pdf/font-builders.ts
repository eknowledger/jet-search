// Tiny font programs built in memory for the font-file tests: a TrueType with one cmap subtable, and a bare CFF.

/** A TrueType file whose only table is a (3, 1) or (3, 10) cmap holding `sub`. */
export const trueType = (sub: Uint8Array, eid = 1): Uint8Array => {
	const cmapLen = 4 + 8 + sub.length;
	const buf = new Uint8Array(12 + 16 + cmapLen);
	const dv = new DataView(buf.buffer);
	dv.setUint32(0, 0x00010000);
	dv.setUint16(4, 1);
	dv.setUint32(12, 0x636d6170); // 'cmap'
	dv.setUint32(20, 28);
	dv.setUint32(24, cmapLen);
	const c = 28;
	dv.setUint16(c + 2, 1);
	dv.setUint16(c + 4, 3);
	dv.setUint16(c + 6, eid);
	dv.setUint32(c + 8, 12);
	buf.set(sub, c + 12);
	return buf;
};

/** cmap format 4 from [start, end, delta] segments (the closing 0xFFFF segment is added). */
export const cmap4 = (segs: [number, number, number][]): Uint8Array => {
	const all = [...segs, [0xffff, 0xffff, 1] as [number, number, number]];
	const n = all.length;
	const b = new Uint8Array(16 + n * 8);
	const dv = new DataView(b.buffer);
	dv.setUint16(0, 4);
	dv.setUint16(2, b.length);
	dv.setUint16(6, n * 2);
	all.forEach(([s, e, d], i) => {
		dv.setUint16(14 + i * 2, e);
		dv.setUint16(16 + n * 2 + i * 2, s);
		dv.setInt16(16 + n * 4 + i * 2, d);
		dv.setUint16(16 + n * 6 + i * 2, 0);
	});
	return b;
};

/** cmap format 12 from [startCode, endCode, startGlyph] groups. */
export const cmap12 = (groups: [number, number, number][]): Uint8Array => {
	const b = new Uint8Array(16 + groups.length * 12);
	const dv = new DataView(b.buffer);
	dv.setUint16(0, 12);
	dv.setUint32(4, b.length);
	dv.setUint32(12, groups.length);
	groups.forEach(([s, e, g], i) => {
		dv.setUint32(16 + i * 12, s);
		dv.setUint32(20 + i * 12, e);
		dv.setUint32(24 + i * 12, g);
	});
	return b;
};

const cffIndex = (items: Uint8Array[]): Uint8Array => {
	if (!items.length) return new Uint8Array([0, 0]);
	const total = items.reduce((t, x) => t + x.length, 0);
	const os = total + 1 < 256 ? 1 : 2;
	const out = new Uint8Array(3 + (items.length + 1) * os + total);
	out[0] = items.length >> 8;
	out[1] = items.length & 255;
	out[2] = os;
	let off = 1,
		q = 3;
	const putOff = (v: number): void => {
		if (os === 2) out[q++] = v >> 8;
		out[q++] = v & 255;
	};
	putOff(off);
	for (const it of items) {
		off += it.length;
		putOff(off);
	}
	for (const it of items) {
		out.set(it, q);
		q += it.length;
	}
	return out;
};
const int5 = (v: number): number[] => [29, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);

/**
 * A bare CFF font. `glyphs` lists glyph names for glyph ids 1..n (".notdef" is glyph 0); `codes` gives the code of each
 * of them in the built-in encoding. With `cid`, the font is CID-keyed and the charset holds the CIDs given in `cids`.
 */
export const cff = (opts: { glyphs: string[]; codes?: number[]; cid?: boolean; cids?: number[] }): Uint8Array => {
	const custom: string[] = [];
	const sid = (name: string): number => {
		let i = custom.indexOf(name);
		if (i < 0) {
			custom.push(name);
			i = custom.length - 1;
		}
		return 391 + i;
	};
	const n = opts.glyphs.length + 1;
	const charset = [0];
	opts.glyphs.forEach((g, i) => {
		const v = opts.cid ? (opts.cids?.[i] ?? i + 1) : sid(g);
		charset.push(v >> 8, v & 255);
	});
	const encoding = opts.codes ? [0, opts.codes.length, ...opts.codes] : null;
	const charStrings = cffIndex(Array.from({ length: n }, () => new Uint8Array([14])));
	const header = new Uint8Array([1, 0, 4, 1]);
	const nameIdx = cffIndex([ascii("Sample")]);
	const strIdx = cffIndex(custom.map(ascii));
	const topLen = (opts.cid ? 3 * 5 + 2 : 0) + 3 * 6;
	const topIdxLen = cffIndex([new Uint8Array(topLen)]).length;
	const csOff = header.length + nameIdx.length + topIdxLen + strIdx.length;
	const encOff = csOff + charset.length;
	const chOff = encOff + (encoding ? encoding.length : 0);
	const top: number[] = [];
	if (opts.cid) top.push(...int5(391), ...int5(392), ...int5(0), 12, 30);
	top.push(...int5(csOff), 15);
	top.push(...int5(encoding ? encOff : 0), 16);
	top.push(...int5(chOff), 17);
	const parts = [header, nameIdx, cffIndex([new Uint8Array(top)]), strIdx, new Uint8Array(charset)];
	if (encoding) parts.push(new Uint8Array(encoding));
	parts.push(charStrings);
	const total = parts.reduce((t, x) => t + x.length, 0);
	const out = new Uint8Array(total);
	let q = 0;
	for (const p of parts) {
		out.set(p, q);
		q += p.length;
	}
	return out;
};

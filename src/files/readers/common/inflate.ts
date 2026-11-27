/**
 * Synchronous raw-Deflate decoder (RFC 1951), table-driven, with an output cap. Used for small zip entries,
 * where it is faster than a stream, and where `DecompressionStream` is missing.
 */

const LBASE = [
	3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [
	1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
	8193, 12289, 16385, 24577,
];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Thrown when the output would pass the cap. */
export class InflateLimitError extends Error {
	readonly code = "limit";
	constructor() {
		super("output limit");
		this.name = "InflateLimitError";
	}
}

type Table = { t: Uint16Array; bits: number };

/** Table entry: (symbol << 4) | code length; the index is the next `bits` input bits, least significant first. */
const build = (lens: Uint8Array, n: number): Table => {
	let max = 0;
	const cnt = new Uint16Array(16);
	for (let i = 0; i < n; i++) {
		const l = lens[i]!;
		if (l) {
			cnt[l]!++;
			if (l > max) max = l;
		}
	}
	if (max === 0) return { t: new Uint16Array(2), bits: 1 };
	const next = new Uint16Array(16);
	let code = 0;
	for (let l = 1; l <= 15; l++) {
		code = (code + cnt[l - 1]!) << 1;
		next[l] = code;
	}
	const size = 1 << max;
	const t = new Uint16Array(size);
	for (let i = 0; i < n; i++) {
		const l = lens[i]!;
		if (!l) continue;
		let c = next[l]!++;
		let r = 0;
		for (let k = 0; k < l; k++) {
			r = (r << 1) | (c & 1);
			c >>= 1;
		}
		const e = (i << 4) | l;
		for (let j = r; j < size; j += 1 << l) t[j] = e;
	}
	return { t, bits: max };
};

let FIXED: [Table, Table] | null = null;

const fixedTables = (): [Table, Table] => {
	if (!FIXED) {
		const l = new Uint8Array(288);
		l.fill(8, 0, 144);
		l.fill(9, 144, 256);
		l.fill(7, 256, 280);
		l.fill(8, 280, 288);
		FIXED = [build(l, 288), build(new Uint8Array(30).fill(5), 30)];
	}
	return FIXED;
};

/** Inflates raw Deflate data. Throws `InflateLimitError` past `maxOut`, a plain Error on bad data. */
export const inflateRaw = (src: Uint8Array, maxOut = 1 << 30, sizeHint = 0): Uint8Array => {
	let out = new Uint8Array(Math.min(Math.max(sizeHint, src.length * 4, 1024), maxOut));
	let o = 0;
	let p = 0;
	let bb = 0;
	let bc = 0;
	const grow = (need: number): void => {
		if (o + need > maxOut) throw new InflateLimitError();
		let n = out.length * 2;
		while (n < o + need) n *= 2;
		const b = new Uint8Array(Math.min(n, maxOut));
		b.set(out.subarray(0, o));
		out = b;
	};
	const need = (n: number): void => {
		while (bc < n) {
			if (p >= src.length) {
				bc += 8;
				continue;
			}
			bb |= src[p++]! << bc;
			bc += 8;
		}
	};
	const lens = new Uint8Array(320);
	for (;;) {
		need(3);
		const final = bb & 1;
		const type = (bb >> 1) & 3;
		bb >>>= 3;
		bc -= 3;
		if (type === 0) {
			p -= bc >> 3; // give back whole unused bytes; the partial byte is dropped (alignment)
			bb = 0;
			bc = 0;
			const len = (src[p] ?? 0) | ((src[p + 1] ?? 0) << 8);
			p += 4;
			if (p + len > src.length) throw new Error("truncated stored block");
			if (o + len > out.length) grow(len);
			out.set(src.subarray(p, p + len), o);
			o += len;
			p += len;
			if (final) break;
			continue;
		}
		let lit: Table;
		let dist: Table;
		if (type === 1) [lit, dist] = fixedTables();
		else if (type === 2) {
			need(14);
			const hlit = (bb & 31) + 257;
			const hdist = ((bb >> 5) & 31) + 1;
			const hclen = ((bb >> 10) & 15) + 4;
			bb >>>= 14;
			bc -= 14;
			const cl = new Uint8Array(19);
			for (let i = 0; i < hclen; i++) {
				need(3);
				cl[ORDER[i]!] = bb & 7;
				bb >>>= 3;
				bc -= 3;
			}
			const ct = build(cl, 19);
			let i = 0;
			lens.fill(0);
			while (i < hlit + hdist) {
				need(ct.bits);
				const e = ct.t[bb & ((1 << ct.bits) - 1)]!;
				const l = e & 15;
				if (!l) throw new Error("bad code");
				bb >>>= l;
				bc -= l;
				const s = e >> 4;
				if (s < 16) lens[i++] = s;
				else {
					let rep: number;
					let v = 0;
					if (s === 16) {
						need(2);
						rep = 3 + (bb & 3);
						bb >>>= 2;
						bc -= 2;
						v = lens[i - 1] ?? 0;
					} else if (s === 17) {
						need(3);
						rep = 3 + (bb & 7);
						bb >>>= 3;
						bc -= 3;
					} else {
						need(7);
						rep = 11 + (bb & 127);
						bb >>>= 7;
						bc -= 7;
					}
					if (i + rep > hlit + hdist) throw new Error("bad lengths");
					while (rep--) lens[i++] = v;
				}
			}
			lit = build(lens.subarray(0, hlit), hlit);
			dist = build(lens.subarray(hlit, hlit + hdist), hdist);
		} else throw new Error("bad block");
		const lt = lit.t;
		const lb = lit.bits;
		const lm = (1 << lb) - 1;
		const dt = dist.t;
		const db = dist.bits;
		const dm = (1 << db) - 1;
		for (;;) {
			need(lb);
			let e = lt[bb & lm]!;
			let l = e & 15;
			if (!l) throw new Error("bad literal code");
			bb >>>= l;
			bc -= l;
			let s = e >> 4;
			if (s < 256) {
				if (o >= out.length) grow(1);
				out[o++] = s;
				continue;
			}
			if (s === 256) break;
			s -= 257;
			if (s > 28) throw new Error("bad length");
			need(5);
			let len = LBASE[s]!;
			const le = LEXT[s]!;
			if (le) {
				len += bb & ((1 << le) - 1);
				bb >>>= le;
				bc -= le;
			}
			need(db);
			e = dt[bb & dm]!;
			l = e & 15;
			if (!l) throw new Error("bad distance code");
			bb >>>= l;
			bc -= l;
			const ds = e >> 4;
			if (ds > 29) throw new Error("bad dist");
			need(13);
			let d = DBASE[ds]!;
			const de = DEXT[ds]!;
			if (de) {
				d += bb & ((1 << de) - 1);
				bb >>>= de;
				bc -= de;
			}
			if (d > o) throw new Error("distance too far");
			if (o + len > out.length) grow(len);
			if (d >= len) {
				out.copyWithin(o, o - d, o - d + len);
				o += len;
			} else {
				for (let k = 0; k < len; k++, o++) out[o] = out[o - d]!;
			}
		}
		if (final) break;
	}
	return out.subarray(0, o);
};

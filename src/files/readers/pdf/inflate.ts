// Minimal synchronous zlib/deflate inflater, table driven. Bounded output, partial result on corrupt input.
const LBASE = new Uint16Array([
	3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
]);
const LEXT = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]);
const DBASE = new Uint16Array([
	1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
	8193, 12289, 16385, 24577,
]);
const DEXT = new Uint8Array([
	0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
]);
const ORDER = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);

/** A decoding table: `t[bits]` holds (length << 9) | symbol for the `mb` low bits of the input. */
type Table = { mb: number; t: Uint16Array };
const newTable = (): Table => ({ mb: 0, t: new Uint16Array(0) });

/** Thrown when the data is corrupt or the output would pass its cap; caught inside `inflateRaw`, which returns what it has. Made once: no stack per throw. */
const CORRUPT = new Error("corrupt deflate data");
const FULL = new Error("inflate output cap");

const build = (lens: Uint8Array, n: number, out: Table, strict = false, check = true): void => {
	let max = 0;
	for (let i = 0; i < n; i++) if (lens[i]! > max) max = lens[i]!;
	if (max === 0) {
		out.mb = 1;
		out.t = new Uint16Array(2);
		return;
	}
	const cnt = new Uint16Array(16);
	for (let i = 0; i < n; i++) cnt[lens[i]!]!++;
	cnt[0] = 0;
	// zlib rules: an over-subscribed set is corrupt; an incomplete set is only allowed for a single 1-bit code (and never for the code-length code)
	if (check) {
		let left = 1;
		for (let b = 1; b < 16; b++) {
			left = (left << 1) - cnt[b]!;
			if (left < 0) throw CORRUPT;
		}
		if (left > 0 && (strict || max !== 1)) throw CORRUPT;
	}
	const next = new Uint16Array(16);
	let code = 0;
	for (let b = 1; b < 16; b++) {
		code = (code + cnt[b - 1]!) << 1;
		next[b] = code;
	}
	const size = 1 << max,
		t = new Uint16Array(size);
	for (let s = 0; s < n; s++) {
		const l = lens[s]!;
		if (!l) continue;
		let c = next[l]!++,
			r = 0;
		for (let k = 0; k < l; k++) {
			r = (r << 1) | (c & 1);
			c >>= 1;
		}
		const e = (l << 9) | s;
		for (let j = r; j < size; j += 1 << l) t[j] = e;
	}
	out.mb = max;
	out.t = t;
};

let FIXED: { lt: Table; dt: Table } | null = null;
const fixedTables = (): { lt: Table; dt: Table } => {
	if (FIXED) return FIXED;
	const l = new Uint8Array(288);
	l.fill(8, 0, 144);
	l.fill(9, 144, 256);
	l.fill(7, 256, 280);
	l.fill(8, 280, 288);
	const d = new Uint8Array(30).fill(5);
	FIXED = { lt: newTable(), dt: newTable() };
	build(l, 288, FIXED.lt, false, false);
	build(d, 30, FIXED.dt, false, false);
	return FIXED;
};

/** Inflate raw deflate data starting at src[pos]. Returns the output, possibly partial (corrupt or truncated input, or the cap). */
export const inflateRaw = (src: Uint8Array, pos = 0, maxOut = 1 << 28): Uint8Array => {
	capped = false;
	let out = new Uint8Array(Math.min(Math.max(src.length * 4, 1024), maxOut));
	// pad: bits invented past the end of the input; consuming them means the stream is truncated
	let op = 0,
		bb = 0,
		bc = 0,
		ip = pos,
		pad = 0;
	const n = src.length;
	const lt = newTable(),
		dt = newTable(),
		clt = newTable();
	const lens = new Uint8Array(320);
	try {
		for (;;) {
			// header: 3 bits
			while (bc < 3) {
				if (ip >= n) throw CORRUPT;
				bb |= src[ip++]! << bc;
				bc += 8;
			}
			const last = bb & 1,
				type = (bb >> 1) & 3;
			bb >>>= 3;
			bc -= 3;
			if (type === 0) {
				ip -= bc >> 3;
				bb = 0;
				bc = 0; // give back whole prefetched bytes, drop the partial byte
				if (ip + 4 > n) throw CORRUPT;
				const len = src[ip]! | (src[ip + 1]! << 8);
				ip += 4;
				if (op + len > maxOut) throw FULL;
				if (op + len > out.length) {
					const o2 = new Uint8Array(Math.min(Math.max(out.length * 2, op + len), maxOut));
					o2.set(out.subarray(0, op));
					out = o2;
				}
				const e = Math.min(ip + len, n);
				out.set(src.subarray(ip, e), op);
				op += e - ip;
				ip = e;
			} else if (type === 3) {
				throw CORRUPT;
			} else {
				let L: Table, D: Table;
				if (type === 1) {
					const f = fixedTables();
					L = f.lt;
					D = f.dt;
				} else {
					while (bc < 14) {
						if (ip >= n) throw CORRUPT;
						bb |= src[ip++]! << bc;
						bc += 8;
					}
					const hlit = (bb & 31) + 257,
						hdist = ((bb >> 5) & 31) + 1,
						hclen = ((bb >> 10) & 15) + 4;
					bb >>>= 14;
					bc -= 14;
					const cl = new Uint8Array(19);
					for (let i = 0; i < hclen; i++) {
						while (bc < 3) {
							if (ip >= n) throw CORRUPT;
							bb |= src[ip++]! << bc;
							bc += 8;
						}
						cl[ORDER[i]!] = bb & 7;
						bb >>>= 3;
						bc -= 3;
					}
					build(cl, 19, clt, true);
					let i = 0;
					const tot = hlit + hdist;
					while (i < tot) {
						while (bc < clt.mb) {
							if (ip >= n) {
								pad += 8;
								bc += 8;
								continue;
							}
							bb |= src[ip++]! << bc;
							bc += 8;
						}
						const e = clt.t[bb & ((1 << clt.mb) - 1)]!;
						const l = e >> 9;
						if (!l) throw CORRUPT;
						bb >>>= l;
						bc -= l;
						const s = e & 511;
						if (s < 16) lens[i++] = s;
						else {
							let rep = 0,
								v = 0;
							if (s === 16) {
								while (bc < 2) {
									if (ip >= n) throw CORRUPT;
									bb |= src[ip++]! << bc;
									bc += 8;
								}
								if (!i) throw CORRUPT;
								v = lens[i - 1]!;
								rep = 3 + (bb & 3);
								bb >>>= 2;
								bc -= 2;
							} else if (s === 17) {
								while (bc < 3) {
									if (ip >= n) throw CORRUPT;
									bb |= src[ip++]! << bc;
									bc += 8;
								}
								rep = 3 + (bb & 7);
								bb >>>= 3;
								bc -= 3;
							} else {
								while (bc < 7) {
									if (ip >= n) throw CORRUPT;
									bb |= src[ip++]! << bc;
									bc += 8;
								}
								rep = 11 + (bb & 127);
								bb >>>= 7;
								bc -= 7;
							}
							if (i + rep > tot) throw CORRUPT;
							while (rep--) lens[i++] = v;
						}
					}
					build(lens, hlit, lt);
					build(lens.subarray(hlit, tot), hdist, dt);
					L = lt;
					D = dt;
				}
				const lmb = L.mb,
					lm = (1 << lmb) - 1,
					lT = L.t,
					dmb = D.mb,
					dm = (1 << dmb) - 1,
					dT = D.t;
				for (;;) {
					while (bc < 15) {
						if (ip < n) bb |= src[ip++]! << bc;
						else pad += 8;
						bc += 8;
					}
					const e = lT[bb & lm]!;
					const l = e >> 9;
					if (!l) throw CORRUPT;
					bb >>>= l;
					bc -= l;
					if (bc < pad) throw CORRUPT;
					const s = e & 511;
					if (s < 256) {
						if (op >= out.length) {
							if (op >= maxOut) throw FULL;
							const o2 = new Uint8Array(Math.min(out.length * 2, maxOut));
							o2.set(out);
							out = o2;
						}
						out[op++] = s;
					} else if (s === 256) break;
					else {
						const si = s - 257;
						if (si > 28) throw CORRUPT;
						let len = LBASE[si]!;
						const eb = LEXT[si]!;
						if (eb) {
							while (bc < eb) {
								if (ip < n) bb |= src[ip++]! << bc;
								else pad += 8;
								bc += 8;
							}
							len += bb & ((1 << eb) - 1);
							bb >>>= eb;
							bc -= eb;
						}
						while (bc < 15) {
							if (ip < n) bb |= src[ip++]! << bc;
							else pad += 8;
							bc += 8;
						}
						const de = dT[bb & dm]!;
						const dl = de >> 9;
						if (!dl) throw CORRUPT;
						bb >>>= dl;
						bc -= dl;
						if (bc < pad) throw CORRUPT;
						const ds = de & 511;
						if (ds > 29) throw CORRUPT;
						let dist = DBASE[ds]!;
						const deb = DEXT[ds]!;
						if (deb) {
							while (bc < deb) {
								if (ip < n) bb |= src[ip++]! << bc;
								else pad += 8;
								bc += 8;
							}
							dist += bb & ((1 << deb) - 1);
							bb >>>= deb;
							bc -= deb;
						}
						if (dist > op) throw CORRUPT;
						if (op + len > out.length) {
							if (op + len > maxOut) throw FULL;
							const o2 = new Uint8Array(Math.min(Math.max(out.length * 2, op + len), maxOut));
							o2.set(out.subarray(0, op));
							out = o2;
						}
						if (dist >= len) {
							out.copyWithin(op, op - dist, op - dist + len);
							op += len;
						} else {
							for (let k = 0; k < len; k++, op++) out[op] = out[op - dist]!;
						}
					}
				}
			}
			if (last) break;
		}
	} catch (e) {
		/* partial output */
		capped = e === FULL;
	}
	return out.subarray(0, op);
};

let capped = false;
/** True when the last inflate stopped at its output cap (the data went on). */
export const inflateHitCap = (): boolean => capped;

/** zlib wrapper: skips a valid zlib header (and a preset dictionary id) when there is one. */
export const inflate = (src: Uint8Array, maxOut?: number): Uint8Array => {
	let p = 0;
	if (src.length > 2 && (src[0]! & 0x0f) === 8 && ((src[0]! << 8) | src[1]!) % 31 === 0)
		p = 2 + (src[1]! & 0x20 ? 4 : 0);
	return inflateRaw(src, p, maxOut);
};

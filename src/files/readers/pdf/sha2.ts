// SHA-256, SHA-384 and SHA-512, synchronous and dependency free (PDF AES-256 key derivation needs them and the reader runs where WebCrypto is async).
// Written from FIPS 180-4. SHA-512 keeps each 64-bit word as a (hi, lo) pair of 32-bit integers.

const K256 = new Uint32Array(64);
{
	// first 32 bits of the fractional parts of the cube roots of the first 64 primes
	let n = 0;
	for (let c = 2; n < 64; c++) {
		let p = true;
		for (let d = 2; d * d <= c; d++)
			if (c % d === 0) {
				p = false;
				break;
			}
		if (!p) continue;
		K256[n++] = Math.floor((Math.cbrt(c) % 1) * 4294967296) >>> 0;
	}
}

export const sha256 = (msg: Uint8Array): Uint8Array => {
	const H = Uint32Array.from([
		0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
	]);
	const n = msg.length,
		padLen = (((n + 8) >> 6) + 1) << 6,
		m = new Uint8Array(padLen);
	m.set(msg);
	m[n] = 0x80;
	const dv = new DataView(m.buffer);
	dv.setUint32(padLen - 8, Math.floor(n / 536870912), false);
	dv.setUint32(padLen - 4, (n << 3) >>> 0, false);
	const w = new Uint32Array(64);
	for (let o = 0; o < padLen; o += 64) {
		for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const a = w[i - 15]!,
				b = w[i - 2]!;
			const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3),
				s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
			w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
		}
		let a = H[0]!,
			b = H[1]!,
			c = H[2]!,
			d = H[3]!,
			e = H[4]!,
			f = H[5]!,
			g = H[6]!,
			h = H[7]!;
		for (let i = 0; i < 64; i++) {
			const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7)),
				ch = (e & f) ^ (~e & g);
			const t1 = (h + S1 + ch + K256[i]! + w[i]!) | 0;
			const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10)),
				mj = (a & b) ^ (a & c) ^ (b & c);
			const t2 = (S0 + mj) | 0;
			h = g;
			g = f;
			f = e;
			e = (d + t1) | 0;
			d = c;
			c = b;
			b = a;
			a = (t1 + t2) | 0;
		}
		H[0]! += a;
		H[1]! += b;
		H[2]! += c;
		H[3]! += d;
		H[4]! += e;
		H[5]! += f;
		H[6]! += g;
		H[7]! += h;
	}
	const out = new Uint8Array(32),
		ov = new DataView(out.buffer);
	for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]!, false);
	return out;
};

// BigInt values built by call rather than literal (the type check targets a language level without BigInt literals).
const B0 = BigInt(0),
	B1 = BigInt(1),
	B3 = BigInt(3),
	B32 = BigInt(32),
	B64 = BigInt(64),
	B192 = BigInt(192),
	MASK32 = BigInt(0xffffffff),
	MASK64 = (B1 << B64) - B1;

// 64-bit constants: first 64 bits of the fractional parts of the cube roots of the first 80 primes, computed with exact integer cube roots (BigInt, once).
let K512: Uint32Array | null = null;
const icbrt = (x: bigint): bigint => {
	let lo = B0,
		hi = B1 << (BigInt(x.toString(2).length) / B3 + BigInt(2));
	while (lo < hi) {
		const mid = (lo + hi + B1) >> B1;
		if (mid * mid * mid <= x) lo = mid;
		else hi = mid - B1;
	}
	return lo;
};
const initK512 = (): Uint32Array => {
	const k = new Uint32Array(160);
	let n = 0;
	for (let c = 2; n < 80; c++) {
		let p = true;
		for (let d = 2; d * d <= c; d++)
			if (c % d === 0) {
				p = false;
				break;
			}
		if (!p) continue;
		const r = icbrt(BigInt(c) << B192);
		const frac = r & MASK64;
		k[n * 2] = Number(frac >> B32);
		k[n * 2 + 1] = Number(frac & MASK32);
		n++;
	}
	return k;
};
// first `bits` bits of the fractional part of the square root of c
const isqrtFrac = (c: number, bits: number): bigint => {
	const x = BigInt(c) << BigInt(2 * bits);
	let lo = B0,
		hi = B1 << BigInt(bits + 8);
	while (lo < hi) {
		const mid = (lo + hi + B1) >> B1;
		if (mid * mid <= x) lo = mid;
		else hi = mid - B1;
	}
	return lo & ((B1 << BigInt(bits)) - B1);
};
const PR = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97];
const iv512 = (from: number, count: number): Uint32Array => {
	const o = new Uint32Array(count * 2);
	for (let i = 0; i < count; i++) {
		const f = isqrtFrac(PR[from + i]!, 64);
		o[i * 2] = Number(f >> B32);
		o[i * 2 + 1] = Number(f & MASK32);
	}
	return o;
};
let IV512: Uint32Array | null = null,
	IV384: Uint32Array | null = null;
const init512 = (): void => {
	if (K512) return;
	K512 = initK512();
	IV512 = iv512(0, 8);
	IV384 = iv512(8, 8);
};

const sha512core = (msg: Uint8Array, iv: Uint32Array, outBytes: number): Uint8Array => {
	const K = K512!;
	const H = Uint32Array.from(iv);
	const n = msg.length,
		padLen = (((n + 16) >> 7) + 1) << 7,
		m = new Uint8Array(padLen);
	m.set(msg);
	m[n] = 0x80;
	const dv = new DataView(m.buffer);
	dv.setUint32(padLen - 8, Math.floor(n / 536870912), false);
	dv.setUint32(padLen - 4, (n << 3) >>> 0, false);
	const W = new Uint32Array(160);
	for (let o = 0; o < padLen; o += 128) {
		for (let i = 0; i < 32; i++) W[i] = dv.getUint32(o + i * 4, false);
		for (let i = 16; i < 80; i++) {
			// sigma0(x) = rotr1 ^ rotr8 ^ shr7; sigma1(x) = rotr19 ^ rotr61 ^ shr6
			const xh = W[(i - 15) * 2]!,
				xl = W[(i - 15) * 2 + 1]!,
				yh = W[(i - 2) * 2]!,
				yl = W[(i - 2) * 2 + 1]!;
			const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
			const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
			const s1h = ((yh >>> 19) | (yl << 13)) ^ ((yl >>> 29) | (yh << 3)) ^ (yh >>> 6);
			const s1l = ((yl >>> 19) | (yh << 13)) ^ ((yh >>> 29) | (yl << 3)) ^ ((yl >>> 6) | (yh << 26));
			const lo = (W[(i - 16) * 2 + 1]! >>> 0) + (s0l >>> 0) + (W[(i - 7) * 2 + 1]! >>> 0) + (s1l >>> 0);
			const hi = (W[(i - 16) * 2]! + s0h + W[(i - 7) * 2]! + s1h + Math.floor(lo / 4294967296)) | 0;
			W[i * 2] = hi;
			W[i * 2 + 1] = lo | 0;
		}
		let ah = H[0]!,
			al = H[1]!,
			bh = H[2]!,
			bl = H[3]!,
			ch = H[4]!,
			cl = H[5]!,
			dh = H[6]!,
			dl = H[7]!,
			eh = H[8]!,
			el = H[9]!,
			fh = H[10]!,
			fl = H[11]!,
			gh = H[12]!,
			gl = H[13]!,
			hh = H[14]!,
			hl = H[15]!;
		for (let i = 0; i < 80; i++) {
			// Sigma1(e) = rotr14 ^ rotr18 ^ rotr41
			const S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
			const S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
			const Chh = (eh & fh) ^ (~eh & gh),
				Chl = (el & fl) ^ (~el & gl);
			let l1 = (hl >>> 0) + (S1l >>> 0) + (Chl >>> 0) + K[i * 2 + 1]! + (W[i * 2 + 1]! >>> 0);
			const h1 = (hh + S1h + Chh + K[i * 2]! + W[i * 2]! + Math.floor(l1 / 4294967296)) | 0;
			l1 = l1 | 0;
			// Sigma0(a) = rotr28 ^ rotr34 ^ rotr39
			const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
			const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
			const Mjh = (ah & bh) ^ (ah & ch) ^ (bh & ch),
				Mjl = (al & bl) ^ (al & cl) ^ (bl & cl);
			const l2 = (S0l >>> 0) + (Mjl >>> 0);
			const h2 = (S0h + Mjh + Math.floor(l2 / 4294967296)) | 0;
			hh = gh;
			hl = gl;
			gh = fh;
			gl = fl;
			fh = eh;
			fl = el;
			const le = (dl >>> 0) + (l1 >>> 0);
			el = le | 0;
			eh = (dh + h1 + Math.floor(le / 4294967296)) | 0;
			dh = ch;
			dl = cl;
			ch = bh;
			cl = bl;
			bh = ah;
			bl = al;
			const la = (l1 >>> 0) + (l2 >>> 0);
			al = la | 0;
			ah = (h1 + h2 + Math.floor(la / 4294967296)) | 0;
		}
		const add = (k: number, h: number, l: number): void => {
			const lo = (H[k + 1]! >>> 0) + (l >>> 0);
			H[k + 1] = lo | 0;
			H[k] = (H[k]! + h + Math.floor(lo / 4294967296)) | 0;
		};
		add(0, ah, al);
		add(2, bh, bl);
		add(4, ch, cl);
		add(6, dh, dl);
		add(8, eh, el);
		add(10, fh, fl);
		add(12, gh, gl);
		add(14, hh, hl);
	}
	const out = new Uint8Array(64),
		ov = new DataView(out.buffer);
	for (let i = 0; i < 16; i++) ov.setUint32(i * 4, H[i]!, false);
	return out.subarray(0, outBytes);
};
export const sha512 = (msg: Uint8Array): Uint8Array => {
	init512();
	return sha512core(msg, IV512!, 64);
};
export const sha384 = (msg: Uint8Array): Uint8Array => {
	init512();
	return sha512core(msg, IV384!, 48);
};

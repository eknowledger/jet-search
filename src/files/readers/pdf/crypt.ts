/**
 * Decryption for the standard security handler with an empty password: MD5, RC4, AES-128/256 (CBC) and the
 * PDF 2.0 password hash. Synchronous and dependency free, because the reader runs where WebCrypto is async.
 */
import type { PdfDict } from "./lexer";
import { sha256, sha384, sha512 } from "./sha2";

let MD5K: Int32Array | null = null;
const MD5S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];

export const md5 = (msg: Uint8Array): Uint8Array => {
	if (!MD5K) {
		MD5K = new Int32Array(64);
		for (let i = 0; i < 64; i++) MD5K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
	}
	const K = MD5K,
		S = MD5S;
	const n = msg.length,
		padLen = (((n + 8) >> 6) + 1) << 6,
		m = new Uint8Array(padLen);
	m.set(msg);
	m[n] = 0x80;
	const dv = new DataView(m.buffer);
	dv.setUint32(padLen - 8, (n << 3) >>> 0, true);
	dv.setUint32(padLen - 4, Math.floor(n / 536870912), true);
	let a0 = 0x67452301,
		b0 = 0xefcdab89 | 0,
		c0 = 0x98badcfe | 0,
		d0 = 0x10325476;
	for (let o = 0; o < padLen; o += 64) {
		let A = a0,
			B = b0,
			C = c0,
			D = d0;
		for (let i = 0; i < 64; i++) {
			let F: number, g: number;
			if (i < 16) {
				F = (B & C) | (~B & D);
				g = i;
			} else if (i < 32) {
				F = (D & B) | (~D & C);
				g = (5 * i + 1) & 15;
			} else if (i < 48) {
				F = B ^ C ^ D;
				g = (3 * i + 5) & 15;
			} else {
				F = C ^ (B | ~D);
				g = (7 * i) & 15;
			}
			F = (F + A + K[i]! + dv.getInt32(o + g * 4, true)) | 0;
			A = D;
			D = C;
			C = B;
			const s = S[(i >> 4) * 4 + (i & 3)]!;
			B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
		}
		a0 = (a0 + A) | 0;
		b0 = (b0 + B) | 0;
		c0 = (c0 + C) | 0;
		d0 = (d0 + D) | 0;
	}
	const out = new Uint8Array(16),
		ov = new DataView(out.buffer);
	ov.setInt32(0, a0, true);
	ov.setInt32(4, b0, true);
	ov.setInt32(8, c0, true);
	ov.setInt32(12, d0, true);
	return out;
};

export const rc4 = (key: Uint8Array, data: Uint8Array): Uint8Array => {
	const s = new Uint8Array(256);
	for (let i = 0; i < 256; i++) s[i] = i;
	for (let i = 0, j = 0; i < 256; i++) {
		j = (j + s[i]! + key[i % key.length]!) & 255;
		const t = s[i]!;
		s[i] = s[j]!;
		s[j] = t;
	}
	const o = new Uint8Array(data.length);
	let i = 0,
		j = 0;
	for (let k = 0; k < data.length; k++) {
		i = (i + 1) & 255;
		j = (j + s[i]!) & 255;
		const t = s[i]!;
		s[i] = s[j]!;
		s[j] = t;
		o[k] = data[k]! ^ s[(s[i]! + s[j]!) & 255]!;
	}
	return o;
};

type AesTables = {
	SBOX: Uint8Array;
	INV: Uint8Array;
	M9: Uint8Array;
	M11: Uint8Array;
	M13: Uint8Array;
	M14: Uint8Array;
};
let AES: AesTables | null = null;
const aesInit = (): AesTables => {
	if (AES) return AES;
	const SBOX = new Uint8Array(256),
		INV = new Uint8Array(256);
	let p = 1,
		q = 1;
	do {
		p = p ^ ((p << 1) & 255) ^ (p & 128 ? 0x1b : 0);
		q ^= q << 1;
		q ^= q << 2;
		q ^= q << 4;
		q &= 255;
		if (q & 128) q ^= 0x09;
		const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4));
		SBOX[p] = (x ^ 0x63) & 255;
	} while (p !== 1);
	SBOX[0] = 0x63;
	for (let i = 0; i < 256; i++) INV[SBOX[i]!] = i;
	const mul = (a: number, b: number): number => {
		let r = 0;
		while (b) {
			if (b & 1) r ^= a;
			a = ((a << 1) ^ (a & 128 ? 0x11b : 0)) & 255;
			b >>= 1;
		}
		return r;
	};
	const M9 = new Uint8Array(256),
		M11 = new Uint8Array(256),
		M13 = new Uint8Array(256),
		M14 = new Uint8Array(256);
	for (let i = 0; i < 256; i++) {
		M9[i] = mul(i, 9);
		M11[i] = mul(i, 11);
		M13[i] = mul(i, 13);
		M14[i] = mul(i, 14);
	}
	AES = { SBOX, INV, M9, M11, M13, M14 };
	return AES;
};

const aesExpand = (key: Uint8Array): { w: Uint8Array; nr: number } => {
	const { SBOX } = aesInit();
	const nk = key.length / 4,
		nr = nk + 6,
		w = new Uint8Array(16 * (nr + 1));
	w.set(key);
	let rc = 1;
	for (let i = nk; i < 4 * (nr + 1); i++) {
		let t0 = w[4 * i - 4]!,
			t1 = w[4 * i - 3]!,
			t2 = w[4 * i - 2]!,
			t3 = w[4 * i - 1]!;
		if (i % nk === 0) {
			const x = t0;
			t0 = SBOX[t1]! ^ rc;
			t1 = SBOX[t2]!;
			t2 = SBOX[t3]!;
			t3 = SBOX[x]!;
			rc = ((rc << 1) ^ (rc & 128 ? 0x11b : 0)) & 255;
		} else if (nk > 6 && i % nk === 4) {
			t0 = SBOX[t0]!;
			t1 = SBOX[t1]!;
			t2 = SBOX[t2]!;
			t3 = SBOX[t3]!;
		}
		w[4 * i] = w[4 * (i - nk)]! ^ t0;
		w[4 * i + 1] = w[4 * (i - nk) + 1]! ^ t1;
		w[4 * i + 2] = w[4 * (i - nk) + 2]! ^ t2;
		w[4 * i + 3] = w[4 * (i - nk) + 3]! ^ t3;
	}
	return { w, nr };
};

/** `data` = IV (16 bytes) + ciphertext. `unpad` strips PKCS#7 padding (streams and strings); false for raw blocks (key wrapping). */
export const aesCbcDecrypt = (key: Uint8Array, data: Uint8Array, unpad = true): Uint8Array => {
	const { w, nr } = aesExpand(key);
	const { INV, M9, M11, M13, M14 } = aesInit();
	const n = (data.length - 16) >> 4;
	if (n <= 0) return new Uint8Array(0);
	const out = new Uint8Array(n * 16),
		s = new Uint8Array(16),
		t = new Uint8Array(16);
	for (let blk = 0; blk < n; blk++) {
		const o = 16 + blk * 16;
		for (let i = 0; i < 16; i++) s[i] = data[o + i]! ^ w[16 * nr + i]!;
		for (let r = nr - 1; r >= 0; r--) {
			// inverse shift rows and inverse sub bytes
			for (let c = 0; c < 4; c++)
				for (let rr = 0; rr < 4; rr++) t[((c + rr) & 3) * 4 + rr] = INV[s[c * 4 + rr]!]!;
			for (let i = 0; i < 16; i++) s[i] = t[i]! ^ w[16 * r + i]!;
			if (r > 0)
				for (let c = 0; c < 4; c++) {
					const a = s[c * 4]!,
						b = s[c * 4 + 1]!,
						cc = s[c * 4 + 2]!,
						d = s[c * 4 + 3]!;
					s[c * 4] = M14[a]! ^ M11[b]! ^ M13[cc]! ^ M9[d]!;
					s[c * 4 + 1] = M9[a]! ^ M14[b]! ^ M11[cc]! ^ M13[d]!;
					s[c * 4 + 2] = M13[a]! ^ M9[b]! ^ M14[cc]! ^ M11[d]!;
					s[c * 4 + 3] = M11[a]! ^ M13[b]! ^ M9[cc]! ^ M14[d]!;
				}
		}
		for (let i = 0; i < 16; i++) out[blk * 16 + i] = s[i]! ^ data[o - 16 + i]!;
	}
	if (!unpad) return out;
	const pad = out[out.length - 1]!;
	return pad >= 1 && pad <= 16 ? out.subarray(0, out.length - pad) : out;
};

/** AES-CBC encryption without padding (the PDF 2.0 password hash); the data length is a multiple of 16. */
const aesCbcEncryptRaw = (key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array => {
	const { w, nr } = aesExpand(key);
	const { SBOX } = aesInit();
	const out = new Uint8Array(data.length),
		s = new Uint8Array(16),
		t = new Uint8Array(16);
	const x2 = (a: number): number => ((a << 1) ^ (a & 128 ? 0x1b : 0)) & 255;
	let prev = iv;
	for (let o = 0; o + 16 <= data.length; o += 16) {
		for (let i = 0; i < 16; i++) s[i] = data[o + i]! ^ prev[i]! ^ w[i]!;
		for (let r = 1; r <= nr; r++) {
			// sub bytes and shift rows
			for (let c = 0; c < 4; c++)
				for (let rr = 0; rr < 4; rr++) t[c * 4 + rr] = SBOX[s[((c + rr) & 3) * 4 + rr]!]!;
			if (r < nr)
				for (let c = 0; c < 4; c++) {
					const a = t[c * 4]!,
						b = t[c * 4 + 1]!,
						cc = t[c * 4 + 2]!,
						d = t[c * 4 + 3]!;
					s[c * 4] = x2(a) ^ (x2(b) ^ b) ^ cc ^ d;
					s[c * 4 + 1] = a ^ x2(b) ^ (x2(cc) ^ cc) ^ d;
					s[c * 4 + 2] = a ^ b ^ x2(cc) ^ (x2(d) ^ d);
					s[c * 4 + 3] = x2(a) ^ a ^ b ^ cc ^ x2(d);
				}
			else for (let i = 0; i < 16; i++) s[i] = t[i]!;
			for (let i = 0; i < 16; i++) s[i] = s[i]! ^ w[16 * r + i]!;
		}
		out.set(s, o);
		prev = out.subarray(o, o + 16);
	}
	return out;
};

export const cat = (...parts: Uint8Array[]): Uint8Array => {
	let n = 0;
	for (const p of parts) n += p.length;
	const o = new Uint8Array(n);
	let q = 0;
	for (const p of parts) {
		o.set(p, q);
		q += p.length;
	}
	return o;
};

/** PDF 2.0 password hash (algorithm 2.B), used by revision 6. Revision 5 is a single SHA-256. */
const pdfHash = (R: number, pw: Uint8Array, salt: Uint8Array, udata: Uint8Array): Uint8Array => {
	let k = sha256(cat(pw, salt, udata));
	if (R < 6) return k;
	for (let i = 0, last = 0; i < 64 || last > i - 32; i++) {
		const k1 = cat(pw, k, udata),
			rep = new Uint8Array(k1.length * 64);
		for (let j = 0; j < 64; j++) rep.set(k1, j * k1.length);
		const e = aesCbcEncryptRaw(k.subarray(0, 16), k.subarray(16, 32), rep);
		let m = 0;
		for (let j = 0; j < 16; j++) m += e[j]!;
		k = (m % 3 === 0 ? sha256 : m % 3 === 1 ? sha384 : sha512)(e);
		last = e[e.length - 1]!;
	}
	return k.subarray(0, 32);
};

const sameBytes = (a: Uint8Array, b: Uint8Array, n: number): boolean => {
	for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
	return true;
};

/** Tries the empty password as user and as owner password. Returns the 32-byte file key or null. */
export const aes256Key = (E: PdfDict, R: number): Uint8Array | null => {
	const pw = new Uint8Array(0),
		none = new Uint8Array(0),
		zeroIv = new Uint8Array(16),
		U = E.U,
		O = E.O;
	const isB = (v: unknown): v is Uint8Array => v instanceof Uint8Array && v.length >= 48;
	// V = U or O (hash 32, validation salt 8, key salt 8); wrapped = UE or OE
	const attempt = (V: unknown, udata: Uint8Array, wrapped: unknown): Uint8Array | null => {
		if (!isB(V) || !(wrapped instanceof Uint8Array) || wrapped.length < 32) return null;
		if (!sameBytes(pdfHash(R, pw, V.subarray(32, 40), udata), V, 32)) return null;
		const ik = pdfHash(R, pw, V.subarray(40, 48), udata);
		return aesCbcDecrypt(ik, cat(zeroIv, wrapped.subarray(0, 32)), false);
	};
	return attempt(U, none, E.UE) || (isB(U) ? attempt(O, U.subarray(0, 48), E.OE) : null);
};

export const PAD = Uint8Array.from([
	0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00,
	0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

/** Stream filters other than Flate: ASCII85, ASCIIHex, RunLength, LZW, and the PNG/TIFF predictors. Output is bounded. */
import { CC, HEXV, type PdfObj, type PdfDict } from "./lexer";

const DEF = (o: PdfObj, k: string): PdfObj => (o ? (o as PdfDict)[k] : undefined);

export const ascii85 = (b: Uint8Array): Uint8Array => {
	const out: number[] = [];
	const t = [0, 0, 0, 0, 0];
	let n = 0;
	for (let i = 0; i < b.length; i++) {
		const c = b[i]!;
		if (c === 126) break;
		if (CC[c] === 1) continue;
		if (c === 122 && n === 0) {
			out.push(0, 0, 0, 0);
			continue;
		}
		if (c < 33 || c > 117) continue;
		t[n++] = c - 33;
		if (n === 5) {
			let v = 0;
			for (let k = 0; k < 5; k++) v = v * 85 + t[k]!;
			out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
			n = 0;
		}
	}
	if (n > 1) {
		for (let k = n; k < 5; k++) t[k] = 84;
		let v = 0;
		for (let k = 0; k < 5; k++) v = v * 85 + t[k]!;
		const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
		for (let k = 0; k < n - 1; k++) out.push(bytes[k]!);
	}
	return Uint8Array.from(out);
};

export const asciiHex = (b: Uint8Array): Uint8Array => {
	const out: number[] = [];
	let hi = -1;
	for (const c of b) {
		if (c === 62) break;
		const v = HEXV[c]!;
		if (v < 0) continue;
		if (hi < 0) hi = v;
		else {
			out.push(hi * 16 + v);
			hi = -1;
		}
	}
	if (hi >= 0) out.push(hi * 16);
	return Uint8Array.from(out);
};

export const runLength = (b: Uint8Array, cap = 1 << 25): Uint8Array => {
	const out: number[] = [];
	let i = 0;
	while (i < b.length && out.length < cap) {
		const l = b[i++]!;
		if (l === 128) break;
		if (l < 128) {
			for (let k = 0; k <= l && i < b.length; k++) out.push(b[i++]!);
		} else {
			const v = b[i++]!;
			for (let k = 0; k < 257 - l; k++) out.push(v);
		}
	}
	return Uint8Array.from(out);
};

export const lzw = (b: Uint8Array, early = 1): Uint8Array => {
	const out: number[] = [];
	let dict: number[][] = [];
	let bits = 9,
		nextCode = 258,
		prev: number[] | null = null,
		buf = 0,
		bc = 0,
		p = 0;
	const reset = (): void => {
		dict = [];
		for (let i = 0; i < 256; i++) dict[i] = [i];
		bits = 9;
		nextCode = 258;
		prev = null;
	};
	reset();
	for (;;) {
		while (bc < bits && p < b.length) {
			buf = (buf << 8) | b[p++]!;
			bc += 8;
		}
		if (bc < bits) break;
		const code = (buf >> (bc - bits)) & ((1 << bits) - 1);
		bc -= bits;
		buf &= (1 << bc) - 1;
		if (code === 256) {
			reset();
			continue;
		}
		if (code === 257) break;
		let entry: number[];
		const known = code < nextCode ? dict[code] : undefined;
		if (known) entry = known;
		else if (prev) entry = prev.concat(prev[0]!);
		else break;
		for (const x of entry) out.push(x);
		if (prev) dict[nextCode++] = prev.concat(entry[0]!);
		prev = entry;
		if (nextCode + early >= 4096) bits = 12;
		else if (nextCode + early >= 2048) bits = 12;
		else if (nextCode + early >= 1024) bits = 11;
		else if (nextCode + early >= 512) bits = 10;
		else bits = 9;
		if (out.length > 1 << 27) break;
	}
	return Uint8Array.from(out);
};

export const predictor = (data: Uint8Array, parms: PdfObj): Uint8Array => {
	const pr = (DEF(parms, "Predictor") as number) | 0;
	if (pr < 2) return data;
	const cols = (DEF(parms, "Columns") as number) || 1,
		colors = (DEF(parms, "Colors") as number) || 1,
		bpc = (DEF(parms, "BitsPerComponent") as number) || 8;
	const bpp = Math.max(1, (colors * bpc + 7) >> 3),
		rb = (cols * colors * bpc + 7) >> 3;
	if (pr === 2) {
		if (bpc !== 8) return data;
		const o = data.slice();
		for (let r = 0; r + rb <= o.length; r += rb)
			for (let i = bpp; i < rb; i++) o[r + i] = (o[r + i]! + o[r + i - bpp]!) & 255;
		return o;
	}
	const rows = Math.floor(data.length / (rb + 1));
	const out = new Uint8Array(rows * rb);
	for (let r = 0; r < rows; r++) {
		const ft = data[r * (rb + 1)],
			src = r * (rb + 1) + 1,
			dst = r * rb,
			up = dst - rb;
		for (let i = 0; i < rb; i++) {
			const x = data[src + i]!,
				a = i >= bpp ? out[dst + i - bpp]! : 0,
				b = r ? out[up + i]! : 0,
				c = r && i >= bpp ? out[up + i - bpp]! : 0;
			let v: number;
			switch (ft) {
				case 0:
					v = x;
					break;
				case 1:
					v = x + a;
					break;
				case 2:
					v = x + b;
					break;
				case 3:
					v = x + ((a + b) >> 1);
					break;
				case 4: {
					const pp = a + b - c,
						pa = Math.abs(pp - a),
						pb = Math.abs(pp - b),
						pc = Math.abs(pp - c);
					v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
					break;
				}
				default:
					v = x;
			}
			out[dst + i] = v & 255;
		}
	}
	return out;
};

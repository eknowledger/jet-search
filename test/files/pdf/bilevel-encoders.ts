/**
 * Small encoders for the bilevel decoder tests, written from the standards (ITU-T T.4 and T.6 for fax, T.88 annex E
 * for the MQ coder), independent of the decoders: images are lists of rows, 1 = black.
 */
export type Image = number[][];

// T.4 modified Huffman codes: terminating codes 0..63 and makeup codes (multiples of 64) used by the tests.
const WHITE_TERM = [
	"00110101",
	"000111",
	"0111",
	"1000",
	"1011",
	"1100",
	"1110",
	"1111",
	"10011",
	"10100",
	"00111",
	"01000",
	"001000",
	"000011",
	"110100",
	"110101",
	"101010",
	"101011",
	"0100111",
	"0001100",
	"0001000",
	"0010111",
	"0000011",
	"0000100",
	"0101000",
	"0101011",
	"0010011",
	"0100100",
	"0011000",
	"00000010",
	"00000011",
	"00011010",
	"00011011",
	"00010010",
	"00010011",
	"00010100",
	"00010101",
	"00010110",
	"00010111",
	"00101000",
	"00101001",
	"00101010",
	"00101011",
	"00101100",
	"00101101",
	"00000100",
	"00000101",
	"00001010",
	"00001011",
	"01010010",
	"01010011",
	"01010100",
	"01010101",
	"00100100",
	"00100101",
	"01011000",
	"01011001",
	"01011010",
	"01011011",
	"01001010",
	"01001011",
	"00110010",
	"00110011",
	"00110100",
];
const WHITE_MAKEUP: Record<number, string> = { 64: "11011", 128: "10010", 192: "010111", 256: "0110111" };
const BLACK_TERM = [
	"0000110111",
	"010",
	"11",
	"10",
	"011",
	"0011",
	"0010",
	"00011",
	"000101",
	"000100",
	"0000100",
	"0000101",
	"0000111",
	"00000100",
	"00000111",
];
const BLACK_MAKEUP: Record<number, string> = { 64: "0000001111" };

class Bits {
	private out: number[] = [];
	private cur = 0;
	private n = 0;
	put(s: string): void {
		for (const ch of s) {
			this.cur = (this.cur << 1) | (ch === "1" ? 1 : 0);
			if (++this.n === 8) {
				this.out.push(this.cur);
				this.cur = 0;
				this.n = 0;
			}
		}
	}
	align(): void {
		while (this.n) this.put("0");
	}
	bytes(): Uint8Array {
		this.align();
		return Uint8Array.from(this.out);
	}
}

const run = (b: Bits, len: number, black: boolean): void => {
	const term = black ? BLACK_TERM : WHITE_TERM;
	const makeup = black ? BLACK_MAKEUP : WHITE_MAKEUP;
	while (len >= 64) {
		const m = Math.min(Math.floor(len / 64) * 64, black ? 64 : 256);
		const code = makeup[m];
		if (!code) throw new Error("test encoder has no makeup code for " + m);
		b.put(code);
		len -= m;
	}
	const code = term[len];
	if (!code) throw new Error(`test encoder has no ${black ? "black" : "white"} code for ${len}`);
	b.put(code);
};

/** Positions where the colour changes (the previous pixel of position 0 is white), then width twice. */
const changes = (row: number[], width: number): number[] => {
	const c: number[] = [];
	let prev = 0;
	for (let i = 0; i < width; i++) {
		const v = row[i] ? 1 : 0;
		if (v !== prev) c.push(i);
		prev = v;
	}
	c.push(width, width);
	return c;
};

/** T.6 (Group 4, K < 0). `endOfBlock` appends EOFB; `byteAlign` starts every row on a byte. */
export const encodeG4 = (
	img: Image,
	width: number,
	opts: { endOfBlock?: boolean; byteAlign?: boolean } = {},
): Uint8Array => {
	const b = new Bits();
	let ref = changes([], width);
	const colourAt = (r: number[] | null, pos: number): number => (r && r[pos] ? 1 : 0);
	for (let y = 0; y < img.length; y++) {
		const row = img[y]!;
		const cur = changes(row, width);
		const refRow = y > 0 ? img[y - 1]! : null;
		let a0 = -1;
		let colour = 0;
		while (a0 < width) {
			const a1 = cur.find((x) => x > a0)!;
			const a2 = cur.find((x) => x > a1) ?? width;
			// b1: first change on the reference line right of a0 whose new colour is the opposite of the current colour
			const start = a0 < 0 ? 0 : a0 + 1;
			let b1 = width;
			for (const x of ref)
				if (x >= start && x < width && colourAt(refRow, x) !== colour) {
					b1 = x;
					break;
				}
			const b2 = ref.find((x) => x > b1) ?? width;
			if (b2 < a1) {
				b.put("0001");
				a0 = b2;
			} else if (Math.abs(a1 - b1) <= 3) {
				b.put(["0000010", "000010", "010", "1", "011", "000011", "0000011"][a1 - b1 + 3]!);
				a0 = a1;
				colour ^= 1;
			} else {
				b.put("001");
				run(b, a1 - Math.max(a0, 0), colour === 1);
				run(b, a2 - a1, colour === 0);
				a0 = a2;
			}
		}
		ref = cur;
		if (opts.byteAlign) b.align();
	}
	if (opts.endOfBlock) b.put("000000000001000000000001");
	return b.bytes();
};

/** T.4 one-dimensional (K = 0) without EOL codes; with `byteAlign` every row starts on a byte. */
export const encodeG3 = (img: Image, width: number, opts: { byteAlign?: boolean } = {}): Uint8Array => {
	const b = new Bits();
	for (const row of img) {
		const c = changes(row, width);
		let pos = 0,
			colour = 0;
		for (const x of c) {
			if (pos >= width) break;
			run(b, x - pos, colour === 1);
			pos = x;
			colour ^= 1;
		}
		if (opts.byteAlign) b.align();
	}
	return b.bytes();
};

/** The rows as a PDF filter yields them: packed, most significant bit first, 1 = white. */
export const packWhiteIs1 = (img: Image, width: number): Uint8Array => {
	const rowBytes = (width + 7) >> 3;
	const out = new Uint8Array(rowBytes * img.length);
	img.forEach((row, y) => {
		for (let x = 0; x < rowBytes * 8; x++)
			if (x >= width || !row[x]) out[y * rowBytes + (x >> 3)]! |= 0x80 >> (x & 7);
	});
	return out;
};

// ---- MQ arithmetic encoder (T.88 E.2) ----
const QE = [
	0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1c01, 0x1601,
	0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201, 0x1c01, 0x1801, 0x1601, 0x1401,
	0x1201, 0x1101, 0x0ac1, 0x09c1, 0x08a1, 0x0521, 0x0441, 0x02a1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025,
	0x0015, 0x0009, 0x0005, 0x0001, 0x5601,
];
const NMPS = [
	1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
	32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46,
];
const NLPS = [
	1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27,
	28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46,
];
const SWITCH = [
	1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
	0, 0, 0, 0, 0, 0, 0, 0,
];

export class MQEncoder {
	private a = 0x8000;
	private c = 0;
	private ct = 12;
	private out: number[] = [0];
	private index = new Map<number, number>();
	private mps = new Map<number, number>();
	encode(cx: number, d: number): void {
		const i = this.index.get(cx) ?? 0;
		const mps = this.mps.get(cx) ?? 0;
		const qe = QE[i]!;
		this.a -= qe;
		if (d === mps) {
			if ((this.a & 0x8000) === 0) {
				if (this.a < qe) this.a = qe;
				else this.c += qe;
				this.index.set(cx, NMPS[i]!);
				this.renorm();
			} else this.c += qe;
		} else {
			if (this.a < qe) this.c += qe;
			else this.a = qe;
			if (SWITCH[i]) this.mps.set(cx, 1 - mps);
			this.index.set(cx, NLPS[i]!);
			this.renorm();
		}
	}
	private renorm(): void {
		do {
			this.a <<= 1;
			this.c *= 2;
			this.ct--;
			if (this.ct === 0) this.byteOut();
		} while ((this.a & 0x8000) === 0);
	}
	private byteOut(): void {
		const last = this.out.length - 1;
		if (this.out[last] === 0xff) {
			this.out.push(Math.floor(this.c / 2 ** 20));
			this.c %= 2 ** 20;
			this.ct = 7;
		} else if (this.c < 0x8000000) {
			this.out.push(Math.floor(this.c / 2 ** 19));
			this.c %= 2 ** 19;
			this.ct = 8;
		} else {
			this.out[last]!++;
			if (this.out[last] === 0xff) {
				this.c %= 0x8000000;
				this.out.push(Math.floor(this.c / 2 ** 20));
				this.c %= 2 ** 20;
				this.ct = 7;
			} else {
				this.out.push(Math.floor(this.c / 2 ** 19));
				this.c %= 2 ** 19;
				this.ct = 8;
			}
		}
	}
	/** Ends the code (FLUSH) and appends the 0xFF 0xAC marker. */
	finish(): Uint8Array {
		const temp = this.c + this.a;
		this.c = (this.c | 0xffff) >>> 0;
		if (this.c >= temp) this.c -= 0x8000;
		this.c *= 2 ** this.ct;
		this.byteOut();
		this.c *= 2 ** this.ct;
		this.byteOut();
		const bytes = this.out.slice(1);
		if (bytes[bytes.length - 1] !== 0xff) bytes.push(0xff);
		bytes.push(0xac);
		return Uint8Array.from(bytes);
	}
}

/** Generic region template 0 with the nominal adaptive pixels: arithmetic coded bitmap (T.88 6.2.5.3). */
export const encodeGenericTemplate0 = (img: Image, width: number): Uint8Array => {
	const tpl = [
		[-1, -2],
		[0, -2],
		[1, -2],
		[-2, -1],
		[-1, -1],
		[0, -1],
		[1, -1],
		[2, -1],
		[-4, 0],
		[-3, 0],
		[-2, 0],
		[-1, 0],
		[3, -1],
		[-3, -1],
		[2, -2],
		[-2, -2],
	].sort((p, q) => p[1]! - q[1]! || p[0]! - q[0]!);
	const enc = new MQEncoder();
	const px = (x: number, y: number): number => (y >= 0 && x >= 0 && x < width ? (img[y]![x] ? 1 : 0) : 0);
	for (let y = 0; y < img.length; y++)
		for (let x = 0; x < width; x++) {
			let cx = 0;
			tpl.forEach(([dx, dy], k) => {
				cx |= px(x + dx!, y + dy!) << (tpl.length - 1 - k);
			});
			enc.encode(cx, px(x, y));
		}
	return enc.finish();
};

const u32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

/** A JBIG2 segment (embedded organisation): header, then data. */
export const segment = (num: number, type: number, data: number[] | Uint8Array, page = 1): Uint8Array =>
	Uint8Array.from([...u32(num), type, 0, page, ...u32(data.length), ...data]);

export const pageInfo = (width: number, height: number): number[] => [
	...u32(width),
	...u32(height),
	...u32(300),
	...u32(300),
	0,
	0,
	0,
];

/** Immediate lossless generic region over the whole page at (0, 0). */
export const genericRegion = (width: number, height: number, mmr: boolean, coded: Uint8Array): number[] => [
	...u32(width),
	...u32(height),
	...u32(0),
	...u32(0),
	0,
	mmr ? 1 : 0,
	...(mmr ? [] : [3, 0xff, 0xfd, 0xff, 2, 0xfe, 0xfe, 0xfe]),
	...coded,
];

export const concat = (...parts: Uint8Array[]): Uint8Array => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
};

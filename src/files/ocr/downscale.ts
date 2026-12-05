/**
 * Scaling a picture for OCR with Jet's own filter. Chromium's createImageBitmap resize filled its discardable
 * memory (Skia's cache) in both the window and the browser process, about 214 MB over 280 photos, kept until
 * the OCR worker stopped; a plain decode adds none. So pictures are decoded at their own size and scaled here.
 *
 * One separable resampler: each output pixel is a weighted sum of the source pixels its filter covers, the
 * weights made once per size pair. Each source row is reduced across once (its pixels read four bytes at a
 * time), kept in a small ring of rows, and the output rows it completes are summed down from the ring. Rows
 * come in order and may come in bands, so a large picture never needs to be whole in memory beside its scaled
 * copy. RGBA in and out; the output is opaque (pictures are drawn on white before they get here).
 */

/** For each of m output pixels: the first source pixel (of n) it reads, how many, and their weights. */
type Taps = { start: Int32Array; count: Int32Array; at: Int32Array; weight: Float64Array; most: number };

/**
 * The source span and weights (summing to 1) of output pixel x of m, from n source pixels: an area average,
 * each source pixel weighed by how much of it the output pixel covers, edges at x * n / m (exactly the block's
 * mean at whole ratios).
 */
const span = (x: number, n: number, m: number): { i0: number; w: number[] } => {
	const scale = n / m;
	const a = (x * n) / m;
	const b = ((x + 1) * n) / m;
	const i0 = Math.floor(a);
	const w: number[] = [];
	for (let i = i0; i < Math.min(n, Math.ceil(b)); i++) w.push((Math.min(i + 1, b) - Math.max(i, a)) / scale);
	return { i0, w };
};

const makeTaps = (n: number, m: number): Taps => {
	const start = new Int32Array(m);
	const count = new Int32Array(m);
	const at = new Int32Array(m);
	const weights: number[] = [];
	let most = 0;
	for (let x = 0; x < m; x++) {
		const { i0, w } = span(x, n, m);
		start[x] = i0;
		count[x] = w.length;
		at[x] = weights.length;
		weights.push(...w);
		most = Math.max(most, w.length);
	}
	return { start, count, at, weight: Float64Array.from(weights), most };
};

/** Tap tables made lately, by sizes: a picture's copies, and the next picture's of the same sizes. */
const tables = new Map<string, Taps>();
const TABLES_KEPT = 8;
const tapsFor = (n: number, m: number): Taps => {
	const key = `${n}>${m}`;
	let t = tables.get(key);
	if (!t) {
		t = makeTaps(n, m);
		if (tables.size >= TABLES_KEPT) tables.delete(tables.keys().next().value as string);
		tables.set(key, t);
	}
	return t;
};

/** A pixel's four bytes read as one number put R in its low byte only on a little-endian machine. */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** A channel's value, rounded (and kept within 0 to 255 against float error). */
const byte = (v: number): number => (v <= 0 ? 0 : v >= 254.5 ? 255 : (v + 0.5) | 0);

export class Resampler {
	private readonly cols: Taps;
	private readonly rows: Taps;
	/** Whole ratios with the box: plain sums of each block. */
	private readonly whole: { rx: number; ry: number } | null;
	/** Source rows reduced across (three values a pixel), the last `rows.most` of them. */
	private readonly ring: Float64Array[];
	private readonly acc: Float64Array;
	private row = 0;
	private next = 0;

	constructor(
		private readonly iw: number,
		private readonly ih: number,
		private readonly w: number,
		private readonly h: number,
		private readonly out: Uint8Array | Uint8ClampedArray,
	) {
		if (!LITTLE_ENDIAN) throw new Error("the OCR scaler reads pixels as on a little-endian machine");
		if (out.length < w * h * 4) throw new Error("the scaled picture's output is too small");
		this.whole = iw % w === 0 && ih % h === 0 ? { rx: iw / w, ry: ih / h } : null;
		this.cols = tapsFor(iw, w);
		this.rows = tapsFor(ih, h);
		this.ring = Array.from({ length: this.whole ? 0 : this.rows.most }, () => new Float64Array(w * 3));
		this.acc = new Float64Array(w * 3);
	}

	/** Whether every source row came. */
	get done(): boolean {
		return this.row === this.ih;
	}

	/** The next `rows` source rows (RGBA, iw pixels each), from the start of `data`. */
	push(data: Uint8Array | Uint8ClampedArray, rows: number): void {
		if (this.row + rows > this.ih) throw new Error("more rows than the picture has");
		if (data.length < rows * this.iw * 4) throw new Error("fewer pixels than the rows given");
		// a pixel at a time (copied only when the bytes do not start at a 4-byte boundary)
		const aligned = data.byteOffset % 4 === 0 ? data : data.slice(0, rows * this.iw * 4);
		const px = new Uint32Array(aligned.buffer, aligned.byteOffset, rows * this.iw);
		for (let r = 0; r < rows; r++) {
			if (this.whole) this.addWhole(px, r * this.iw);
			else this.add(px, r * this.iw);
		}
	}

	private add(px: Uint32Array, base: number): void {
		const { start, count, at, weight } = this.cols;
		const j = this.row++;
		const across = this.ring[j % this.ring.length]!;
		for (let x = 0, o = 0; x < this.w; x++, o += 3) {
			let r = 0;
			let g = 0;
			let b = 0;
			let p = base + start[x]!;
			for (let k = at[x]!, e = k + count[x]!; k < e; k++, p++) {
				const v = px[p]!;
				const c = weight[k]!;
				r += c * (v & 255);
				g += c * ((v >>> 8) & 255);
				b += c * ((v >>> 16) & 255);
			}
			across[o] = r;
			across[o + 1] = g;
			across[o + 2] = b;
		}
		// the output rows whose last source row this is
		const rows = this.rows;
		while (this.next < this.h && rows.start[this.next]! + rows.count[this.next]! - 1 <= j) this.emit(this.next++);
	}

	private emit(y: number): void {
		const { start, count, at, weight } = this.rows;
		const acc = this.acc.fill(0);
		const n = acc.length;
		for (let k = 0; k < count[y]!; k++) {
			const c = weight[at[y]! + k]!;
			const src = this.ring[(start[y]! + k) % this.ring.length]!;
			for (let i = 0; i < n; i++) acc[i]! += c * src[i]!;
		}
		this.write(y, acc, 1);
	}

	/** A whole-ratio box: each block's plain sum, then its mean. */
	private addWhole(px: Uint32Array, base: number): void {
		const { rx, ry } = this.whole!;
		const j = this.row++;
		const acc = this.acc;
		if (j % ry === 0) acc.fill(0);
		for (let x = 0, p = base, o = 0; x < this.w; x++, o += 3) {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let k = 0; k < rx; k++, p++) {
				const v = px[p]!;
				r += v & 255;
				g += (v >>> 8) & 255;
				b += (v >>> 16) & 255;
			}
			acc[o]! += r;
			acc[o + 1]! += g;
			acc[o + 2]! += b;
		}
		if (j % ry === ry - 1) this.write((j + 1) / ry - 1, acc, 1 / (rx * ry));
	}

	/** Output row y from its sums (times k), opaque. */
	private write(y: number, acc: Float64Array, k: number): void {
		const out = this.out;
		for (let x = 0, o = y * this.w * 4, i = 0; x < this.w; x++, o += 4, i += 3) {
			out[o] = byte(acc[i]! * k);
			out[o + 1] = byte(acc[i + 1]! * k);
			out[o + 2] = byte(acc[i + 2]! * k);
			out[o + 3] = 255;
		}
	}
}

/** A whole RGBA picture scaled to w x h (into `out` when given). */
export const resample = <T extends Uint8Array | Uint8ClampedArray = Uint8ClampedArray>(
	src: { data: Uint8Array | Uint8ClampedArray; width: number; height: number },
	w: number,
	h: number,
	out: T = new Uint8ClampedArray(w * h * 4) as T,
): T => {
	new Resampler(src.width, src.height, w, h, out).push(src.data, src.height);
	return out;
};

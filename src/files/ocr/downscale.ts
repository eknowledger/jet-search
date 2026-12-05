/**
 * Scaling a picture for OCR with Jet's own filter. Chromium's createImageBitmap resize filled its discardable
 * memory (Skia's cache) in both the window and the browser process, about 214 MB over 280 photos, kept until
 * the OCR worker stopped; a plain decode adds none. So pictures are decoded at their own size and scaled here.
 *
 * The route Chromium's high-quality resize takes, which read as well: first an exact area average by a whole
 * factor on each axis, down to within 2x of the target (plain block sums), then a Mitchell-Netravali cubic
 * (B = C = 1/3) over that smaller picture, a little sharper than an average alone. Rows come in order and may
 * come in bands, and each stage keeps only the rows it still needs, so a large picture never needs to be whole
 * in memory beside its scaled copy. RGBA in and out (pixels read four bytes at a time); the output is opaque
 * (pictures are drawn on white before they get here).
 */

/** Something that takes a picture's rows in order. */
type Rows = { push(data: Uint8Array | Uint8ClampedArray, rows: number): void };

/** A pixel's four bytes read as one number put R in its low byte only on a little-endian machine. */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** The rows' pixels a pixel at a time (copied only when the bytes do not start at a 4-byte boundary). */
const pixels = (data: Uint8Array | Uint8ClampedArray, n: number): Uint32Array => {
	if (data.length < n * 4) throw new Error("fewer pixels than the rows given");
	const aligned = data.byteOffset % 4 === 0 ? data : data.slice(0, n * 4);
	return new Uint32Array(aligned.buffer, aligned.byteOffset, n);
};

/** A channel's value, rounded and kept in 0 to 255 (the cubic overshoots a little at edges). */
const byte = (v: number): number => (v <= 0 ? 0 : v >= 254.5 ? 255 : (v + 0.5) | 0);

/** What takes the block average's rows: three sums a pixel, each times k its mean. */
type Means = { mean(sum: Float64Array, k: number): void };

/**
 * The area average by whole factors fx x fy: each output pixel the mean of its block, handed on unrounded.
 * Source pixels past the last whole block (fewer than a factor, at the right and bottom edges) are left out.
 */
class Blocks implements Rows {
	private readonly w: number;
	private readonly h: number;
	private readonly sum: Float64Array;
	private row = 0;

	constructor(
		private readonly iw: number,
		ih: number,
		private readonly fx: number,
		private readonly fy: number,
		private readonly next: Means,
	) {
		this.w = Math.floor(iw / fx);
		this.h = Math.floor(ih / fy);
		this.sum = new Float64Array(this.w * 3);
	}

	push(data: Uint8Array | Uint8ClampedArray, rows: number): void {
		const px = pixels(data, rows * this.iw);
		const { w, fx, fy, sum } = this;
		for (let r = 0; r < rows; r++) {
			const j = this.row++;
			if (j >= this.h * fy) continue;
			if (j % fy === 0) sum.fill(0);
			for (let x = 0, p = r * this.iw, o = 0; x < w; x++, o += 3) {
				let red = 0;
				let green = 0;
				let blue = 0;
				for (let k = 0; k < fx; k++, p++) {
					const v = px[p]!;
					red += v & 255;
					green += (v >>> 8) & 255;
					blue += (v >>> 16) & 255;
				}
				sum[o]! += red;
				sum[o + 1]! += green;
				sum[o + 2]! += blue;
			}
			if (j % fy === fy - 1) this.next.mean(sum, 1 / (fx * fy));
		}
	}
}

/** For each of m output pixels: the first source pixel (of n) it reads, how many, and their weights. */
type Taps = { start: Int32Array; count: Int32Array; at: Int32Array; weight: Float64Array; most: number };

const mitchell = (x: number): number => {
	const t = Math.abs(x);
	if (t < 1) return (7 * t * t * t - 12 * t * t + 16 / 3) / 6;
	if (t < 2) return ((-7 / 3) * t * t * t + 12 * t * t - 20 * t + 32 / 3) / 6;
	return 0;
};

/**
 * The Mitchell cubic's taps from n source pixels to m, centres matched: the source pixels within 2 of the
 * centre, as a cubic sampler reads them (the blocks before it leave less than 2x to shrink, so it is not
 * stretched). Cut by the source's edges, the weights left are made to sum to 1.
 */
const makeTaps = (n: number, m: number): Taps => {
	const scale = n / m;
	const start = new Int32Array(m);
	const count = new Int32Array(m);
	const at = new Int32Array(m);
	const weights: number[] = [];
	let most = 0;
	for (let x = 0; x < m; x++) {
		const centre = (x + 0.5) * scale;
		const i0 = Math.max(0, Math.floor(centre - 2));
		const i1 = Math.min(n, Math.ceil(centre + 2));
		const w: number[] = [];
		for (let i = i0; i < i1; i++) w.push(mitchell(i + 0.5 - centre));
		const sum = w.reduce((s, v) => s + v, 0);
		start[x] = i0;
		count[x] = w.length;
		at[x] = weights.length;
		for (const v of w) weights.push(v / sum);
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

/**
 * The cubic pass, separable: each source row is reduced across once and kept in a ring of the rows still
 * needed; the output rows it completes are summed down from the ring.
 */
class Cubic implements Rows, Means {
	private readonly cols: Taps;
	private readonly rows: Taps;
	private readonly ring: Float64Array[];
	private readonly acc: Float64Array;
	private row = 0;
	private next = 0;

	constructor(
		private readonly iw: number,
		ih: number,
		private readonly w: number,
		private readonly h: number,
		private readonly out: Uint8Array | Uint8ClampedArray,
	) {
		this.cols = tapsFor(iw, w);
		this.rows = tapsFor(ih, h);
		this.ring = Array.from({ length: this.rows.most }, () => new Float64Array(w * 3));
		this.acc = new Float64Array(w * 3);
	}

	push(data: Uint8Array | Uint8ClampedArray, rows: number): void {
		const px = pixels(data, rows * this.iw);
		for (let r = 0; r < rows; r++) this.add(px, r * this.iw);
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
		this.added(j);
	}

	/** A row of the block average, reduced across alike. */
	mean(sum: Float64Array, scale: number): void {
		const { start, count, at, weight } = this.cols;
		const j = this.row++;
		const across = this.ring[j % this.ring.length]!;
		for (let x = 0, o = 0; x < this.w; x++, o += 3) {
			let r = 0;
			let g = 0;
			let b = 0;
			let p = start[x]! * 3;
			for (let k = at[x]!, e = k + count[x]!; k < e; k++, p += 3) {
				const c = weight[k]!;
				r += c * sum[p]!;
				g += c * sum[p + 1]!;
				b += c * sum[p + 2]!;
			}
			across[o] = r * scale;
			across[o + 1] = g * scale;
			across[o + 2] = b * scale;
		}
		this.added(j);
	}

	/** Emits the output rows whose last source row is row j. */
	private added(j: number): void {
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
		const out = this.out;
		for (let x = 0, o = y * this.w * 4, i = 0; x < this.w; x++, o += 4, i += 3) {
			out[o] = byte(acc[i]!);
			out[o + 1] = byte(acc[i + 1]!);
			out[o + 2] = byte(acc[i + 2]!);
			out[o + 3] = 255;
		}
	}
}

/**
 * Rows written as they come into the output: the picture's own (asked at its own size), or the block
 * average's when it lands on the size asked.
 */
class Copy implements Rows, Means {
	private row = 0;
	constructor(
		private readonly w: number,
		private readonly out: Uint8Array | Uint8ClampedArray,
	) {}

	push(data: Uint8Array | Uint8ClampedArray, rows: number): void {
		this.out.set(data.subarray(0, rows * this.w * 4), this.row * this.w * 4);
		this.row += rows;
	}

	mean(sum: Float64Array, k: number): void {
		const out = this.out;
		for (let x = 0, o = this.row++ * this.w * 4, i = 0; x < this.w; x++, o += 4, i += 3) {
			out[o] = byte(sum[i]! * k);
			out[o + 1] = byte(sum[i + 1]! * k);
			out[o + 2] = byte(sum[i + 2]! * k);
			out[o + 3] = 255;
		}
	}
}

/** A picture's scaler from iw x ih to w x h into `out`: the block average, then the cubic where it is needed. */
export class Resampler {
	private readonly first: Rows;
	private row = 0;

	constructor(
		iw: number,
		private readonly ih: number,
		w: number,
		h: number,
		out: Uint8Array | Uint8ClampedArray,
	) {
		if (!LITTLE_ENDIAN) throw new Error("the OCR scaler reads pixels as on a little-endian machine");
		if (out.length < w * h * 4) throw new Error("the scaled picture's output is too small");
		// whole factors down to within 2x of the target (none when growing)
		const fx = Math.max(1, Math.floor(iw / w));
		const fy = Math.max(1, Math.floor(ih / h));
		const mw = Math.floor(iw / fx);
		const mh = Math.floor(ih / fy);
		const last = mw === w && mh === h ? new Copy(w, out) : new Cubic(mw, mh, w, h, out);
		this.first = fx === 1 && fy === 1 ? last : new Blocks(iw, ih, fx, fy, last);
	}

	/** Whether every source row came. */
	get done(): boolean {
		return this.row === this.ih;
	}

	/** The next `rows` source rows (RGBA, iw pixels each), from the start of `data`. */
	push(data: Uint8Array | Uint8ClampedArray, rows: number): void {
		if (this.row + rows > this.ih) throw new Error("more rows than the picture has");
		this.row += rows;
		this.first.push(data, rows);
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

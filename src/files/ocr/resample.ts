/**
 * Scaling a picture for OCR with Jet's own filter. Chromium's createImageBitmap resize filled its discardable
 * memory (Skia's cache) in both the window and the browser process, about 214 MB over 280 photos, kept until
 * the OCR worker stopped; a plain decode adds none. So pictures are decoded at their own size and scaled here.
 *
 * Close to the route Chromium's high-quality resize takes, which read as well (its mip levels halve, and it
 * treats edges otherwise): first an exact area average by a whole factor on each axis, down to within 2x of
 * the target (plain block sums; the source pixels no whole block fills, fewer than a factor, are left out at
 * the right and bottom edges, or at the left and top ones by `Edges`), then a Mitchell-Netravali cubic (B = C = 1/3) over that smaller picture, a
 * little sharper than an average alone. Several sizes can be made
 * in one pass: their block sums are shared as far as their factors share a divisor (the checker's 640 px copy
 * from the 1280 px one's sums), which gives the same pixels as making each alone. Rows come in order and may
 * come in bands, and each stage keeps only the rows it still needs, so a large picture never needs to be whole
 * in memory beside its scaled copies. RGBA in and out, pixels read four bytes at a time and RGB only (the
 * output is opaque: pictures are drawn on white before they get here).
 */

/**
 * Where whole blocks leave out the source pixels that do not fill one (fewer than a factor): at the right and
 * bottom, or at the left (`left`) and top (`top`). Left out at the start at every stage, the shared blocks
 * still leave out what each size leaves out alone.
 */
export type Edges = { left: boolean; top: boolean };

/** A size to make, and where its RGBA goes. */
export type Target = { w: number; h: number; out: Uint8Array | Uint8ClampedArray };

/** Something that takes a picture's rows in order (RGBA, four bytes a pixel). */
type Rows = { push(px: Uint32Array, base: number): void };
/** Something that takes rows of block sums: three a pixel, each the sum of n source pixels. */
type Sums = { sums(sum: Float32Array, n: number): void };

/** A pixel's four bytes read as one number put R in its low byte only on a little-endian machine. */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** A channel's value, rounded and kept in 0 to 255 (the cubic overshoots a little at edges). */
const byte = (v: number): number => (v <= 0 ? 0 : v >= 254.5 ? 255 : (v + 0.5) | 0);

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Block sums by whole factors fx x fy of the picture's rows (the first stage). Source pixels no whole block
 * fills (fewer than a factor) are left out, at the right and bottom, or at the left and top by `Edges`. The
 * sums are whole numbers,
 * exact in 32-bit floats (at most 255 x the block's pixels).
 */
class Blocks implements Rows {
	private readonly w: number;
	private readonly h: number;
	private readonly sum: Float32Array;
	/** The remainder left out at the left and top (else at the right and bottom), in source pixels. */
	private readonly ox: number;
	private readonly oy: number;
	private row = 0;

	constructor(
		iw: number,
		ih: number,
		private readonly fx: number,
		private readonly fy: number,
		private readonly next: Sums,
		edges: Edges,
	) {
		this.w = Math.floor(iw / fx);
		this.h = Math.floor(ih / fy);
		this.sum = new Float32Array(this.w * 3);
		this.ox = edges.left ? iw - this.w * fx : 0;
		this.oy = edges.top ? ih - this.h * fy : 0;
	}

	push(px: Uint32Array, base: number): void {
		const { w, fx, fy, sum } = this;
		const j = this.row++ - this.oy;
		if (j < 0 || j >= this.h * fy) return;
		if (j % fy === 0) sum.fill(0);
		for (let x = 0, p = base + this.ox, o = 0; x < w; x++, o += 3) {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let k = 0; k < fx; k++, p++) {
				const v = px[p]!;
				r += v & 255;
				g += (v >>> 8) & 255;
				b += (v >>> 16) & 255;
			}
			sum[o]! += r;
			sum[o + 1]! += g;
			sum[o + 2]! += b;
		}
		if (j % fy === fy - 1) this.next.sums(sum, fx * fy);
	}
}

/** Block sums of block sums, by whole factors (a coarser size from a finer one's sums: the same sums). */
class MoreBlocks implements Sums {
	private readonly w: number;
	private readonly h: number;
	private readonly sum: Float32Array;
	/** The remainder left out at the left and top (else at the right and bottom), in source pixels. */
	private readonly ox: number;
	private readonly oy: number;
	private row = 0;

	constructor(
		iw: number,
		ih: number,
		private readonly fx: number,
		private readonly fy: number,
		private readonly next: Sums,
		edges: Edges,
	) {
		this.w = Math.floor(iw / fx);
		this.h = Math.floor(ih / fy);
		this.sum = new Float32Array(this.w * 3);
		this.ox = edges.left ? iw - this.w * fx : 0;
		this.oy = edges.top ? ih - this.h * fy : 0;
	}

	sums(src: Float32Array, n: number): void {
		const { w, fx, fy, sum } = this;
		const j = this.row++ - this.oy;
		if (j < 0 || j >= this.h * fy) return;
		if (j % fy === 0) sum.fill(0);
		for (let x = 0, p = this.ox * 3, o = 0; x < w; x++, o += 3) {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let i = 0; i < fx; i++, p += 3) {
				r += src[p]!;
				g += src[p + 1]!;
				b += src[p + 2]!;
			}
			sum[o]! += r;
			sum[o + 1]! += g;
			sum[o + 2]! += b;
		}
		if (j % fy === fy - 1) this.next.sums(sum, n * fx * fy);
	}
}

/** Rows of sums handed to several stages alike. */
class Fan implements Sums {
	constructor(private readonly to: Sums[]) {}
	sums(sum: Float32Array, n: number): void {
		for (const t of this.to) t.sums(sum, n);
	}
}

/** The cubic reads four source pixels for each output pixel (the support of a cubic sampler). */
const TAPS = 4;

/** For each of m output pixels, its four source pixels (of n) and their weights: tap k of x at x * 4 + k. */
type Taps = { index: Int32Array; weight: Float32Array };

const mitchell = (x: number): number => {
	const t = Math.abs(x);
	if (t < 1) return (7 * t * t * t - 12 * t * t + 16 / 3) / 6;
	if (t < 2) return ((-7 / 3) * t * t * t + 12 * t * t - 20 * t + 32 / 3) / 6;
	return 0;
};

/**
 * The Mitchell cubic's taps from n source pixels to m, centres matched: the four source pixels within 2 of
 * the centre, as a cubic sampler reads them (the blocks before it leave less than 2x to shrink, so it is not
 * stretched). A tap past the source's edge reads the edge pixel with no weight, and the weights left are
 * made to sum to 1.
 */
const makeTaps = (n: number, m: number): Taps => {
	const scale = n / m;
	const index = new Int32Array(m * TAPS);
	const weight = new Float32Array(m * TAPS);
	for (let x = 0; x < m; x++) {
		const centre = (x + 0.5) * scale;
		// the pixels whose centres (i + 0.5) lie within 2 of it
		const i0 = Math.floor(centre - 1.5);
		let sum = 0;
		for (let k = 0; k < TAPS; k++) {
			const i = i0 + k;
			const w = i < 0 || i >= n ? 0 : mitchell(i + 0.5 - centre);
			index[x * TAPS + k] = Math.min(n - 1, Math.max(0, i));
			weight[x * TAPS + k] = w;
			sum += w;
		}
		for (let k = 0; k < TAPS; k++) weight[x * TAPS + k]! /= sum;
	}
	return { index, weight };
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
 * The cubic pass, separable: each row (of the picture, or of block sums) is reduced across once and kept in a
 * ring of the four rows an output row reads; each output row is summed down from them as its last one comes.
 */
class Cubic implements Rows, Sums {
	private readonly cols: Taps;
	private readonly rows: Taps;
	/** Rows reduced across, by row number modulo the ring's length (three values a pixel). */
	private readonly ring: Float32Array[];
	private row = 0;
	private next = 0;

	constructor(
		iw: number,
		ih: number,
		private readonly w: number,
		private readonly h: number,
		private readonly out: Uint8Array | Uint8ClampedArray,
	) {
		this.cols = tapsFor(iw, w);
		this.rows = tapsFor(ih, h);
		this.ring = Array.from({ length: TAPS }, () => new Float32Array(w * 3));
	}

	push(px: Uint32Array, base: number): void {
		const { index, weight } = this.cols;
		const across = this.ring[this.row % TAPS]!;
		for (let x = 0, o = 0, q = 0; x < this.w; x++, o += 3, q += TAPS) {
			const v0 = px[base + index[q]!]!;
			const v1 = px[base + index[q + 1]!]!;
			const v2 = px[base + index[q + 2]!]!;
			const v3 = px[base + index[q + 3]!]!;
			// plain locals: a destructured array would be one allocation a pixel
			const c0 = weight[q]!;
			const c1 = weight[q + 1]!;
			const c2 = weight[q + 2]!;
			const c3 = weight[q + 3]!;
			across[o] = c0 * (v0 & 255) + c1 * (v1 & 255) + c2 * (v2 & 255) + c3 * (v3 & 255);
			across[o + 1] =
				c0 * ((v0 >>> 8) & 255) + c1 * ((v1 >>> 8) & 255) + c2 * ((v2 >>> 8) & 255) + c3 * ((v3 >>> 8) & 255);
			across[o + 2] =
				c0 * ((v0 >>> 16) & 255) +
				c1 * ((v1 >>> 16) & 255) +
				c2 * ((v2 >>> 16) & 255) +
				c3 * ((v3 >>> 16) & 255);
		}
		this.added();
	}

	sums(sum: Float32Array, n: number): void {
		const { index, weight } = this.cols;
		const across = this.ring[this.row % TAPS]!;
		// the mean's 1 / n made here, from the whole count: shared or not, the same number
		const scale = 1 / n;
		for (let x = 0, o = 0, q = 0; x < this.w; x++, o += 3, q += TAPS) {
			const p0 = index[q]! * 3;
			const p1 = index[q + 1]! * 3;
			const p2 = index[q + 2]! * 3;
			const p3 = index[q + 3]! * 3;
			const c0 = weight[q]! * scale;
			const c1 = weight[q + 1]! * scale;
			const c2 = weight[q + 2]! * scale;
			const c3 = weight[q + 3]! * scale;
			across[o] = c0 * sum[p0]! + c1 * sum[p1]! + c2 * sum[p2]! + c3 * sum[p3]!;
			across[o + 1] = c0 * sum[p0 + 1]! + c1 * sum[p1 + 1]! + c2 * sum[p2 + 1]! + c3 * sum[p3 + 1]!;
			across[o + 2] = c0 * sum[p0 + 2]! + c1 * sum[p1 + 2]! + c2 * sum[p2 + 2]! + c3 * sum[p3 + 2]!;
		}
		this.added();
	}

	/** Emits the output rows whose last row this one is. */
	private added(): void {
		const j = this.row++;
		const { index } = this.rows;
		while (this.next < this.h && index[this.next * TAPS + TAPS - 1]! <= j) this.emit(this.next++);
	}

	private emit(y: number): void {
		const { index, weight } = this.rows;
		const q = y * TAPS;
		const ring = this.ring;
		const s0 = ring[index[q]! % TAPS]!;
		const s1 = ring[index[q + 1]! % TAPS]!;
		const s2 = ring[index[q + 2]! % TAPS]!;
		const s3 = ring[index[q + 3]! % TAPS]!;
		const c0 = weight[q]!;
		const c1 = weight[q + 1]!;
		const c2 = weight[q + 2]!;
		const c3 = weight[q + 3]!;
		const out = this.out;
		for (let x = 0, o = y * this.w * 4, i = 0; x < this.w; x++, o += 4, i += 3) {
			out[o] = byte(c0 * s0[i]! + c1 * s1[i]! + c2 * s2[i]! + c3 * s3[i]!);
			out[o + 1] = byte(c0 * s0[i + 1]! + c1 * s1[i + 1]! + c2 * s2[i + 1]! + c3 * s3[i + 1]!);
			out[o + 2] = byte(c0 * s0[i + 2]! + c1 * s1[i + 2]! + c2 * s2[i + 2]! + c3 * s3[i + 2]!);
			out[o + 3] = 255;
		}
	}
}

/**
 * Rows written as they come into the output: the picture's own (asked at its own size), or the block sums'
 * means when they land on the size asked.
 */
class Copy implements Rows, Sums {
	private row = 0;
	constructor(
		private readonly w: number,
		private readonly out: Uint8Array | Uint8ClampedArray,
	) {}

	push(px: Uint32Array, base: number): void {
		const out = this.out;
		for (let x = 0, p = base, o = this.row++ * this.w * 4; x < this.w; x++, p++, o += 4) {
			const v = px[p]!;
			out[o] = v & 255;
			out[o + 1] = (v >>> 8) & 255;
			out[o + 2] = (v >>> 16) & 255;
			out[o + 3] = 255;
		}
	}

	sums(sum: Float32Array, n: number): void {
		const out = this.out;
		const k = 1 / n;
		for (let x = 0, o = this.row++ * this.w * 4, i = 0; x < this.w; x++, o += 4, i += 3) {
			out[o] = byte(sum[i]! * k);
			out[o + 1] = byte(sum[i + 1]! * k);
			out[o + 2] = byte(sum[i + 2]! * k);
			out[o + 3] = 255;
		}
	}
}

/** The last stage for a target from a picture of iw x ih: a copy when it is the size, else the cubic. */
const finish = (iw: number, ih: number, t: Target): Rows & Sums =>
	iw === t.w && ih === t.h ? new Copy(t.w, t.out) : new Cubic(iw, ih, t.w, t.h, t.out);

/**
 * A picture's scaler from iw x ih to each target: block sums by whole factors down to within 2x of it (none
 * when growing), shared between the targets as far as their factors allow, then the cubic where it is needed.
 */
export class Resampler {
	private readonly first: Rows[] = [];
	private row = 0;

	constructor(
		private readonly iw: number,
		private readonly ih: number,
		targets: readonly Target[],
		edges: Edges = { left: false, top: false },
	) {
		if (!LITTLE_ENDIAN) throw new Error("the OCR scaler reads pixels as on a little-endian machine");
		if (!targets.length) throw new Error("the OCR scaler was given no size to make");
		for (const t of targets)
			if (t.out.length < t.w * t.h * 4) throw new Error("a scaled copy's output is too small");
		const fx = targets.map((t) => Math.max(1, Math.floor(iw / t.w)));
		const fy = targets.map((t) => Math.max(1, Math.floor(ih / t.h)));
		// the factor every target's blocks are made of, on each axis
		const gx = fx.reduce(gcd);
		const gy = fy.reduce(gcd);
		if (gx * gy === 1) {
			targets.forEach((t, i) =>
				this.first.push(
					fx[i]! * fy[i]! === 1
						? finish(iw, ih, t)
						: new Blocks(
								iw,
								ih,
								fx[i]!,
								fy[i]!,
								finish(Math.floor(iw / fx[i]!), Math.floor(ih / fy[i]!), t),
								edges,
							),
				),
			);
			return;
		}
		const [sw, sh] = [Math.floor(iw / gx), Math.floor(ih / gy)];
		const each = targets.map((t, i) => {
			const [ax, ay] = [fx[i]! / gx, fy[i]! / gy];
			const last = finish(Math.floor(sw / ax), Math.floor(sh / ay), t);
			return ax * ay === 1 ? last : new MoreBlocks(sw, sh, ax, ay, last, edges);
		});
		this.first.push(new Blocks(iw, ih, gx, gy, each.length === 1 ? each[0]! : new Fan(each), edges));
	}

	/** Whether every source row came. */
	get done(): boolean {
		return this.row === this.ih;
	}

	/** The next `rows` source rows (RGBA, iw pixels each), from the start of `data`. */
	push(data: Uint8Array | Uint8ClampedArray, rows: number): void {
		if (this.row + rows > this.ih) throw new Error("more rows than the picture has");
		const n = rows * this.iw;
		if (data.length < n * 4) throw new Error("fewer pixels than the rows given");
		// a pixel at a time (copied only when the bytes do not start at a 4-byte boundary)
		const aligned = data.byteOffset % 4 === 0 ? data : data.slice(0, n * 4);
		const px = new Uint32Array(aligned.buffer, aligned.byteOffset, n);
		for (let r = 0; r < rows; r++) for (const s of this.first) s.push(px, r * this.iw);
		this.row += rows;
	}
}

/** A whole RGBA picture scaled to w x h (into `out` when given). */
export const resample = <T extends Uint8Array | Uint8ClampedArray = Uint8ClampedArray>(
	src: { data: Uint8Array | Uint8ClampedArray; width: number; height: number },
	w: number,
	h: number,
	out: T = new Uint8ClampedArray(w * h * 4) as T,
): T => {
	new Resampler(src.width, src.height, [{ w, h, out }]).push(src.data, src.height);
	return out;
};

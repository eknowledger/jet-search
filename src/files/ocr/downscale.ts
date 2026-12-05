/**
 * Scaling a picture for OCR with Jet's own filter. Chromium's createImageBitmap resize filled its discardable
 * memory (Skia's cache) in both the window and the browser process, about 214 MB over 280 photos, kept until
 * the OCR worker stopped; a plain decode adds none. So pictures are decoded at their own size and scaled here.
 *
 * The filter is an area average (box): each output pixel is the mean of the source area it covers, each
 * source pixel weighed by how much of it falls inside (exactly the block's mean at whole ratios). It is what
 * keeps thin strokes of text, and it is separable: each source row is reduced across once, then added into
 * the output rows it falls in (one or two when scaling down). Rows come in order and may come in bands, so a large picture never
 * needs to be whole in memory beside its scaled copy. RGBA in and out; the output is opaque (pictures are
 * drawn on white before they get here).
 */

/** Where each output pixel's span starts in the source, and the weight of each source pixel in it. */
type Taps = { start: Int32Array; count: Int32Array; weight: Float64Array; at: Int32Array };

/** The source pixels (of n) each of m output pixels covers, by edges at i * n / m (exact at whole ratios). */
const taps = (n: number, m: number): Taps => {
	const start = new Int32Array(m);
	const count = new Int32Array(m);
	const at = new Int32Array(m);
	const weights: number[] = [];
	for (let x = 0; x < m; x++) {
		const a = (x * n) / m;
		const b = ((x + 1) * n) / m;
		const i0 = Math.floor(a);
		const i1 = Math.min(n, Math.ceil(b));
		start[x] = i0;
		at[x] = weights.length;
		for (let i = i0; i < i1; i++) weights.push(Math.min(i + 1, b) - Math.max(i, a));
		count[x] = i1 - i0;
	}
	return { start, count, weight: Float64Array.from(weights), at };
};

export class BoxScaler {
	private readonly cols: Taps;
	/** The sum of the weights of each output pixel: its area in source pixels. */
	private readonly area: number;
	/** The current source row reduced across: three values (RGB) per output pixel. */
	private readonly across: Float64Array;
	/** Output rows still receiving source rows, by row; and spare ones. */
	private readonly open = new Map<number, Float64Array>();
	private readonly spare: Float64Array[] = [];
	private row = 0;

	constructor(
		private readonly iw: number,
		private readonly ih: number,
		private readonly w: number,
		private readonly h: number,
		private readonly out: Uint8Array | Uint8ClampedArray,
	) {
		if (out.length < w * h * 4) throw new Error("the scaled picture's output is too small");
		this.cols = taps(iw, w);
		this.area = (iw * ih) / (w * h);
		this.across = new Float64Array(w * 3);
	}

	/** Whether every source row came. */
	get done(): boolean {
		return this.row === this.ih;
	}

	/** The next `rows` source rows (RGBA, iw pixels each), from the start of `data`. */
	push(data: ArrayLike<number>, rows: number): void {
		if (this.row + rows > this.ih) throw new Error("more rows than the picture has");
		for (let r = 0; r < rows; r++) this.add(data, r * this.iw * 4);
	}

	private add(data: ArrayLike<number>, base: number): void {
		const { start, count, weight, at } = this.cols;
		const across = this.across;
		for (let x = 0; x < this.w; x++) {
			let r = 0;
			let g = 0;
			let b = 0;
			let p = base + start[x]! * 4;
			for (let k = 0, q = at[x]!; k < count[x]!; k++, q++, p += 4) {
				const c = weight[q]!;
				r += c * data[p]!;
				g += c * data[p + 1]!;
				b += c * data[p + 2]!;
			}
			across[x * 3] = r;
			across[x * 3 + 1] = g;
			across[x * 3 + 2] = b;
		}
		// the output rows this source row falls in, and how much of it each takes
		const j = this.row++;
		const { ih, h } = this;
		for (let y = Math.floor((j * h) / ih); y < h; y++) {
			const y0 = (y * ih) / h;
			if (y0 >= j + 1) break;
			const y1 = ((y + 1) * ih) / h;
			const c = Math.min(j + 1, y1) - Math.max(j, y0);
			let acc = this.open.get(y);
			if (!acc) {
				acc = this.spare.pop()?.fill(0) ?? new Float64Array(this.w * 3);
				this.open.set(y, acc);
			}
			for (let i = 0; i < acc.length; i++) acc[i]! += c * across[i]!;
			// complete once its last source row came
			if (y1 <= j + 1 || j === ih - 1) this.emit(y, acc);
		}
	}

	private emit(y: number, acc: Float64Array): void {
		const out = this.out;
		const k = 1 / this.area;
		for (let x = 0, o = y * this.w * 4; x < this.w; x++, o += 4) {
			out[o] = Math.round(acc[x * 3]! * k);
			out[o + 1] = Math.round(acc[x * 3 + 1]! * k);
			out[o + 2] = Math.round(acc[x * 3 + 2]! * k);
			out[o + 3] = 255;
		}
		this.open.delete(y);
		this.spare.push(acc);
	}
}

/** A whole RGBA picture scaled to w x h (into `out` when given). */
export const boxScale = (
	src: { data: ArrayLike<number>; width: number; height: number },
	w: number,
	h: number,
	out: Uint8Array | Uint8ClampedArray = new Uint8ClampedArray(w * h * 4),
): Uint8Array | Uint8ClampedArray => {
	new BoxScaler(src.width, src.height, w, h, out).push(src.data, src.height);
	return out;
};

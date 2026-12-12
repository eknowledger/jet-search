/**
 * PP-OCR on one image: a DB text detector finds the lines, a CTC recogniser reads each line. Pure: the
 * sessions, the image and the resize come from the caller, so the same code runs in the OCR worker and in
 * tests. Images are RGBA bytes as the browser gives them (4 per pixel, row major, alpha unread) or RGB
 * (3); model inputs are BGR planes, as PaddleOCR's pipeline feeds them. Boxes are parallelograms in the
 * image's own pixels.
 */
import { isRtlLine, toLogical } from "./bidi";

export type Tensor = { data: Float32Array | ArrayLike<number>; dims: readonly number[] };
export type Session = {
	readonly inputNames: readonly string[];
	readonly outputNames: readonly string[];
	/** "uint8": a detector that takes the picture's 8-bit planes and normalises them itself. */
	readonly inputType?: "uint8" | "float32";
	run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>>;
};
/** The runtime's tensor constructor (onnxruntime-web's `ort.Tensor`): float32, or uint8 for 8-bit planes. */
export type MakeTensor = (data: Float32Array | Uint8Array, dims: number[]) => unknown;

/** DB post-processing settings: pixel threshold, box score threshold, how much a box grows, most boxes. */
export type DbParams = { thresh: number; boxThresh: number; unclip: number; minSize?: number; maxCand?: number };

/** Settings per detector, as PaddleOCR ships them. */
export const DB_V5: DbParams = { thresh: 0.3, boxThresh: 0.6, unclip: 1.5, maxCand: 1000 };
export const DB_V6: DbParams = { thresh: 0.2, boxThresh: 0.45, unclip: 1.4, maxCand: 3000 };
export const DB_GATE: DbParams = { thresh: 0.2, boxThresh: 0.4, unclip: 1.4, maxCand: 3000 };

/** The checker says "text" when at least this many boxes score at least GATE_SCORE. */
export const GATE_BOXES = 2;
export const GATE_SCORE = 0.5;

const DET_MEAN = [0.485, 0.456, 0.406] as const;
const DET_STD = [0.229, 0.224, 0.225] as const;
const REC_H = 48;
const REC_MAX_W = 3200;
/**
 * A recogniser batch holds lines while batch size x width² stays under this (8 lines up to 480 px wide):
 * its attention grows with that, and 8 lines of 3,200 px took 2 GB more GPU memory than one at a time on
 * one photo. Wider lines go fewer at a time, the widest alone; the time did not change.
 */
export const REC_BATCH_AREA = 8 * 480 * 480;

/**
 * A picture's bytes, row major, and how many a pixel: 4 for RGBA as the browser gives them (the alpha is
 * never read), 3 for RGB.
 */
export type Pixels = { data: Uint8Array | Uint8ClampedArray; channels: 3 | 4 };

type Typed = Float32Array | Uint8Array | Int32Array;

/**
 * Working arrays kept from one picture to the next: the detector's input, the box finder's labels and
 * stack, the recogniser's batches. Made afresh, they came to tens of MB of garbage a photo. Each grows to
 * the largest size asked and stays; what it gives is a view of the size asked, holding whatever its last
 * use left (callers write every value they read). For 4:3 photos they come to about 12 MB at a 1280 px
 * detector size and 24 MB at 1920 px (a page). The decoder keeps two more for its scaled copies, the size
 * asked and the one made with it (about 6 MB at 640 and 1280 px, 11 MB more at 1920 px), and, once a copy of
 * a page turned a quarter was made from its bitmap (before its full read), two more as large to turn its
 * copies in (flips and half turns are made in place); the OCR worker keeps them all until it stops.
 */
export class Scratch {
	private readonly arrays = new Map<string, Typed>();

	f32(name: string, n: number): Float32Array {
		return this.view(`f32:${name}`, n, (m) => new Float32Array(m));
	}

	u8(name: string, n: number): Uint8Array {
		return this.view(`u8:${name}`, n, (m) => new Uint8Array(m));
	}

	i32(name: string, n: number): Int32Array {
		return this.view(`i32:${name}`, n, (m) => new Int32Array(m));
	}

	private view<T extends Typed>(key: string, n: number, make: (n: number) => T): T {
		let a = this.arrays.get(key) as T | undefined;
		if (!a || a.length < n) {
			a = make(n);
			this.arrays.set(key, a);
		}
		return a.subarray(0, n) as T;
	}
}

export type DetShape = {
	/** The image scaled for the detector (multiples of 32). */
	sw: number;
	sh: number;
	/** The detector's input: the scaled image, padded to a fixed size when `fixed`. */
	dw: number;
	dh: number;
};

const LONG_STEPS = [320, 640, 960, 1280, 1600, 1920, 2560];

/**
 * The detector's input size. The image shrinks so its long side is at most `limit` (never grows). With
 * `fixed`, the input is padded to one of a few sizes, so a GPU runtime sees few shapes and reuses its
 * compiled kernels: long side up to a step, short side up to a quarter of it.
 */
export const detShape = (iw: number, ih: number, limit: number, fixed = false): DetShape => {
	const mx = Math.max(iw, ih);
	const s = limit && mx > limit ? limit / mx : 1;
	const sw = Math.max(32, Math.round((iw * s) / 32) * 32);
	const sh = Math.max(32, Math.round((ih * s) / 32) * 32);
	if (!fixed) return { sw, sh, dw: sw, dh: sh };
	const long = Math.max(sw, sh);
	const L = LONG_STEPS.find((v) => v >= long) ?? Math.ceil(long / 320) * 320;
	// every side a multiple of 32: the detector halves the size five times and doubles it back
	const q = Math.ceil(L / 4 / 32) * 32;
	const short = Math.min(L, Math.ceil(Math.min(sw, sh) / q) * q);
	return sw >= sh ? { sw, sh, dw: L, dh: short } : { sw, sh, dw: short, dh: L };
};

/** Throws unless the pixels are a whole sw x sh picture (a copy made at another size, or since overwritten). */
const ofSize = (pixels: Pixels, sw: number, sh: number): void => {
	if (pixels.data.length !== sw * sh * pixels.channels) throw new Error(`the picture's pixels are not ${sw} x ${sh}`);
};

/** A picture at sw x sh into a normalised BGR NCHW tensor of dw x dh; the padding is white. */
export const detTensorData = (pixels: Pixels, shape: DetShape, scratch: Scratch = new Scratch()): Float32Array => {
	const { data: px, channels: c } = pixels;
	const { sw, sh, dw, dh } = shape;
	ofSize(pixels, sw, sh);
	const plane = dw * dh;
	const out = scratch.f32("det", 3 * plane);
	const k = [1 / (255 * DET_STD[0]), 1 / (255 * DET_STD[1]), 1 / (255 * DET_STD[2])];
	const o = [DET_MEAN[0] / DET_STD[0], DET_MEAN[1] / DET_STD[1], DET_MEAN[2] / DET_STD[2]];
	const white = [255 * k[0]! - o[0]!, 255 * k[1]! - o[1]!, 255 * k[2]! - o[2]!];
	if (sw !== dw || sh !== dh) {
		out.fill(white[0]!, 0, plane);
		out.fill(white[1]!, plane, 2 * plane);
		out.fill(white[2]!, 2 * plane, 3 * plane);
	}
	for (let y = 0; y < sh; y++) {
		let p = y * sw * c;
		let i = y * dw;
		for (let x = 0; x < sw; x++, p += c, i++) {
			out[i] = px[p + 2]! * k[0]! - o[0]!;
			out[plane + i] = px[p + 1]! * k[1]! - o[1]!;
			out[2 * plane + i] = px[p]! * k[2]! - o[2]!;
		}
	}
	return out;
};

/**
 * A picture at sw x sh into BGR planes of dw x dh, 8 bits a value; the padding is white. For a detector
 * that normalises them itself: a quarter of the bytes of `detTensorData` to hand to the runtime and upload.
 */
export const detTensorBytes = (pixels: Pixels, shape: DetShape, scratch: Scratch = new Scratch()): Uint8Array => {
	const { data: px, channels: c } = pixels;
	const { sw, sh, dw, dh } = shape;
	ofSize(pixels, sw, sh);
	const plane = dw * dh;
	const out = scratch.u8("det", 3 * plane);
	if (sw !== dw || sh !== dh) out.fill(255);
	for (let y = 0; y < sh; y++) {
		let p = y * sw * c;
		let i = y * dw;
		for (let x = 0; x < sw; x++, p += c, i++) {
			out[i] = px[p + 2]!;
			out[plane + i] = px[p + 1]!;
			out[2 * plane + i] = px[p]!;
		}
	}
	return out;
};

type Pt = [number, number];

const convexHull = (pts: Pt[]): Pt[] => {
	pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const n = pts.length;
	if (n < 3) return pts.slice();
	const cross = (o: Pt, a: Pt, b: Pt): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
	const lo: Pt[] = [];
	for (const p of pts) {
		while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, p) <= 0) lo.pop();
		lo.push(p);
	}
	const up: Pt[] = [];
	for (let i = n - 1; i >= 0; i--) {
		const p = pts[i]!;
		while (up.length >= 2 && cross(up[up.length - 2]!, up[up.length - 1]!, p) <= 0) up.pop();
		up.push(p);
	}
	lo.pop();
	up.pop();
	return lo.concat(up);
};

/** A rotated rectangle: centre, unit vector u (mostly horizontal, ux > 0), half extents a (along u) and b. */
export type RotRect = { cx: number; cy: number; ux: number; uy: number; a: number; b: number };

const minAreaRect = (h: Pt[]): RotRect | null => {
	const n = h.length;
	if (n === 0) return null;
	if (n < 3) {
		const [x0, y0] = h[0]!;
		const [x1, y1] = h[n - 1]!;
		const L = Math.hypot(x1 - x0, y1 - y0);
		let ux = L ? (x1 - x0) / L : 1;
		let uy = L ? (y1 - y0) / L : 0;
		if (ux < 0) {
			ux = -ux;
			uy = -uy;
		}
		return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ux, uy, a: L / 2, b: 0 };
	}
	let best: { ex: number; ey: number; u0: number; u1: number; v0: number; v1: number } | null = null;
	let bestA = Infinity;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		let ex = h[j]![0] - h[i]![0];
		let ey = h[j]![1] - h[i]![1];
		const L = Math.hypot(ex, ey);
		if (!L) continue;
		ex /= L;
		ey /= L;
		let u0 = Infinity;
		let u1 = -Infinity;
		let v0 = Infinity;
		let v1 = -Infinity;
		for (let k = 0; k < n; k++) {
			const [dx, dy] = h[k]!;
			const pu = dx * ex + dy * ey;
			const pv = -dx * ey + dy * ex;
			if (pu < u0) u0 = pu;
			if (pu > u1) u1 = pu;
			if (pv < v0) v0 = pv;
			if (pv > v1) v1 = pv;
		}
		const area = (u1 - u0) * (v1 - v0);
		if (area < bestA) {
			bestA = area;
			best = { ex, ey, u0, u1, v0, v1 };
		}
	}
	if (!best) return null;
	const { ex, ey, u0, u1, v0, v1 } = best;
	const ae = (u1 - u0) / 2;
	const bp = (v1 - v0) / 2;
	let ux: number, uy: number, a: number, b: number;
	if (Math.abs(ex) >= Math.abs(ey)) {
		ux = ex;
		uy = ey;
		a = ae;
		b = bp;
	} else {
		ux = -ey;
		uy = ex;
		a = bp;
		b = ae;
	}
	const mu = (u0 + u1) / 2;
	const mv = (v0 + v1) / 2;
	const cx = mu * ex - mv * ey;
	const cy = mu * ey + mv * ex;
	if (ux < 0) {
		ux = -ux;
		uy = -uy;
	}
	return { cx, cy, ux, uy, a, b };
};

export type ScoredRect = RotRect & { score: number };

/** Text boxes from the detector's probability map (w x h), PaddleOCR's DB post-processing. */
export const dbBoxes = (
	prob: ArrayLike<number>,
	w: number,
	h: number,
	p: DbParams,
	scratch: Scratch = new Scratch(),
): ScoredRect[] => {
	const thresh = p.thresh;
	const minSize = p.minSize ?? 3;
	const maxCand = p.maxCand ?? 1000;
	const lab = scratch.u8("lab", w * h).fill(0);
	const stack = scratch.i32("stack", w * h);
	const rowMin = new Int32Array(h).fill(1 << 30);
	const rowMax = new Int32Array(h).fill(-1);
	const out: ScoredRect[] = [];
	let ncomp = 0;
	for (let i0 = 0; i0 < w * h; i0++) {
		if (lab[i0] || !(prob[i0]! > thresh)) continue;
		if (ncomp >= maxCand) break;
		ncomp++;
		let sp = 0;
		stack[sp++] = i0;
		lab[i0] = 1;
		let y0 = h;
		let y1 = -1;
		let cnt = 0;
		while (sp) {
			const q = stack[--sp]!;
			const y = (q / w) | 0;
			const x = q - y * w;
			cnt++;
			if (y < y0) y0 = y;
			if (y > y1) y1 = y;
			if (x < rowMin[y]!) rowMin[y] = x;
			if (x > rowMax[y]!) rowMax[y] = x;
			for (let dy = -1; dy <= 1; dy++) {
				const ny = y + dy;
				if (ny < 0 || ny >= h) continue;
				for (let dx = -1; dx <= 1; dx++) {
					if (!dx && !dy) continue;
					const nx = x + dx;
					if (nx < 0 || nx >= w) continue;
					const n = ny * w + nx;
					if (!lab[n] && prob[n]! > thresh) {
						lab[n] = 1;
						stack[sp++] = n;
					}
				}
			}
		}
		const pts: Pt[] = [];
		for (let y = y0; y <= y1; y++) {
			if (rowMax[y]! >= 0) {
				pts.push([rowMin[y]!, y]);
				if (rowMax[y] !== rowMin[y]) pts.push([rowMax[y]!, y]);
			}
			rowMin[y] = 1 << 30;
			rowMax[y] = -1;
		}
		if (cnt < 4) continue;
		const r = minAreaRect(convexHull(pts));
		if (!r) continue;
		if (Math.min(r.a, r.b) * 2 < minSize) continue;
		// box score: mean probability inside the rotated rectangle
		const vx = -r.uy;
		const vy = r.ux;
		const ex = Math.abs(r.a * r.ux) + Math.abs(r.b * vx);
		const ey = Math.abs(r.a * r.uy) + Math.abs(r.b * vy);
		const bx0 = Math.max(0, Math.floor(r.cx - ex));
		const bx1 = Math.min(w - 1, Math.ceil(r.cx + ex));
		const by0 = Math.max(0, Math.floor(r.cy - ey));
		const by1 = Math.min(h - 1, Math.ceil(r.cy + ey));
		let sum = 0;
		let n = 0;
		for (let y = by0; y <= by1; y++)
			for (let x = bx0; x <= bx1; x++) {
				const dx = x - r.cx;
				const dy = y - r.cy;
				if (Math.abs(dx * r.ux + dy * r.uy) <= r.a && Math.abs(dx * vx + dy * vy) <= r.b) {
					sum += prob[y * w + x]!;
					n++;
				}
			}
		const score = n ? sum / n : 0;
		if (score < p.boxThresh) continue;
		// unclip: a rectangle offset by d on every side
		const d = (4 * r.a * r.b * p.unclip) / (4 * (r.a + r.b));
		const a = r.a + d;
		const b = r.b + d;
		if (Math.min(a, b) * 2 < minSize + 2) continue;
		out.push({ cx: r.cx, cy: r.cy, ux: r.ux, uy: r.uy, a, b, score });
	}
	return out;
};

/** A line box in image pixels: four corners, width, height, detector score. */
export type Box = { tl: Pt; tr: Pt; br: Pt; bl: Pt; W: number; H: number; score: number };

/** Detector rectangles (in the scaled image) to image parallelograms; tiny ones dropped. */
export const boxesToImage = (rects: ScoredRect[], sw: number, sh: number, iw: number, ih: number): Box[] => {
	const sx = iw / sw;
	const sy = ih / sh;
	const res: Box[] = [];
	const clip = (p: Pt): Pt => [Math.min(iw - 1, Math.max(0, p[0])), Math.min(ih - 1, Math.max(0, p[1]))];
	for (const r of rects) {
		const vx = -r.uy;
		const vy = r.ux;
		const P = (su: number, sv: number): Pt =>
			clip([(r.cx + su * r.a * r.ux + sv * r.b * vx) * sx, (r.cy + su * r.a * r.uy + sv * r.b * vy) * sy]);
		const tl = P(-1, -1);
		const tr = P(1, -1);
		const br = P(1, 1);
		const bl = P(-1, 1);
		const W = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
		const H = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
		if (W <= 3 || H <= 3) continue;
		res.push({ tl, tr, br, bl, W, H, score: r.score });
	}
	return res;
};

const aabb = (b: Box): [number, number, number, number] => {
	const xs = [b.tl[0], b.tr[0], b.br[0], b.bl[0]];
	const ys = [b.tl[1], b.tr[1], b.br[1], b.bl[1]];
	return [
		Math.floor(Math.min(...xs)),
		Math.floor(Math.min(...ys)),
		Math.ceil(Math.max(...xs)),
		Math.ceil(Math.max(...ys)),
	];
};

export type CropMode = "flat" | "rot" | "rotcw" | "split";
export type CropPlan = { mode: CropMode; w: number; n?: number };

/**
 * How to cut a line for the recogniser. A tall box (vertical text, a rotated page, a short word) gets
 * candidates: turned left, turned right, cut into squares side by side, or flat; the most confident wins.
 */
export const planCrop = (b: Box): CropPlan[] => {
	const flat: CropPlan = { mode: "flat", w: Math.min(REC_MAX_W, Math.max(8, Math.ceil((REC_H * b.W) / b.H))) };
	if (b.H / b.W < 1.5) return [flat];
	const rw = Math.min(REC_MAX_W, Math.max(8, Math.ceil((REC_H * b.H) / b.W)));
	const n = Math.max(1, Math.round(b.H / b.W));
	const sw = Math.floor(Math.min(REC_MAX_W, Math.max(8, n * REC_H)) / n);
	return [flat, { mode: "rot", w: rw }, { mode: "rotcw", w: rw }, { mode: "split", n, w: sw * n }];
};

const region = (
	pixels: Pixels,
	iw: number,
	ih: number,
	dst: Float32Array,
	dstW: number,
	xoff: number,
	rw: number,
	rh: number,
	ox: number,
	oy: number,
	dxx: number,
	dxy: number,
	dyx: number,
	dyy: number,
	planeSz: number,
): void => {
	const K = 1 / 127.5;
	const { data: src, channels: c } = pixels;
	for (let y = 0; y < rh; y++) {
		for (let x = 0; x < rw; x++) {
			const px = ox + (x + 0.5) * dxx + (y + 0.5) * dyx - 0.5;
			const py = oy + (x + 0.5) * dxy + (y + 0.5) * dyy - 0.5;
			let x0 = Math.floor(px);
			let y0 = Math.floor(py);
			const fx = px - x0;
			const fy = py - y0;
			let x1 = x0 + 1;
			let y1 = y0 + 1;
			x0 = x0 < 0 ? 0 : x0 > iw - 1 ? iw - 1 : x0;
			x1 = x1 < 0 ? 0 : x1 > iw - 1 ? iw - 1 : x1;
			y0 = y0 < 0 ? 0 : y0 > ih - 1 ? ih - 1 : y0;
			y1 = y1 < 0 ? 0 : y1 > ih - 1 ? ih - 1 : y1;
			const i00 = (y0 * iw + x0) * c;
			const i01 = (y0 * iw + x1) * c;
			const i10 = (y1 * iw + x0) * c;
			const i11 = (y1 * iw + x1) * c;
			const w00 = (1 - fx) * (1 - fy);
			const w01 = fx * (1 - fy);
			const w10 = (1 - fx) * fy;
			const w11 = fx * fy;
			const o = y * dstW + xoff + x;
			dst[o] = (src[i00 + 2]! * w00 + src[i01 + 2]! * w01 + src[i10 + 2]! * w10 + src[i11 + 2]! * w11) * K - 1;
			dst[planeSz + o] =
				(src[i00 + 1]! * w00 + src[i01 + 1]! * w01 + src[i10 + 1]! * w10 + src[i11 + 1]! * w11) * K - 1;
			dst[2 * planeSz + o] = (src[i00]! * w00 + src[i01]! * w01 + src[i10]! * w10 + src[i11]! * w11) * K - 1;
		}
	}
};

/**
 * Writes crop k of a batch into the batch tensor (B, 3, 48, maxW): its plan's width from the left; the
 * columns right of it are left as they are (zeros: the batch is cleared first).
 */
export const fillCrop = (
	src: Pixels,
	iw: number,
	ih: number,
	b: Box,
	plan: CropPlan,
	dst: Float32Array,
	k: number,
	maxW: number,
): void => {
	const planeSz = REC_H * maxW;
	const base = k * 3 * planeSz;
	const view = dst.subarray(base, base + 3 * planeSz);
	const [tlx, tly] = b.tl;
	const [trx, tryy] = b.tr;
	const [blx, bly] = b.bl;
	const w = plan.w;
	if (plan.mode === "flat")
		region(
			src,
			iw,
			ih,
			view,
			maxW,
			0,
			w,
			REC_H,
			tlx,
			tly,
			(trx - tlx) / w,
			(tryy - tly) / w,
			(blx - tlx) / REC_H,
			(bly - tly) / REC_H,
			planeSz,
		);
	else if (plan.mode === "rot")
		region(
			src,
			iw,
			ih,
			view,
			maxW,
			0,
			w,
			REC_H,
			trx,
			tryy,
			(blx - tlx) / w,
			(bly - tly) / w,
			(tlx - trx) / REC_H,
			(tly - tryy) / REC_H,
			planeSz,
		);
	else if (plan.mode === "rotcw")
		region(
			src,
			iw,
			ih,
			view,
			maxW,
			0,
			w,
			REC_H,
			blx,
			bly,
			(tlx - blx) / w,
			(tly - bly) / w,
			(trx - tlx) / REC_H,
			(tryy - tly) / REC_H,
			planeSz,
		);
	else {
		const n = plan.n ?? 1;
		const sw = Math.floor(w / n);
		for (let s = 0; s < n; s++) {
			const ox = tlx + ((blx - tlx) * s) / n;
			const oy = tly + ((bly - tly) * s) / n;
			region(
				src,
				iw,
				ih,
				view,
				maxW,
				s * sw,
				sw,
				REC_H,
				ox,
				oy,
				(trx - tlx) / sw,
				(tryy - tly) / sw,
				(blx - tlx) / (n * REC_H),
				(bly - tly) / (n * REC_H),
				planeSz,
			);
		}
	}
};

/** Greedy CTC decoding of (B, T, C) outputs; `softmax` when the outputs are logits. Index 0 is the blank. */
/**
 * `ctcDecode` for a recogniser that gives each step's best character (`best`, B x T) and its probability
 * (`p`): the argmax ran in the model, so only B x T values leave the GPU, not B x T x the whole dictionary.
 */
export const ctcBest = (
	best: ArrayLike<number>,
	p: ArrayLike<number>,
	B: number,
	T: number,
	dict: readonly string[],
): Array<{ text: string; conf: number }> => {
	const res: Array<{ text: string; conf: number }> = [];
	for (let k = 0; k < B; k++) {
		let last = 0;
		let s = "";
		let conf = 0;
		let nc = 0;
		for (let t = 0; t < T; t++) {
			const c = best[k * T + t]!;
			if (c !== 0 && c !== last) {
				s += dict[c] ?? "";
				conf += p[k * T + t]!;
				nc++;
			}
			last = c;
		}
		res.push({ text: s, conf: nc ? conf / nc : 0 });
	}
	return res;
};

export const ctcDecode = (
	data: ArrayLike<number>,
	B: number,
	T: number,
	C: number,
	dict: readonly string[],
	softmax = false,
): Array<{ text: string; conf: number }> => {
	const res: Array<{ text: string; conf: number }> = [];
	for (let k = 0; k < B; k++) {
		let last = 0;
		let s = "";
		let conf = 0;
		let nc = 0;
		for (let t = 0; t < T; t++) {
			const off = (k * T + t) * C;
			let best = 0;
			let bv = -Infinity;
			for (let c = 0; c < C; c++) {
				const v = data[off + c]!;
				if (v > bv) {
					bv = v;
					best = c;
				}
			}
			if (best !== 0 && best !== last) {
				let pr = bv;
				if (softmax) {
					let z = 0;
					for (let c = 0; c < C; c++) z += Math.exp(data[off + c]! - bv);
					pr = 1 / z;
				}
				s += dict[best] ?? "";
				conf += pr;
				nc++;
			}
			last = best;
		}
		res.push({ text: s, conf: nc ? conf / nc : 0 });
	}
	return res;
};

/** A recogniser's characters: blank first, the file's lines, then a space. */
export const parseDict = (txt: string): string[] => {
	const lines = txt.split("\n");
	if (lines[lines.length - 1] === "") lines.pop();
	return ["<blank>", ...lines.map((l) => l.replace(/\r$/, "")), " "];
};

export type Line = { text: string; conf: number; mode: CropMode; box: [number, number, number, number] };

/**
 * Reading order. Horizontal pages: rows top to bottom, left to right in a row. Pages of mostly tall boxes
 * (vertical writing): columns right to left, top to bottom (left to right when the page was turned).
 */
export const orderLines = (lines: Line[]): Line[] => {
	if (lines.length < 2) return lines.slice();
	const hgt = (l: Line): number => l.box[3] - l.box[1];
	const wid = (l: Line): number => l.box[2] - l.box[0];
	const cx = (l: Line): number => (l.box[0] + l.box[2]) / 2;
	const cy = (l: Line): number => (l.box[1] + l.box[3]) / 2;
	const tall = lines.filter((l) => hgt(l) / Math.max(1, wid(l)) >= 1.5).length;
	const vertical = lines.length >= 3 && tall > lines.length / 2;
	type G = { items: Line[]; c: number; s: number };
	const groups: G[] = [];
	if (!vertical) {
		for (const l of lines.slice().sort((a, b) => cy(a) - cy(b))) {
			const g = groups[groups.length - 1];
			if (g && Math.abs(cy(l) - g.c) < 0.5 * Math.min(hgt(l), g.s)) {
				g.items.push(l);
				g.c = g.items.reduce((a, x) => a + cy(x), 0) / g.items.length;
				g.s = Math.min(g.s, hgt(l));
			} else groups.push({ items: [l], c: cy(l), s: hgt(l) });
		}
		// A row of right-to-left pieces reads from the right.
		return groups.flatMap((g) => {
			const rtl = g.items.filter((l) => isRtlLine(l.text)).length * 2 > g.items.length;
			return g.items.sort((a, b) => (rtl ? b.box[2] - a.box[2] : a.box[0] - b.box[0]));
		});
	}
	const ltr =
		lines.filter((l) => l.mode === "rotcw").length >
		lines.filter((l) => l.mode === "rot" || l.mode === "split").length;
	for (const l of lines.slice().sort((a, b) => (ltr ? cx(a) - cx(b) : cx(b) - cx(a)))) {
		const g = groups[groups.length - 1];
		if (g && Math.abs(cx(l) - g.c) < 0.5 * Math.min(wid(l), g.s)) {
			g.items.push(l);
			g.c = g.items.reduce((a, x) => a + cx(x), 0) / g.items.length;
			g.s = Math.min(g.s, wid(l));
		} else groups.push({ items: [l], c: cx(l), s: wid(l) });
	}
	return groups.flatMap((g) => g.items.sort((a, b) => a.box[1] - b.box[1]));
};

/** Whether the checker's boxes say the picture holds text. */
export const gateSaysText = (rects: readonly ScoredRect[]): boolean =>
	rects.filter((r) => r.score >= GATE_SCORE).length >= GATE_BOXES;

export class OcrTimeout extends Error {
	constructor() {
		super("timeout");
		this.name = "OcrTimeout";
	}
}

export type Recogniser = {
	session: Session;
	dict: readonly string[];
	/** Filled on first use: outputs are probabilities or logits. */ logits?: boolean;
};

export type PpInput = {
	px: Pixels;
	iw: number;
	ih: number;
	/**
	 * The image at sw x sh: the caller resizes (in the worker, the decoder with Jet's own filter, resample.ts).
	 * The detector only reads it.
	 */
	scaled: (sw: number, sh: number) => Promise<Pixels>;
};

export type PpOptions = {
	tensor: MakeTensor;
	det: Session;
	db: DbParams;
	rec: Recogniser[];
	limit: number;
	fixed?: boolean;
	batch?: number;
	/** The `performance.now()` time after which the run stops with OcrTimeout, asked at each check (the worker's rests move it on). */
	deadline?: () => number;
	/** Working arrays to use again (the worker keeps one for its life); fresh ones when not given. */
	scratch?: Scratch;
};

export type PpResult = { text: string; lines: Line[]; conf: number; boxes: number; ms: { det: number; rec: number } };

/** Runs the detector alone: its boxes in the scaled image. The checker uses this. */
export const detect = async (
	input: PpInput,
	o: Omit<PpOptions, "rec">,
): Promise<{ rects: ScoredRect[]; shape: DetShape }> => {
	const scratch = o.scratch ?? new Scratch();
	const shape = detShape(input.iw, input.ih, o.limit, o.fixed);
	const small = shape.sw === input.iw && shape.sh === input.ih ? input.px : await input.scaled(shape.sw, shape.sh);
	const data =
		o.det.inputType === "uint8" ? detTensorBytes(small, shape, scratch) : detTensorData(small, shape, scratch);
	const out = await o.det.run({ [o.det.inputNames[0]!]: o.tensor(data, [1, 3, shape.dh, shape.dw]) });
	const prob = out[o.det.outputNames[0]!]!.data;
	return { rects: dbBoxes(prob, shape.dw, shape.dh, o.db, scratch), shape };
};

/** Detects the lines, reads each with every recogniser, keeps the most confident reading of each line. */
export const ppocr = async (input: PpInput, o: PpOptions): Promise<PpResult> => {
	const deadline = o.deadline ?? (() => Infinity);
	const check = (): void => {
		if (performance.now() > deadline()) throw new OcrTimeout();
	};
	const t0 = performance.now();
	const scratch = o.scratch ?? new Scratch();
	const { rects, shape } = await detect(input, { ...o, scratch });
	const boxes = boxesToImage(rects, shape.sw, shape.sh, input.iw, input.ih);
	const t1 = performance.now();
	check();
	const batch = o.batch ?? 8;
	type Item = { i: number; b: Box; plan: CropPlan; res?: { text: string; conf: number } };
	const runItems = async (rec: Recogniser, items: Item[]): Promise<void> => {
		const order = items.slice().sort((a, b) => a.plan.w - b.plan.w);
		for (let s = 0; s < order.length;) {
			// in order of width: as many as fit the budget at the widest of them (one at least)
			let n = 1;
			while (n < batch && s + n < order.length && (n + 1) * order[s + n]!.plan.w ** 2 <= REC_BATCH_AREA) n++;
			const grp = order.slice(s, s + n);
			s += n;
			const mw = Math.max(...grp.map((g) => g.plan.w));
			const T = scratch.f32("rec", grp.length * 3 * REC_H * mw).fill(0);
			grp.forEach((g, k) => fillCrop(input.px, input.iw, input.ih, g.b, g.plan, T, k, mw));
			const res = await rec.session.run({
				[rec.session.inputNames[0]!]: o.tensor(T, [grp.length, 3, REC_H, mw]),
			});
			const ot = res[rec.session.outputNames[0]!]!;
			if (rec.session.outputNames.length >= 2) {
				// each step's best character and its probability, from the model
				const [B, Tn] = ot.dims as [number, number];
				const dec = ctcBest(ot.data, res[rec.session.outputNames[1]!]!.data, B, Tn, rec.dict);
				grp.forEach((g, k) => (g.res = dec[k]));
				check();
				continue;
			}
			const [B, Tn, C] = ot.dims as [number, number, number];
			if (rec.logits === undefined) {
				let s0 = 0;
				for (let c = 0; c < C; c++) s0 += ot.data[c]!;
				rec.logits = Math.abs(s0 - 1) >= 0.01;
			}
			const dec = ctcDecode(ot.data, B, Tn, C, rec.dict, rec.logits);
			grp.forEach((g, k) => (g.res = dec[k]));
			check();
		}
	};
	const isTall = (b: Box): boolean => b.H / b.W >= 1.5;
	let plans = boxes.map((b) => planCrop(b));
	const nTall = boxes.filter(isTall).length;
	const first = o.rec[0];
	if (first && boxes.length >= 3 && nTall > boxes.length / 2) {
		// mostly tall boxes (a turned page, vertical writing): decide the turn once, on the 6 longest columns
		const samp = boxes
			.map((b, i) => ({ b, i }))
			.filter((x) => isTall(x.b))
			.sort((a, b) => b.b.H - a.b.H)
			.slice(0, 6);
		const cand: Item[] = [];
		for (const x of samp)
			for (const plan of plans[x.i]!.filter((p) => p.mode !== "flat")) cand.push({ i: x.i, b: x.b, plan });
		await runItems(first, cand);
		const score = new Map<CropMode, number>();
		for (const c of cand) score.set(c.plan.mode, (score.get(c.plan.mode) ?? 0) + (c.res?.conf ?? 0));
		const mode = [...score.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
		if (mode) plans = plans.map((pl, i) => (isTall(boxes[i]!) ? pl.filter((p) => p.mode === mode) : pl));
	}
	const best: Array<Item | undefined> = Array.from({ length: boxes.length });
	for (const rec of o.rec) {
		const items: Item[] = [];
		boxes.forEach((b, i) => plans[i]!.forEach((plan) => items.push({ i, b, plan })));
		await runItems(rec, items);
		for (const g of items) {
			const cur = best[g.i];
			if (!cur || (g.res?.conf ?? 0) > (cur.res?.conf ?? 0)) best[g.i] = g;
		}
	}
	const lines: Line[] = [];
	for (const g of best)
		// Right-to-left lines come out as they look on screen; the index needs them in reading order.
		if (g?.res) lines.push({ text: toLogical(g.res.text), conf: g.res.conf, mode: g.plan.mode, box: aabb(g.b) });
	const ordered = orderLines(lines);
	const kept = ordered.filter((l) => l.text.trim().length);
	const chars = kept.reduce((s, l) => s + l.text.length, 0);
	const conf = chars ? kept.reduce((s, l) => s + l.conf * l.text.length, 0) / chars : 0;
	const t2 = performance.now();
	return {
		text: kept.map((l) => l.text).join("\n"),
		lines: ordered,
		conf,
		boxes: boxes.length,
		ms: { det: t1 - t0, rec: t2 - t1 },
	};
};

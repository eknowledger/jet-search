import { describe, expect, it } from "vitest";
import { Resampler, resample } from "../../../src/files/ocr/resample";

/** Deterministic noise bytes. */
const noise = (n: number, seed: number): Uint8ClampedArray => {
	const out = new Uint8ClampedArray(n);
	let s = seed >>> 0;
	for (let i = 0; i < n; i++) {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		out[i] = s >>> 24;
	}
	return out;
};
const picture = (w: number, h: number, seed: number) => ({ data: noise(w * h * 4, seed), width: w, height: h });
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Mitchell-Netravali, B = C = 1/3, from its definition. */
const cubic = (x: number): number => {
	const [B, C] = [1 / 3, 1 / 3];
	const t = Math.abs(x);
	if (t < 1) return ((12 - 9 * B - 6 * C) * t ** 3 + (-18 + 12 * B + 6 * C) * t ** 2 + (6 - 2 * B)) / 6;
	if (t < 2)
		return ((-B - 6 * C) * t ** 3 + (6 * B + 30 * C) * t ** 2 + (-12 * B - 48 * C) * t + (8 * B + 24 * C)) / 6;
	return 0;
};

/**
 * The scale by brute force: the mean of each whole fx x fy block (fx the largest whole factor not past the
 * target), unrounded; then each output pixel the sum over every block pixel, weighed by the cubic at its
 * distance from the centre (in block pixels), the weights normalised.
 */
const reference = (src: ReturnType<typeof picture>, w: number, h: number): number[] => {
	const { data, width: iw, height: ih } = src;
	const fx = Math.max(1, Math.floor(iw / w));
	const fy = Math.max(1, Math.floor(ih / h));
	const mw = Math.floor(iw / fx);
	const mh = Math.floor(ih / fy);
	const mid: number[] = [];
	for (let y = 0; y < mh; y++)
		for (let x = 0; x < mw; x++)
			for (let k = 0; k < 3; k++) {
				let s = 0;
				for (let j = 0; j < fy; j++)
					for (let i = 0; i < fx; i++) s += data[((y * fy + j) * iw + x * fx + i) * 4 + k]!;
				mid.push(s / (fx * fy));
			}
	if (mw === w && mh === h) return mid.flatMap((v, i) => (i % 3 === 2 ? [Math.round(v), 255] : [Math.round(v)]));
	const weigh = (o: number, n: number, m: number, i: number): number => {
		const s = n / m;
		return cubic(i + 0.5 - (o + 0.5) * s);
	};
	const out: number[] = [];
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const sum = [0, 0, 0];
			let total = 0;
			for (let j = 0; j < mh; j++)
				for (let i = 0; i < mw; i++) {
					const c = weigh(x, mw, w, i) * weigh(y, mh, h, j);
					if (!c) continue;
					total += c;
					for (let k = 0; k < 3; k++) sum[k]! += c * mid[(j * mw + i) * 3 + k]!;
				}
			out.push(...sum.map((s) => Math.min(255, Math.max(0, s / total))), 255);
		}
	return out;
};

describe("the OCR scaler", () => {
	it("gives each pixel the exact mean of its block at whole ratios, opaque", () => {
		const src = picture(12, 9, 1);
		const out = resample(src, 4, 3);
		for (let y = 0; y < 3; y++)
			for (let x = 0; x < 4; x++)
				for (let k = 0; k < 3; k++) {
					let s = 0;
					for (let j = 0; j < 3; j++)
						for (let i = 0; i < 3; i++) s += src.data[((y * 3 + j) * 12 + x * 3 + i) * 4 + k]!;
					expect(out[(y * 4 + x) * 4 + k]).toBe(Math.round(s / 9));
				}
		expect([...out].filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
	});

	it("averages blocks down to within 2x, then weighs the rest by the Mitchell cubic, growing too", () => {
		for (const [iw, ih, w, h] of [
			[17, 13, 5, 4],
			[10, 10, 7, 3],
			[31, 7, 30, 6],
			[40, 30, 13, 9],
			[5, 4, 7, 9],
			[2, 3, 32, 32],
		] as const) {
			const src = picture(iw, ih, iw * ih);
			const ref = reference(src, w, h);
			const out = resample(src, w, h);
			for (let i = 0; i < ref.length; i++) expect(Math.abs(out[i]! - ref[i]!)).toBeLessThanOrEqual(0.5 + 1e-6);
		}
	});

	it("keeps a flat colour exactly", () => {
		const data = new Uint8ClampedArray(23 * 19 * 4);
		for (let i = 0; i < data.length; i += 4) data.set([200, 17, 99, 255], i);
		const out = resample({ data, width: 23, height: 19 }, 7, 6);
		for (let i = 0; i < out.length; i += 4) expect([...out.subarray(i, i + 4)]).toEqual([200, 17, 99, 255]);
	});

	it("gives the same pixels from rows fed in bands as from the whole picture", () => {
		const src = picture(40, 33, 7);
		const whole = resample(src, 13, 10);
		const out = new Uint8ClampedArray(13 * 10 * 4);
		const s = new Resampler(40, 33, [{ w: 13, h: 10, out }]);
		for (let y = 0; y < 33; y += 5) {
			const rows = Math.min(5, 33 - y);
			s.push(src.data.subarray(y * 40 * 4, (y + rows) * 40 * 4), rows);
		}
		expect(s.done).toBe(true);
		expect(out).toEqual(whole);
	});

	/** Each size made in one pass with the others, against each made alone (rows fed 7 at a time). */
	const together = (src: ReturnType<typeof picture>, sizes: ReadonlyArray<readonly [number, number]>): void => {
		const { width: iw, height: ih } = src;
		const targets = sizes.map(([w, h]) => ({ w, h, out: new Uint8ClampedArray(w * h * 4) }));
		const s = new Resampler(iw, ih, targets);
		for (let y = 0; y < ih; y += 7) {
			const rows = Math.min(7, ih - y);
			s.push(src.data.subarray(y * iw * 4, (y + rows) * iw * 4), rows);
		}
		for (const t of targets) expect(t.out).toEqual(resample(src, t.w, t.h));
	};

	it("makes several sizes in one pass, their shared block sums giving each the pixels it has alone", () => {
		// factors 6 and 3: the coarser blocks made from the finer ones' sums
		together(picture(120, 90, 11), [
			[20, 15],
			[40, 30],
		]);
		// factors 18, 9 and 3, all three from the blocks of 3
		together(picture(360, 180, 12), [
			[20, 10],
			[40, 20],
			[120, 60],
		]);
		// factors 18 and 90 across: a block of 90 made of five blocks of 18
		together(picture(1800, 20, 13), [
			[100, 2],
			[20, 2],
		]);
		// factors 3 and 2: nothing shared
		together(picture(60, 45, 14), [
			[20, 15],
			[30, 22],
		]);
	});

	it("gives each shared size exactly its own pixels, whatever the sizes and factors", () => {
		let seed = 987654;
		const rnd = (n: number): number => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return (seed >>> 8) % n;
		};
		let shared = 0;
		while (shared < 300) {
			const iw = 2 + rnd(120);
			const ih = 2 + rnd(120);
			const sizes = Array.from({ length: 2 + rnd(2) }, (): [number, number] => {
				const g = 1 + rnd(4);
				return [
					Math.max(1, Math.floor(iw / (g * (1 + rnd(3)) + rnd(100) / 100))),
					Math.max(1, Math.floor(ih / (g * (1 + rnd(3)) + rnd(100) / 100))),
				];
			});
			const unique = [...new Map(sizes.map((s) => [s.join("x"), s])).values()];
			const g = (pick: (s: [number, number]) => number, n: number): number =>
				unique.map((s) => Math.max(1, Math.floor(n / pick(s)))).reduce((a, b) => (b ? gcd(b, a % b) : a));
			if (g((s) => s[0], iw) * g((s) => s[1], ih) === 1) continue;
			shared++;
			together(picture(iw, ih, shared), unique);
		}
	});

	it("refuses to make no size", () => {
		expect(() => new Resampler(4, 4, [])).toThrow(/no size/);
	});

	it("keeps an opaque output where the picture's own size is asked", () => {
		const src = picture(5, 4, 9);
		const out = resample(src, 5, 4);
		expect([...out].filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
		expect([...out].filter((_, i) => i % 4 !== 3)).toEqual([...src.data].filter((_, i) => i % 4 !== 3));
	});

	it("leaves out the same pixels when the shared second stage has a remainder of its own", () => {
		// 39 wide: 13 blocks of 3, then 6 blocks of 2 of those (one left over), for factors 3 and 6
		const src = picture(39, 20, 31);
		together(src, [
			[12, 9],
			[6, 4],
		]);
		for (const edges of [
			{ left: true, top: true },
			{ left: true, top: false },
		]) {
			const targets = [
				{ w: 12, h: 9, out: new Uint8ClampedArray(12 * 9 * 4) },
				{ w: 6, h: 4, out: new Uint8ClampedArray(6 * 4 * 4) },
			];
			new Resampler(39, 20, targets, edges).push(src.data, 20);
			for (const t of targets) {
				const alone = new Uint8ClampedArray(t.w * t.h * 4);
				new Resampler(39, 20, [{ ...t, out: alone }], edges).push(src.data, 20);
				expect(t.out).toEqual(alone);
			}
		}
	});

	it("leaves out the pixels no block fills at the left and top when asked, alone or shared", () => {
		// 38 x 31 in blocks of 3 and of 6: 2 columns and 1 row left out either way
		const src = picture(38, 31, 21);
		const crop = new Uint8ClampedArray(36 * 30 * 4);
		for (let y = 0; y < 30; y++)
			crop.set(src.data.subarray(((y + 1) * 38 + 2) * 4, ((y + 1) * 38 + 38) * 4), y * 36 * 4);
		const cropped = { data: crop, width: 36, height: 30 };
		const sizes = [
			[11, 9],
			[6, 5],
		] as const;
		const targets = sizes.map(([w, h]) => ({ w, h, out: new Uint8ClampedArray(w * h * 4) }));
		new Resampler(38, 31, targets, { left: true, top: true }).push(src.data, 31);
		for (const t of targets) expect(t.out).toEqual(resample(cropped, t.w, t.h));
	});

	it("reads rows that do not start at a 4-byte boundary alike", () => {
		const src = picture(9, 7, 3);
		const shifted = new Uint8ClampedArray(src.data.length + 1);
		shifted.set(src.data, 1);
		const out = new Uint8ClampedArray(4 * 3 * 4);
		new Resampler(9, 7, [{ w: 4, h: 3, out }]).push(shifted.subarray(1), 7);
		expect(out).toEqual(resample(src, 4, 3));
	});

	it("refuses more rows than the picture has, and too small an output", () => {
		const s = new Resampler(4, 2, [{ w: 2, h: 1, out: new Uint8ClampedArray(8) }]);
		expect(() => s.push(new Uint8ClampedArray(4 * 3 * 4), 3)).toThrow(/rows/);
		expect(() => new Resampler(4, 2, [{ w: 2, h: 1, out: new Uint8ClampedArray(4) }])).toThrow(/output/);
	});
});

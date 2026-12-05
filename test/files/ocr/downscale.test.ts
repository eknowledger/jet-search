import { describe, expect, it } from "vitest";
import { Resampler, resample } from "../../../src/files/ocr/downscale";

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

/** Each output pixel's channels as the area average of what it covers, by brute force over every source pixel. */
const reference = (src: ReturnType<typeof picture>, w: number, h: number): number[] => {
	const { data, width: iw, height: ih } = src;
	const out: number[] = [];
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const [x0, x1, y0, y1] = [(x * iw) / w, ((x + 1) * iw) / w, (y * ih) / h, ((y + 1) * ih) / h];
			const sum = [0, 0, 0];
			let area = 0;
			for (let j = 0; j < ih; j++)
				for (let i = 0; i < iw; i++) {
					const c =
						Math.max(0, Math.min(i + 1, x1) - Math.max(i, x0)) *
						Math.max(0, Math.min(j + 1, y1) - Math.max(j, y0));
					if (!c) continue;
					area += c;
					for (let k = 0; k < 3; k++) sum[k]! += c * data[(j * iw + i) * 4 + k]!;
				}
			out.push(...sum.map((s) => s / area), 255);
		}
	return out;
};

describe("the box downscale", () => {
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

	it("weighs each source pixel by how much of it a pixel covers at any other ratio, growing too", () => {
		for (const [iw, ih, w, h] of [
			[17, 13, 5, 4],
			[10, 10, 7, 3],
			[31, 7, 30, 6],
			[5, 4, 7, 9],
		] as const) {
			const src = picture(iw, ih, iw * ih);
			const ref = reference(src, w, h);
			const out = resample(src, w, h);
			for (let i = 0; i < ref.length; i++) expect(Math.abs(out[i]! - ref[i]!)).toBeLessThanOrEqual(1);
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
		const s = new Resampler(40, 33, 13, 10, out);
		for (let y = 0; y < 33; y += 5) {
			const rows = Math.min(5, 33 - y);
			s.push(src.data.subarray(y * 40 * 4, (y + rows) * 40 * 4), rows);
		}
		expect(s.done).toBe(true);
		expect(out).toEqual(whole);
	});

	it("reads rows that do not start at a 4-byte boundary alike", () => {
		const src = picture(9, 7, 3);
		const shifted = new Uint8ClampedArray(src.data.length + 1);
		shifted.set(src.data, 1);
		const out = new Uint8ClampedArray(4 * 3 * 4);
		new Resampler(9, 7, 4, 3, out).push(shifted.subarray(1), 7);
		expect(out).toEqual(resample(src, 4, 3));
	});

	it("refuses more rows than the picture has, and too small an output", () => {
		const s = new Resampler(4, 2, 2, 1, new Uint8ClampedArray(8));
		expect(() => s.push(new Uint8ClampedArray(4 * 3 * 4), 3)).toThrow(/rows/);
		expect(() => new Resampler(4, 2, 2, 1, new Uint8ClampedArray(4))).toThrow(/output/);
	});
});

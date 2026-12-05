import { describe, expect, it } from "vitest";
import {
	boxesToImage,
	ctcBest,
	ctcDecode,
	DB_V6,
	dbBoxes,
	detShape,
	detTensorBytes,
	detTensorData,
	detect,
	gateSaysText,
	type Line,
	orderLines,
	parseDict,
	ppocr,
	type Pixels,
	type PpResult,
	REC_BATCH_AREA,
	Scratch,
	type Session,
} from "../../../src/files/ocr/ppocr";

/** RGB bytes as PP-OCR's pixels. */
const rgb3 = (data: Uint8Array): Pixels => ({ data, channels: 3 });

/** A probability map with filled rectangles (x0, y0, x1, y1, value). */
const map = (w: number, h: number, rects: Array<[number, number, number, number, number]>): Float32Array => {
	const m = new Float32Array(w * h);
	for (const [x0, y0, x1, y1, v] of rects)
		for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = v;
	return m;
};

describe("PP-OCR detector input", () => {
	it("shrinks to the limit in multiples of 32, never grows", () => {
		expect(detShape(2000, 1000, 1280)).toEqual({ sw: 1280, sh: 640, dw: 1280, dh: 640 });
		expect(detShape(300, 200, 1280)).toEqual({ sw: 288, sh: 192, dw: 288, dh: 192 });
	});

	it("pads to a few fixed sizes when asked", () => {
		expect(detShape(2000, 1000, 1280, true)).toEqual({ sw: 1280, sh: 640, dw: 1280, dh: 640 });
		expect(detShape(2000, 1300, 1280, true)).toEqual({ sw: 1280, sh: 832, dw: 1280, dh: 960 });
		expect(detShape(1300, 2000, 1280, true)).toEqual({ sw: 832, sh: 1280, dw: 960, dh: 1280 });
		const shapes = new Set<string>();
		for (let w = 100; w < 4000; w += 37)
			for (const h of [120, 700, 1500, 3000]) {
				const s = detShape(w, h, 1280, true);
				shapes.add(`${s.dw}x${s.dh}`);
			}
		expect(shapes.size).toBeLessThanOrEqual(24);
	});

	it("keeps every fixed size a multiple of 32 and at least the scaled image", () => {
		for (const limit of [640, 960, 1280, 1920])
			for (let w = 40; w < 5000; w += 53)
				for (const h of [40, 333, 720, 1111, 2400, 4100]) {
					const s = detShape(w, h, limit, true);
					expect(s.dw % 32 || s.dh % 32).toBe(0);
					expect(s.dw).toBeGreaterThanOrEqual(s.sw);
					expect(s.dh).toBeGreaterThanOrEqual(s.sh);
				}
		expect(detShape(576, 864, 1280, true)).toEqual({ sw: 576, sh: 864, dw: 768, dh: 960 });
	});

	it("normalises to BGR planes and pads with white", () => {
		const rgb = new Uint8Array([255, 0, 0, 0, 0, 255]);
		const t = detTensorData(rgb3(rgb), { sw: 1, sh: 2, dw: 2, dh: 2 });
		// pixel (0,0) is red: R plane (index 2) high, B plane (index 0) low
		expect(t[2 * 4]).toBeGreaterThan(2);
		expect(t[0]).toBeLessThan(-1.5);
		// pixel (1,0) is padding: white in all three planes
		expect(t[1]).toBeGreaterThan(2);
		expect(t[4 + 1]).toBeGreaterThan(2);
	});

	it("gives a detector that takes 8-bit pixels the same BGR planes, before their normalisation", () => {
		const rgb = new Uint8Array([255, 0, 0, 10, 20, 30]);
		const shape = { sw: 1, sh: 2, dw: 2, dh: 2 };
		const b = detTensorBytes(rgb3(rgb), shape);
		expect(b).toBeInstanceOf(Uint8Array);
		// B, G, R planes; the padding is white
		expect([...b]).toEqual([0, 255, 30, 255, 0, 255, 20, 255, 255, 255, 10, 255]);
		// what the model computes from them is the float input as it is today
		const f = detTensorData(rgb3(rgb), shape);
		const k = [1 / (255 * 0.229), 1 / (255 * 0.224), 1 / (255 * 0.225)];
		const o = [0.485 / 0.229, 0.456 / 0.224, 0.406 / 0.225];
		for (let i = 0; i < 12; i++) expect(f[i]).toBeCloseTo(b[i]! * k[i >> 2]! - o[i >> 2]!, 5);
	});

	it("feeds the detector 8-bit planes when its input is 8-bit", async () => {
		const seen: unknown[] = [];
		const det: Session = {
			inputNames: ["x"],
			outputNames: ["y"],
			inputType: "uint8",
			run: async (feeds) => {
				const { data, dims } = feeds.x as { data: unknown; dims: number[] };
				seen.push(data);
				const [, , h, w] = dims as [number, number, number, number];
				return { y: { data: new Float32Array(w * h), dims: [1, 1, h, w] } };
			},
		};
		const iw = 64;
		const ih = 32;
		await detect(
			{ px: rgb3(new Uint8Array(iw * ih * 3).fill(255)), iw, ih, scaled: async () => rgb3(new Uint8Array(0)) },
			{ tensor: (data, dims) => ({ data, dims }), det, db: DB_V6, limit: 1280 },
		);
		expect(seen[0]).toBeInstanceOf(Uint8Array);
	});
});

describe("DB boxes", () => {
	it("finds one box per text blob, in image pixels, with its score", () => {
		const m = map(100, 60, [
			[10, 10, 60, 20, 0.9],
			[10, 35, 40, 45, 0.7],
		]);
		const rects = dbBoxes(m, 100, 60, DB_V6);
		expect(rects.length).toBe(2);
		const boxes = boxesToImage(rects, 100, 60, 200, 120);
		const xs = boxes.map((b) => Math.round(b.tl[0]));
		expect(Math.min(...xs)).toBeLessThan(20);
		expect(boxes.every((b) => b.W > b.H)).toBe(true);
		expect(rects.map((r) => r.score).sort()).toEqual([expect.closeTo(0.7, 1), expect.closeTo(0.9, 1)]);
	});

	it("drops blobs under the box threshold and specks", () => {
		const m = map(50, 50, [
			[5, 5, 30, 12, 0.3],
			[40, 40, 41, 41, 0.9],
		]);
		expect(dbBoxes(m, 50, 50, DB_V6)).toEqual([]);
	});

	it("says text when at least two boxes score 0.5", () => {
		const r = { cx: 0, cy: 0, ux: 1, uy: 0, a: 5, b: 2 };
		expect(gateSaysText([{ ...r, score: 0.9 }])).toBe(false);
		expect(
			gateSaysText([
				{ ...r, score: 0.9 },
				{ ...r, score: 0.45 },
			]),
		).toBe(false);
		expect(
			gateSaysText([
				{ ...r, score: 0.9 },
				{ ...r, score: 0.5 },
			]),
		).toBe(true);
	});
});

describe("CTC decoding and order", () => {
	it("reads a recogniser that gives each step's best character and its probability, as the full output", () => {
		// 2 lines, 4 steps, dict a b c (index 0 is the blank)
		const dict = parseDict("a\nb\nc");
		const C = dict.length;
		const best = [1, 1, 0, 2, 3, 0, 3, 3];
		const p = [0.9, 0.8, 0.99, 0.7, 0.6, 0.95, 0.5, 0.4];
		const full = new Float32Array(2 * 4 * C);
		best.forEach((c, i) => {
			for (let j = 0; j < C; j++) full[i * C + j] = (1 - p[i]!) / (C - 1);
			full[i * C + c] = p[i]!;
		});
		const fromFull = ctcDecode(full, 2, 4, C, dict);
		const fromBest = ctcBest(Int32Array.from(best), Float32Array.from(p), 2, 4, dict);
		expect(fromBest).toEqual(fromFull);
		expect(fromBest.map((r) => r.text)).toEqual(["ab", "cc"]);
	});

	const dict = parseDict("a\nb\nc\n");

	it("reads the blank-separated best path and merges repeats", () => {
		expect(dict).toEqual(["<blank>", "a", "b", "c", " "]);
		// T=6, C=5: a a blank a b space
		const steps = [1, 1, 0, 1, 2, 4];
		const data = new Float32Array(6 * 5);
		steps.forEach((c, t) => (data[t * 5 + c] = 1));
		expect(ctcDecode(data, 1, 6, 5, dict)[0]).toEqual({ text: "aab ", conf: 1 });
	});

	it("turns logits into probabilities for the confidence", () => {
		const data = new Float32Array([0, 5, 0, 0, 0]);
		const [r] = ctcDecode(data, 1, 1, 5, dict, true);
		expect(r!.text).toBe("a");
		expect(r!.conf).toBeGreaterThan(0.9);
		expect(r!.conf).toBeLessThan(1);
	});

	it("orders rows top to bottom, left to right, and vertical columns right to left", () => {
		const l = (text: string, box: [number, number, number, number]): Line => ({ text, conf: 1, mode: "flat", box });
		expect(
			orderLines([
				l("second", [0, 50, 100, 70]),
				l("right", [120, 10, 200, 30]),
				l("left", [0, 12, 100, 28]),
			]).map((x) => x.text),
		).toEqual(["left", "right", "second"]);
		const cols = [l("b", [10, 0, 30, 200]), l("a", [60, 0, 80, 200]), l("c", [100, 0, 120, 200])];
		expect(orderLines(cols).map((x) => x.text)).toEqual(["c", "a", "b"]);
	});

	it("reads a row of right-to-left pieces from the right", () => {
		const l = (text: string, box: [number, number, number, number]): Line => ({ text, conf: 1, mode: "flat", box });
		expect(
			orderLines([
				l("المدينة", [0, 10, 100, 30]),
				l("مكتبة", [120, 10, 200, 30]),
				l("ثانية", [0, 50, 100, 70]),
			]).map((x) => x.text),
		).toEqual(["مكتبة", "المدينة", "ثانية"]);
	});
});

describe("the PP-OCR pipeline", () => {
	it("detects, reads each line with every recogniser and keeps the most confident", async () => {
		// detector: one blob; recognisers: one reads "ab" at 0.6, the other "ac" at 0.9
		const det: Session = {
			inputNames: ["x"],
			outputNames: ["y"],
			run: async (feeds) => {
				const dims = (feeds.x as { dims: number[] }).dims;
				const [, , h, w] = dims as [number, number, number, number];
				return { y: { data: map(w, h, [[4, 4, 60, 20, 0.95]]), dims: [1, 1, h, w] } };
			},
		};
		const rec = (chars: number[], p: number): Session => ({
			inputNames: ["x"],
			outputNames: ["y"],
			run: async (feeds) => {
				const B = (feeds.x as { dims: number[] }).dims[0]!;
				const data = new Float32Array(B * chars.length * 5);
				for (let k = 0; k < B; k++)
					chars.forEach((c, t) => {
						for (let j = 0; j < 5; j++) data[(k * chars.length + t) * 5 + j] = (1 - p) / 4;
						data[(k * chars.length + t) * 5 + c] = p;
					});
				return { y: { data, dims: [B, chars.length, 5] } };
			},
		});
		const dict = parseDict("a\nb\nc");
		const iw = 64;
		const ih = 32;
		const r = await ppocr(
			{
				px: rgb3(new Uint8Array(iw * ih * 3).fill(255)),
				iw,
				ih,
				scaled: async (w, h) => rgb3(new Uint8Array(w * h * 3)),
			},
			{
				tensor: (data, dims) => ({ data, dims }),
				det,
				db: DB_V6,
				rec: [
					{ session: rec([1, 0, 2], 0.6), dict },
					{ session: rec([1, 0, 3], 0.9), dict },
				],
				limit: 1280,
			},
		);
		expect(r.boxes).toBe(1);
		expect(r.text).toBe("ac");
		expect(r.conf).toBeCloseTo(0.9, 5);
	});

	it("reads lines with a recogniser that gives each step's best character", async () => {
		const det: Session = {
			inputNames: ["x"],
			outputNames: ["y"],
			run: async (feeds) => {
				const [, , h, w] = (feeds.x as { dims: number[] }).dims as [number, number, number, number];
				return { y: { data: map(w, h, [[4, 4, 60, 20, 0.95]]), dims: [1, 1, h, w] } };
			},
		};
		const rec: Session = {
			inputNames: ["x"],
			outputNames: ["best", "best_p"],
			run: async (feeds) => {
				const B = (feeds.x as { dims: number[] }).dims[0]!;
				const best = new Int32Array(B * 3);
				const p = new Float32Array(B * 3);
				for (let k = 0; k < B; k++) {
					best.set([2, 0, 3], k * 3);
					p.set([0.8, 0.9, 0.6], k * 3);
				}
				return { best: { data: best, dims: [B, 3] }, best_p: { data: p, dims: [B, 3] } };
			},
		};
		const iw = 64;
		const ih = 32;
		const r = await ppocr(
			{
				px: rgb3(new Uint8Array(iw * ih * 3).fill(255)),
				iw,
				ih,
				scaled: async (w, h) => rgb3(new Uint8Array(w * h * 3)),
			},
			{
				tensor: (data, dims) => ({ data, dims }),
				det,
				db: DB_V6,
				rec: [{ session: rec, dict: parseDict("a\nb\nc") }],
				limit: 1280,
			},
		);
		expect(r.text).toBe("bc");
		expect(r.conf).toBeCloseTo(0.7, 5);
	});

	it("gives an Arabic line in reading order, as the index needs it", async () => {
		// the recogniser prints the line as it looks: ك ت ب from the left, which reads بتك
		const det: Session = {
			inputNames: ["x"],
			outputNames: ["y"],
			run: async (feeds) => {
				const dims = (feeds.x as { dims: number[] }).dims;
				const [, , h, w] = dims as [number, number, number, number];
				return { y: { data: map(w, h, [[4, 4, 60, 20, 0.95]]), dims: [1, 1, h, w] } };
			},
		};
		const rec = (chars: number[], p: number): Session => ({
			inputNames: ["x"],
			outputNames: ["y"],
			run: async (feeds) => {
				const B = (feeds.x as { dims: number[] }).dims[0]!;
				const data = new Float32Array(B * chars.length * 5);
				for (let k = 0; k < B; k++)
					chars.forEach((c, t) => {
						for (let j = 0; j < 5; j++) data[(k * chars.length + t) * 5 + j] = (1 - p) / 4;
						data[(k * chars.length + t) * 5 + c] = p;
					});
				return { y: { data, dims: [B, chars.length, 5] } };
			},
		});
		const dict = parseDict("ب\nت\nك");
		const iw = 64;
		const ih = 32;
		const r = await ppocr(
			{
				px: rgb3(new Uint8Array(iw * ih * 3).fill(255)),
				iw,
				ih,
				scaled: async (w, h) => rgb3(new Uint8Array(w * h * 3)),
			},
			{
				tensor: (data, dims) => ({ data, dims }),
				det,
				db: DB_V6,
				rec: [{ session: rec([3, 0, 2, 0, 1], 0.9), dict }],
				limit: 1280,
			},
		);
		expect(r.boxes).toBe(1);
		expect(r.text).toBe("بتك");
		expect(r.conf).toBeCloseTo(0.9, 5);
	});
});

describe("PP-OCR memory", () => {
	/** A detector that sees text where the picture is dark, wherever the piece it is given came from. */
	const darkDetector = (seen: number[][]): Session => ({
		inputNames: ["x"],
		outputNames: ["y"],
		run: async (feeds) => {
			const { data, dims } = feeds.x as { data: Float32Array; dims: number[] };
			seen.push(dims);
			const [, , h, w] = dims as [number, number, number, number];
			const out = new Float32Array(w * h);
			for (let i = 0; i < w * h; i++) out[i] = (data[i] as number) < 0 ? 0.95 : 0;
			return { y: { data: out, dims: [1, 1, h, w] } };
		},
	});
	/** A white RGB picture with dark rectangles (x0, y0, x1, y1). */
	const picture = (iw: number, ih: number, rects: Array<[number, number, number, number]>): Uint8Array => {
		const rgb = new Uint8Array(iw * ih * 3).fill(255);
		for (const [x0, y0, x1, y1] of rects)
			for (let y = y0; y < y1; y++) rgb.fill(0, (y * iw + x0) * 3, (y * iw + x1) * 3);
		return rgb;
	};

	it("reads long lines a few at a time, so no batch of the recogniser grows past its budget", async () => {
		const iw = 1216;
		const ih = 896;
		// ten lines across the picture, and ten short ones
		const rects: Array<[number, number, number, number]> = [];
		for (let i = 0; i < 10; i++) rects.push([20, 20 + i * 40, 1180, 44 + i * 40]);
		for (let i = 0; i < 10; i++) rects.push([20, 480 + i * 40, 140, 504 + i * 40]);
		const dims: number[][] = [];
		const rec: Session = {
			inputNames: ["x"],
			outputNames: ["y"],
			run: async (feeds) => {
				const d = (feeds.x as { dims: number[] }).dims;
				dims.push(d);
				const B = d[0]!;
				return { y: { data: new Float32Array(B * 2 * 3).fill(1 / 3), dims: [B, 2, 3] } };
			},
		};
		await ppocr(
			{ px: rgb3(picture(iw, ih, rects)), iw, ih, scaled: async () => rgb3(new Uint8Array(0)) },
			{
				tensor: (data, d) => ({ data, dims: d }),
				det: darkDetector([]),
				db: DB_V6,
				rec: [{ session: rec, dict: parseDict("a\nb") }],
				limit: 1280,
			},
		);
		expect(dims.reduce((n, d) => n + d[0]!, 0)).toBe(20);
		for (const [B, , , W] of dims) if (B! > 1) expect(B! * W! * W!).toBeLessThanOrEqual(REC_BATCH_AREA);
		// the short lines still go together
		expect(Math.max(...dims.map((d) => d[0]!))).toBe(8);
	});
});

describe("PP-OCR on the browser's RGBA, with arrays kept from one picture to the next", () => {
	/** Deterministic noise bytes. */
	const noise = (n: number, seed: number): Uint8Array => {
		const out = new Uint8Array(n);
		let s = seed >>> 0;
		for (let i = 0; i < n; i++) {
			s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
			out[i] = s >>> 24;
		}
		return out;
	};
	/** RGB to RGBA, with a made-up alpha (the pipeline never reads it). */
	const rgba = (rgb: Uint8Array): Uint8ClampedArray => {
		const n = rgb.length / 3;
		const out = new Uint8ClampedArray(n * 4);
		for (let i = 0; i < n; i++) {
			out.set(rgb.subarray(i * 3, i * 3 + 3), i * 4);
			out[i * 4 + 3] = i % 251;
		}
		return out;
	};
	/** A noisy light picture with dark lines, and one tall one. */
	const page = (iw: number, ih: number, seed: number): Uint8Array => {
		const rgb = noise(iw * ih * 3, seed).map((v) => 160 + (v >> 2));
		const dark = (x0: number, y0: number, x1: number, y1: number): void => {
			for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgb[(y * iw + x) * 3 + ((x + y) % 3)] = 20;
		};
		for (let i = 0; i < 6; i++) dark(10 + i * 7, 12 + i * 30, Math.min(iw - 50, 40 + i * 90), 26 + i * 30);
		dark(iw - 40, 20, iw - 24, ih - 20);
		return rgb;
	};
	/** A nearest-pixel scaler, for RGB and RGBA alike. */
	const scale = (px: ArrayLike<number>, c: 3 | 4, iw: number, ih: number, w: number, h: number): Uint8Array => {
		const out = new Uint8Array(w * h * c);
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const sx = Math.min(iw - 1, Math.floor((x * iw) / w));
				const sy = Math.min(ih - 1, Math.floor((y * ih) / h));
				for (let k = 0; k < c; k++) out[(y * w + x) * c + k] = px[(sy * iw + sx) * c + k]!;
			}
		return out;
	};
	/** Every tensor a session was given: its length and an FNV-1a hash of its bytes. */
	const fed: string[] = [];
	const digest = (a: Uint8Array | Float32Array): string => {
		const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
		let h = 0x811c9dc5;
		for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i]!, 0x01000193);
		return `${a.length}:${h >>> 0}`;
	};
	/** A detector that sees text where its 8-bit input is dark (in any plane). */
	const detector: Session = {
		inputNames: ["x"],
		outputNames: ["y"],
		inputType: "uint8",
		run: async (feeds) => {
			const { data, dims } = feeds.x as { data: Uint8Array; dims: number[] };
			fed.push(digest(data));
			const [, , h, w] = dims as [number, number, number, number];
			const out = new Float32Array(w * h);
			for (let i = 0; i < w * h; i++)
				out[i] = Math.min(data[i]!, data[w * h + i]!, data[2 * w * h + i]!) < 60 ? 0.9 : 0.05;
			return { y: { data: out, dims: [1, 1, h, w] } };
		},
	};
	/** A recogniser whose characters and confidences come from every value of its batch, padding included. */
	const recogniser: Session = {
		inputNames: ["x"],
		outputNames: ["best", "best_p"],
		run: async (feeds) => {
			const { data, dims } = feeds.x as { data: Float32Array; dims: number[] };
			fed.push(digest(data));
			const [B, , H, W] = dims as [number, number, number, number];
			const T = Math.ceil(W / 8);
			const best = new Int32Array(B * T);
			const p = new Float32Array(B * T);
			for (let k = 0; k < B; k++)
				for (let t = 0; t < T; t++) {
					let s = 0;
					for (let c = 0; c < 3; c++)
						for (let y = 0; y < H; y++)
							for (let x = t * 8; x < Math.min(W, t * 8 + 8); x++)
								s += data[((k * 3 + c) * H + y) * W + x]!;
					best[k * T + t] = Math.abs(Math.round(s * 7)) % 4;
					p[k * T + t] = 0.5 + (Math.abs(s) % 1) / 2;
				}
			return { best: { data: best, dims: [B, T] }, best_p: { data: p, dims: [B, T] } };
		},
	};
	const dict = parseDict("a\nb\nc");
	const read = async (
		px: Uint8Array | Uint8ClampedArray,
		channels: 3 | 4,
		iw: number,
		ih: number,
		scratch?: Scratch,
	): Promise<{ result: Omit<PpResult, "ms">; fed: string[] }> => {
		fed.length = 0;
		const { ms: _ms, ...result } = await ppocr(
			{
				px: { data: px, channels },
				iw,
				ih,
				scaled: async (w, h) => ({ data: scale(px, channels, iw, ih, w, h), channels }),
			},
			{
				tensor: (data, dims) => ({ data, dims }),
				det: detector,
				db: DB_V6,
				rec: [{ session: recogniser, dict }],
				limit: 256,
				scratch,
			},
		);
		return { result, fed: fed.splice(0) };
	};

	it("reads RGBA exactly as RGB, and the arrays a picture leaves change nothing for the next", async () => {
		const scratch = new Scratch();
		// a larger picture first, so every kept array holds its leftovers
		await read(rgba(page(420, 330, 1)), 4, 420, 330, scratch);
		for (const [iw, ih, seed] of [
			[260, 180, 2],
			[400, 300, 3],
			[257, 190, 4],
		] as const) {
			const rgb = page(iw, ih, seed);
			const plain = await read(rgb, 3, iw, ih);
			const kept = await read(rgba(rgb), 4, iw, ih, scratch);
			expect(plain.result.boxes).toBeGreaterThan(3);
			expect(kept.result).toEqual(plain.result);
			expect(kept.fed).toEqual(plain.fed);
		}
	});

	it("fills the detector's planes alike from RGB and RGBA, padded or not, into a used array", () => {
		const scratch = new Scratch();
		detTensorBytes({ data: noise(64 * 64 * 4, 9), channels: 4 }, { sw: 64, sh: 64, dw: 64, dh: 64 }, scratch);
		detTensorData({ data: noise(64 * 64 * 4, 9), channels: 4 }, { sw: 64, sh: 64, dw: 64, dh: 64 }, scratch);
		for (const shape of [
			{ sw: 40, sh: 30, dw: 40, dh: 30 },
			{ sw: 40, sh: 30, dw: 64, dh: 32 },
		]) {
			const rgb = noise(shape.sw * shape.sh * 3, 5);
			expect(detTensorBytes({ data: rgba(rgb), channels: 4 }, shape, scratch)).toEqual(
				detTensorBytes(rgb3(rgb), shape),
			);
			expect(detTensorData({ data: rgba(rgb), channels: 4 }, shape, scratch)).toEqual(
				detTensorData(rgb3(rgb), shape),
			);
		}
	});

	it("refuses pixels that are not the size the detector's input is made from", () => {
		const shape = { sw: 4, sh: 3, dw: 4, dh: 3 };
		expect(() => detTensorBytes({ data: new Uint8Array(4 * 2 * 4), channels: 4 }, shape)).toThrow(/not 4 x 3/);
		expect(() => detTensorData({ data: new Uint8Array(4 * 3 * 3), channels: 4 }, shape)).toThrow(/not 4 x 3/);
	});

	it("finds the same boxes with the labels a larger map left behind", () => {
		const scratch = new Scratch();
		dbBoxes(map(200, 150, [[0, 0, 200, 150, 0.9]]), 200, 150, DB_V6, scratch);
		const m = map(100, 60, [
			[10, 10, 60, 20, 0.9],
			[10, 35, 40, 45, 0.7],
		]);
		expect(dbBoxes(m, 100, 60, DB_V6, scratch)).toEqual(dbBoxes(m, 100, 60, DB_V6));
	});
});

import { describe, expect, it } from "vitest";
import { fuse } from "../../../src/files/meaning/fuse";
import { type FileVectors, makeRecord, type Scan, VectorPlane } from "../../../src/files/meaning/plane";

const D = 4;
/** A file's vectors from unit-ish directions (×127), on pages 1, 2… */
const file = (fileId: number, sig: string, ...vs: number[][]): FileVectors => ({
	fileId,
	sig,
	pages: vs.map((_, i) => i + 1),
	blocks: vs.map(() => 0),
	data: Int8Array.from(
		vs.flatMap((v) => {
			const n = Math.hypot(...v) || 1;
			return v.map((x) => Math.round((x / n) * 127));
		}),
	),
});
const q = (...v: number[]): Float32Array => {
	const n = Math.hypot(...v);
	return Float32Array.from(v.map((x) => x / n));
};

describe("the vector plane", () => {
	it("scans every live file's closest block, best first, with its page", () => {
		const p = new VectorPlane("m", D, 256);
		p.add(makeRecord(1, "m", D, 256, [file(10, "a", [1, 0, 0, 0], [0, 1, 0, 0]), file(11, "b", [0, 0, 1, 0])]));
		p.add(makeRecord(2, "m", D, 256, [file(12, "c", [0.7, 0.7, 0, 0])]));
		const s = p.scan(q(0, 1, 0, 0), 10);
		expect(s.top.map((c) => c.fileId)).toEqual([10, 12, 11]);
		expect(s.top[0]?.page).toBe(2);
		expect(s.top[0]?.score).toBeCloseTo(1, 2);
		expect(s.blocks).toBe(4);
		// The population: every scored file's best.
		const bests = [1, Math.SQRT1_2, 0];
		const mean = bests.reduce((a, b) => a + b) / 3;
		expect(s.n).toBe(3);
		expect(s.mean).toBeCloseTo(mean, 2);
		expect(s.sd).toBeCloseTo(Math.sqrt(bests.reduce((a, b) => a + (b - mean) ** 2, 0) / 3), 2);
		expect(p.scan(q(0, 1, 0, 0), 1).top.map((c) => c.fileId)).toEqual([10]);
		expect(p.scan(q(0, 1, 0, 0), 10, (id) => id !== 10).top.map((c) => c.fileId)).toEqual([12, 11]);
	});

	it("says how many blocks the closest page has, and counts the pages with a meaning", () => {
		const p = new VectorPlane("m", D, 256);
		const f: FileVectors = {
			fileId: 10,
			sig: "a",
			// Page 1 in three blocks, page 2 in one.
			pages: [1, 1, 1, 2],
			blocks: [0, 1, 2, 0],
			data: Int8Array.from([127, 0, 0, 0, 0, 127, 0, 0, 0, 0, 127, 0, 0, 0, 0, 127]),
		};
		p.add(makeRecord(1, "m", D, 256, [f, file(11, "b", [1, 0, 0, 0])]));
		const c = p.scan(q(0, 1, 0, 0), 10).of(10);
		expect([c?.page, c?.block, c?.ofBlocks]).toEqual([1, 1, 3]);
		expect(p.scan(q(0, 0, 0, 1), 10).of(10)?.ofBlocks).toBe(1);
		expect(p.pages).toBe(3);
		p.delete(10);
		expect(p.pages).toBe(1);
	});

	it("a deleted or embedded-again file's old vectors are tombstones; the newest record wins", () => {
		const p = new VectorPlane("m", D, 256);
		p.add(makeRecord(1, "m", D, 256, [file(10, "a", [1, 0, 0, 0]), file(11, "b", [0, 1, 0, 0])]));
		p.add(makeRecord(2, "m", D, 256, [file(10, "a2", [0, 0, 1, 0])]));
		expect(p.sigOf(10)).toBe("a2");
		expect(p.scan(q(1, 0, 0, 0), 10).of(10)?.score).toBeCloseTo(0, 2);
		p.delete(11);
		expect(p.scan(q(0, 1, 0, 0), 10).top.map((c) => c.fileId)).toEqual([10]);
		expect(p.files).toBe(1);
		expect(p.blocks).toBe(1);
	});

	it("a file with no known word is recorded (not embedded again) and never near", () => {
		const p = new VectorPlane("m", D, 256);
		p.add(makeRecord(1, "m", D, 256, [file(10, "a"), file(11, "b", [1, 0, 0, 0])]));
		expect(p.sigOf(10)).toBe("a");
		const s = p.scan(q(1, 0, 0, 0), 10);
		expect(s.top.map((c) => c.fileId)).toEqual([11]);
		expect(s.n).toBe(1);
		expect(s.of(10)).toBeUndefined();
	});

	it("compacts records half dead into one, keeping only live files", () => {
		const p = new VectorPlane("m", D, 256);
		p.add(makeRecord(1, "m", D, 256, [file(10, "a", [1, 0, 0, 0]), file(11, "b", [0, 1, 0, 0])]));
		p.add(makeRecord(2, "m", D, 256, [file(12, "c", [0, 0, 1, 0]), file(13, "d", [0, 0, 0, 1])]));
		expect(p.compaction(3)).toBeNull();
		p.delete(11);
		const c = p.compaction(3);
		expect(c?.drop).toEqual([1]);
		expect(c?.put.files).toEqual([10]);
		p.replace(c!.put, c!.drop);
		expect(p.recordCount).toBe(2);
		expect(p.scan(q(1, 0, 0, 0), 10).top[0]?.fileId).toBe(10);
		expect(p.files).toBe(3);
	});

	it("a file deleted while its record was being compacted stays out", () => {
		const p = new VectorPlane("m", D, 256);
		p.add(makeRecord(1, "m", D, 256, [file(10, "a", [1, 0, 0, 0]), file(11, "b", [0, 1, 0, 0])]));
		p.delete(11);
		const c = p.compaction(2)!;
		p.delete(10);
		p.replace(c.put, c.drop);
		expect(p.files).toBe(0);
		expect(p.scan(q(1, 0, 0, 0), 10).top).toEqual([]);
	});

	it("scans a plane that is not 4-byte aligned (as it may come back from the store) the same", () => {
		const r = makeRecord(1, "m", D, 256, [file(10, "a", [1, 2, 3, 4], [4, 3, 2, 1]), file(11, "b", [-1, 0, 2, 0])]);
		const raw = new Int8Array(r.data.length + 1);
		raw.set(r.data, 1);
		const odd = { ...r, data: raw.subarray(1) };
		const a = new VectorPlane("m", D, 256);
		a.add(r);
		const b = new VectorPlane("m", D, 256);
		b.add(odd);
		const x = q(0.2, -0.5, 0.7, 0.1);
		expect(b.scan(x, 5).top).toEqual(a.scan(x, 5).top);
	});

	it("wants a multiple of 4 numbers", () => {
		expect(() => new VectorPlane("m", 6, 256)).toThrow();
	});
});

/** A scan of given closeness per file (the population is these files). */
const scanOf = (c: Record<number, number>): Scan => {
	const xs = Object.values(c);
	const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
	const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
	const top = Object.entries(c)
		.map(([id, score]) => ({ fileId: Number(id), score, page: 1, block: 0, ofBlocks: 1 }))
		.sort((a, b) => b.score - a.score);
	return {
		top,
		of: (id) => top.find((t) => t.fileId === id),
		n: xs.length,
		mean,
		sd,
		blocks: xs.length,
		ms: 0,
	};
};

describe("fusion by score over the whole population", () => {
	it("adds z-scores: words over every file (0 when not reached), meaning over every file with vectors", () => {
		// 10 files; words reach 1 and 2; meaning is close to 3 (no word of the search in it).
		const words = {
			files: 10,
			scores: new Map([
				[1, 4],
				[2, 1],
			]),
		};
		const closeness: Record<number, number> = {
			1: 0.3,
			2: 0.2,
			3: 0.9,
			4: 0.2,
			5: 0.1,
			6: 0.2,
			7: 0.1,
			8: 0.2,
			9: 0.1,
			10: 0.2,
		};
		const f = fuse(words, scanOf(closeness), 5);
		expect(f[0]?.fileId).toBe(1);
		const by = new Map(f.map((x) => [x.fileId, x] as const));
		expect(by.get(3)?.by).toBe("meaning");
		expect(by.get(1)?.by).toBe("both");
		// Words' z of file 1: mean 0.5, spread over 10 files.
		const mw = 0.5;
		const sw = Math.sqrt((16 + 1) / 10 - mw * mw);
		expect(by.get(1)?.wordsZ).toBeCloseTo((4 - mw) / sw, 5);
		// A file the words do not reach has the same words z as every other such file.
		expect(by.get(3)?.wordsZ).toBeCloseTo((0 - mw) / sw, 5);
	});

	it("a strong words winner is not outvoted by a slightly closer file (unlike rank fusion)", () => {
		const words = { files: 100, scores: new Map([[1, 10]]) };
		const c: Record<number, number> = {};
		for (let i = 1; i <= 100; i++) c[i] = 0.3 + (i % 7) * 0.01;
		c[2] = 0.4;
		const f = fuse(words, scanOf(c), 3);
		expect(f[0]?.fileId).toBe(1);
	});

	it("a file without vectors yet stands at the meaning mean (z 0); filters apply to both routes", () => {
		const words = {
			files: 4,
			scores: new Map([
				[1, 2],
				[9, 2],
			]),
		};
		const f = fuse(words, scanOf({ 1: 0.5, 2: 0.9, 3: 0.1 }), 10, { allow: (id) => id !== 2 });
		const nine = f.find((x) => x.fileId === 9);
		expect(nine?.meaning).toBeNull();
		expect(nine?.score).toBeCloseTo(nine?.wordsZ ?? NaN, 5);
		expect(f.some((x) => x.fileId === 2)).toBe(false);
	});
});

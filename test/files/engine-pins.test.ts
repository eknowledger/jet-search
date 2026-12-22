import { describe, expect, it } from "vitest";
import { parseQuery } from "../../src/engine/query";
import { DocEngine } from "../../src/files/engine/engine";
import { docInput } from "../../src/files/engine/input";
import { fuse } from "../../src/files/meaning/fuse";

const input = (id: number, text: string) =>
	docInput(
		{ fileId: id, path: `Docs/file${id}.pdf`, kind: 1, mtime: id, size: 1000 + id },
		{ kind: "pdf", meta: {}, flags: [], units: [{ n: 1, label: "page 1", text }] },
	);

/** Ten files about a kitchen, file 1 the best match and file 10 the worst; one about a garden. */
const engine = (): DocEngine => {
	const e = new DocEngine();
	e.add([
		...Array.from({ length: 10 }, (_, i) => input(i + 1, `${"kitchen ".repeat(20 - i)}${"tiles ".repeat(i * 3)}`)),
		input(11, "seeds for the garden"),
	]);
	return e;
};
const ids = (e: DocEngine, text: string, opts: { limit?: number; rank?: (id: number) => number } = {}): number[] =>
	e.query(parseQuery(text), opts).hits.map((h) => h.fileId);

describe("pins and lower ranks in the files engine", () => {
	it("lists a pinned file first even below the cut, and never one without the words", () => {
		const e = engine();
		expect(ids(e, "kitchen", { limit: 3 })).toEqual([1, 2, 3]);
		const pin10 = (id: number) => (id === 10 || id === 11 ? 0 : 1);
		expect(ids(e, "kitchen", { limit: 3, rank: pin10 })).toEqual([10, 1, 2]);
	});

	it("keeps lowered files from pushing the others out", () => {
		const e = engine();
		const low = (id: number) => (id <= 3 ? 2 : 1);
		expect(ids(e, "kitchen", { limit: 3, rank: low })).toEqual([4, 5, 6]);
		expect(ids(e, "kitchen", { limit: 20, rank: low })).toEqual([4, 5, 6, 7, 8, 9, 10, 1, 2, 3]);
	});

	it("gives today's order with nothing pinned or lowered", () => {
		const e = engine();
		expect(e.query(parseQuery("kitchen tiles"), { rank: () => 1 })).toEqual(e.query(parseQuery("kitchen tiles")));
	});
});

describe("lower ranks in the fusion by meaning", () => {
	const scan = (c: Record<number, number>) => {
		const xs = Object.values(c);
		const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
		const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
		const top = Object.entries(c)
			.map(([id, score]) => ({ fileId: Number(id), score, page: 1, block: 0, ofBlocks: 1 }))
			.sort((a, b) => b.score - a.score);
		return {
			top,
			of: (id: number) => top.find((x) => x.fileId === id),
			n: xs.length,
			mean,
			sd,
			blocks: xs.length,
			ms: 0,
		};
	};

	it("keeps the files ranked lower only after every other file", () => {
		const words = { files: 5, scores: new Map<number, number>() };
		const s = scan({ 1: 0.9, 2: 0.8, 3: 0.5, 4: 0.4, 5: 0.1 });
		const low = (id: number) => (id <= 2 ? 2 : 1);
		expect(fuse(words, s, 2).map((f) => f.fileId)).toEqual([1, 2]);
		expect(fuse(words, s, 2, { group: low }).map((f) => f.fileId)).toEqual([3, 4]);
		expect(fuse(words, s, 5, { group: low }).map((f) => f.fileId)).toEqual([3, 4, 5, 1, 2]);
		expect(fuse(words, s, 5, { group: () => 1 })).toEqual(fuse(words, s, 5));
	});

	it("keeps a pinned file the words found, first, and never adds one by meaning alone", () => {
		const words = {
			files: 5,
			scores: new Map([
				[1, 3],
				[2, 3],
				[5, 0.01],
			]),
		};
		const s = scan({ 1: 0.9, 2: 0.8, 3: 0.5, 4: 0.4, 5: 0.1 });
		expect(fuse(words, s, 2).map((f) => f.fileId)).not.toContain(5);
		expect(fuse(words, s, 2, { group: (id) => (id === 5 ? 0 : 1) }).map((f) => f.fileId)).toEqual([5, 1]);
		expect(fuse(words, s, 2).map((f) => f.fileId)).toEqual([1, 2]);
		// Pinned but not found by its words: no place kept for it.
		expect(fuse(words, s, 2, { group: (id) => (id === 4 ? 0 : 1) }).map((f) => f.fileId)).toEqual(
			fuse(words, s, 2).map((f) => f.fileId),
		);
	});
});

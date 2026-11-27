import { describe, expect, it } from "vitest";
import { parseQuery } from "../../../src/engine/query";
import { DocEngine } from "../../../src/files/engine/engine";
import { docInput } from "../../../src/files/engine/input";

const input = (id: number, pages: readonly string[]) =>
	docInput(
		{ fileId: id, path: `Docs/f${id}.pdf`, kind: 1, mtime: id, size: 1000 + id },
		{ kind: "pdf", meta: {}, flags: [], units: pages.map((text, i) => ({ n: i + 1, label: "", text })) },
	);

describe("the files engine's whole population, for fusion", () => {
	it("scores every file the words reach, also those missing a word, without changing the hits", () => {
		const e = new DocEngine();
		e.add([
			input(1, ["walnut orchard ledger"]),
			input(2, ["walnut orchard"]),
			input(3, ["ledger only"]),
			input(4, ["nothing here"]),
		]);
		const q = parseQuery("walnut orchard ledger");
		const plain = e.query(q).hits.map((h) => h.fileId);
		const seen = new Map<number, [number, number]>();
		const hits = e.query(q, { each: (id, s, m) => seen.set(id, [s, m]) }).hits.map((h) => h.fileId);
		// Every word first: only file 1 is listed, with or without `each`.
		expect(hits).toEqual(plain);
		expect(hits).toEqual([1]);
		expect([...seen.keys()].sort()).toEqual([1, 2, 3]);
		expect(seen.get(2)?.[1]).toBe(2);
		expect(seen.get(1)?.[0]).toBeGreaterThan(seen.get(2)?.[0] ?? Infinity);
		expect(seen.get(2)?.[0]).toBeGreaterThan(0);
	});

	it("knows a live file's pages", () => {
		const e = new DocEngine();
		e.add([input(1, ["a b", "c d", "e f"])]);
		expect(e.pagesOf(1)).toBe(3);
		expect(e.pagesOf(9)).toBe(0);
	});
});

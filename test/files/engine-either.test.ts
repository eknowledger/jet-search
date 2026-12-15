import { describe, expect, it } from "vitest";
import { parseQuery, withEither } from "../../src/engine/query";
import { DocEngine } from "../../src/files/engine/engine";
import { docInput } from "../../src/files/engine/input";

const input = (id: number, pages: readonly string[], name = `file${id}`) =>
	docInput(
		{ fileId: id, path: `Docs/${name}.pdf`, kind: 1, mtime: id, size: 1000 + id },
		{
			kind: "pdf",
			meta: {},
			flags: [],
			units: pages.map((text, i) => ({ n: i + 1, label: `page ${i + 1}`, text })),
		},
	);

const engine = (): DocEngine => {
	const e = new DocEngine();
	e.add([
		input(1, ["the kitchen invoice from the carpenter"]),
		input(2, ["the kitchen receipt", "and the kitchen invoice"]),
		input(3, ["a receipt for the bathroom"]),
		input(4, ["the kitchen plan"]),
		input(5, ["seeds for the garden"]),
	]);
	return e;
};

const hits = (e: DocEngine, text: string, chips: string[][]) =>
	e.query(
		withEither(
			parseQuery(text),
			chips.map((c) => c.map((t) => ({ text: t }))),
		),
	).hits;

describe("either-or chips in the files engine", () => {
	it("finds files with any of the choices, the other words still all", () => {
		const found = hits(engine(), "kitchen ", [["invoice", "receipt"]]).map((h) => h.fileId);
		expect(found.sort()).toEqual([1, 2]);
	});

	it("counts a chip once, and ranks a file with more of the choices first", () => {
		const h = hits(engine(), "", [["invoice", "receipt"]]);
		expect(h.map((x) => x.fileId).sort()).toEqual([1, 2, 3]);
		expect(h[0]?.fileId).toBe(2);
		expect(h.every((x) => x.matched === 1)).toBe(true);
	});

	it("names the page with every word to find and a choice", () => {
		const h = hits(engine(), "kitchen ", [["invoice", "bathroom"]]);
		expect(h.map((x) => x.fileId).sort()).toEqual([1, 2]);
		expect(h.find((x) => x.fileId === 2)?.units[0]?.n).toBe(2);
	});

	it("joins several chips by and", () => {
		const h = hits(engine(), "", [
			["invoice", "receipt"],
			["kitchen", "bathroom"],
		]);
		expect(h.map((x) => x.fileId).sort()).toEqual([1, 2, 3]);
	});
});

import { describe, expect, it } from "vitest";
import { PlainValues, SheetText, StringTable } from "../../../src/files/readers/common/sheet";

/** The sheet text as cells are added one by one: a tab between cells of a row, a newline between rows. */
const naive = (cells: Array<[number, number, string]>) => {
	let text = "";
	let last = -1;
	const off: number[] = [];
	const row: number[] = [];
	const col: number[] = [];
	for (const [r, c, v] of cells) {
		if (last === r) text += "\t";
		else {
			if (last >= 0) text += "\n";
			last = r;
		}
		off.push(text.length);
		row.push(r);
		col.push(c);
		text += v;
	}
	return { text, off, row, col };
};

describe("string table", () => {
	it("gives each string by its number, and an empty one for any other number", () => {
		const t = new StringTable();
		const words = Array.from({ length: 10_000 }, (_, i) => (i % 7 ? `walnut ledger ${i}` : ""));
		for (const w of words) t.add(w);
		t.seal();
		expect(t.size).toBe(10_000);
		for (let i = 0; i < words.length; i += 97) expect(t.get(i)).toBe(words[i]);
		expect(t.get(9_999)).toBe(words[9_999]);
		for (const n of [-1, 10_000, 1.5, Number.NaN]) expect(t.get(n)).toBe("");
		expect(t.get(-0)).toBe(words[0]);
	});
});

describe("plain values", () => {
	it("gives each value with its cell's offset, in order", () => {
		const p = new PlainValues();
		for (let i = 0; i < 3000; i++) p.add(i * 7, `${i}.25`);
		p.seal();
		expect(p.size).toBe(3000);
		expect([p.cellAt(0), p.text(0)]).toEqual([0, "0.25"]);
		expect([p.cellAt(2999), p.text(2999)]).toEqual([2999 * 7, "2999.25"]);
	});
});

describe("sheet text", () => {
	it("joins cells with tabs and rows with newlines, with each cell's offset, row and column", () => {
		const s = new SheetText();
		expect(s.add(1, 1, "Cobalt")).toBe(0);
		expect(s.add(1, 3, "Amber Studio")).toBe(7);
		expect(s.add(4, 2, "12.5")).toBe(20);
		expect(s.length).toBe(24);
		expect(s.cells).toBe(3);
		const u = s.take();
		expect(u.text).toBe("Cobalt\tAmber Studio\n12.5");
		expect([...u.anchors.off]).toEqual([0, 7, 20]);
		expect([...u.anchors.row]).toEqual([1, 1, 4]);
		expect([...u.anchors.col]).toEqual([1, 3, 2]);
		// Empty again after a take.
		expect(s.length).toBe(0);
		expect(s.add(9, 1, "Kiosk")).toBe(0);
		expect(s.take().text).toBe("Kiosk");
	});

	it("keeps text that is no cell's in its place, the cells after it counted from it", () => {
		const s = new SheetText();
		s.text("Atlas box\n");
		expect(s.add(1, 1, "Cobalt")).toBe(10);
		s.text("aside\n");
		expect(s.add(1, 2, "Walnut")).toBe(23);
		expect(s.take()).toMatchObject({ text: "Atlas box\nCobaltaside\n\tWalnut" });
	});

	it("gives the same text and positions as adding to one string, for a sheet of many cells", () => {
		let seed = 3;
		const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
		const words = ["hazel", "atlas", "nebula", "walnut", "moonbridge", "42", "1,234.50", "année", "東京"];
		const cells: Array<[number, number, string]> = [];
		for (let r = 1; r <= 4000; r++)
			for (let c = 1; c <= 12; c++) if (rnd(3)) cells.push([r, c, words[rnd(words.length)] as string]);
		const s = new SheetText();
		for (const [r, c, v] of cells) s.add(r, c, v);
		const want = naive(cells);
		const got = s.take();
		expect(got.text).toBe(want.text);
		expect([...got.anchors.off]).toEqual(want.off);
		expect([...got.anchors.row]).toEqual(want.row);
		expect([...got.anchors.col]).toEqual(want.col);
	});
});

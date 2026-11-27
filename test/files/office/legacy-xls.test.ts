import { describe, expect, it } from "vitest";
import { sheetBlocks, xlsReader } from "../../../src/files/readers/office/legacy/xls";
import { Bytes, bytes8, stream, utf16, writeCfb } from "./cfb-writer";
import { allText, ctx } from "./helpers";
import { failure, noise } from "./legacy-util";

const rec = (b: Bytes, id: number, data: Uint8Array): void => {
	b.u16(id).u16(data.length).bytes(data);
};
const d = (): Bytes => new Bytes();
const shortStr = (s: string): Uint8Array => d().u8(s.length, 0).bytes(bytes8(s)).done();
const longStr = (s: string): Uint8Array => d().u16(s.length).u8(0).bytes(bytes8(s)).done();

type Cell = [id: number, data: Uint8Array];
const labelSst = (r: number, c: number, i: number): Cell => [0x00fd, d().u16(r).u16(c).u16(0).u32(i).done()];
const number = (r: number, c: number, xf: number, v: number): Cell => [0x0203, d().u16(r).u16(c).u16(xf).f64(v).done()];
const rkInt = (r: number, c: number, v: number): Cell => [
	0x027e,
	d()
		.u16(r)
		.u16(c)
		.u16(0)
		.u32((v << 2) | 2)
		.done(),
];

/** A BIFF8 workbook: globals (code page, formats, XFs, sheets, a defined name, an SST split by CONTINUE), then sheets. */
const workbook = (
	sheets: { name: string; state?: number; cells: Cell[]; note?: string }[],
	sst: string[],
): Uint8Array => {
	const b = new Bytes();
	rec(b, 0x0809, d().u16(0x0600).u16(0x0005).u32(0).u32(0).u32(0).done());
	rec(b, 0x0042, d().u16(1200).done());
	rec(b, 0x0022, d().u16(0).done());
	rec(b, 0x041e, d().u16(164).bytes(longStr('"$"#,##0.00')).done());
	for (const f of [0, 14, 164]) rec(b, 0x00e0, d().u16(0).u16(f).u32(0).u32(0).u32(0).u32(0).done());
	const at: number[] = [];
	for (const s of sheets) {
		at.push(b.length + 4);
		rec(
			b,
			0x0085,
			d()
				.u32(0)
				.u8(s.state ?? 0, 0)
				.bytes(shortStr(s.name))
				.done(),
		);
	}
	const name = (fl: number, n: string): Uint8Array =>
		d().u16(fl).u8(0, n.length).u16(0).u16(0).u16(0).u8(0, 0, 0, 0, 0).bytes(bytes8(n)).done();
	rec(b, 0x0018, name(0, "WalnutBudget"));
	rec(b, 0x0018, name(0x20, "Print_Area"));
	// the SST: the last string is split, its second half in a CONTINUE record in UTF-16
	const head = d().u32(sst.length).u32(sst.length);
	sst.slice(0, -1).forEach((s) => head.bytes(longStr(s)));
	const last = sst[sst.length - 1]!;
	const cut = Math.ceil(last.length / 2);
	head.u16(last.length)
		.u8(0)
		.bytes(bytes8(last.slice(0, cut)));
	rec(b, 0x00fc, head.done());
	rec(
		b,
		0x003c,
		d()
			.u8(1)
			.bytes(utf16(last.slice(cut)))
			.done(),
	);
	rec(b, 0x000a, new Uint8Array(0));
	sheets.forEach((s, k) => {
		b.set32(at[k]!, b.length);
		rec(b, 0x0809, d().u16(0x0600).u16(0x0010).u32(0).u32(0).u32(0).done());
		for (const [id, data] of s.cells) rec(b, id, data);
		if (s.note) {
			rec(b, 0x01b6, d().u16(0).u32(0).u32(0).u16(s.note.length).u16(16).done());
			rec(b, 0x003c, d().u8(0).bytes(bytes8(s.note)).done());
		}
		rec(b, 0x000a, new Uint8Array(0));
	});
	return writeCfb([stream("Workbook", b.done())]);
};

const book = (): Uint8Array =>
	workbook(
		[
			{
				name: "Atlas",
				cells: [
					labelSst(0, 0, 0),
					labelSst(0, 1, 1),
					number(1, 0, 1, 45306),
					number(1, 1, 2, 1234.5),
					rkInt(2, 0, 42),
				],
				note: "Hazel note on the budget",
			},
			{ name: "Hidden plan", state: 1, cells: [labelSst(0, 0, 0)] },
			{ name: "Empty", cells: [] },
		],
		["Kiosk ledger", "Nebula über"],
	);

describe("legacy Excel", () => {
	it("reads shared strings over CONTINUE, dates and currency as shown, RK numbers, hidden sheets, notes and names", async () => {
		const r = await xlsReader.read(book(), ctx("xls"));
		expect(r.kind).toBe("xls");
		expect(r.meta.count).toBe(3);
		// sheet names, then the defined names, in unit 0
		expect(r.units[0]).toMatchObject({ n: 0, label: "properties" });
		expect(r.units[0]!.text).toMatch(/^Atlas\nHidden plan\nEmpty\n\S/);
		expect(r.units.slice(1).map((u) => u.label)).toEqual(["Atlas", "comments and text boxes", "Hidden plan"]);
		expect(r.units[1]!.text).toBe("Kiosk ledger\tNebula über\n1/15/2024 2024-01-15\t$1,234.50 1234.5\n42");
		expect(r.units[2]!.text).toBe("Hazel note on the budget");
		expect(r.units[3]!.text).toBe("Kiosk ledger");
		expect(r.units[0]!.text).toBe("Atlas\nHidden plan\nEmpty\nWalnutBudget");
		expect(allText(r)).not.toContain("Print_Area");
		expect(r.flags).toEqual([]);
	});
	it("cuts a long sheet into blocks of rows at row boundaries", () => {
		const rows = Array.from({ length: 120 }, (_, i) => `Moonbridge row ${i + 1} with a few words of text`);
		const text = rows.join("\n");
		const off: number[] = [];
		let o = 0;
		for (const r of rows) {
			off.push(o);
			o += r.length + 1;
		}
		const u = {
			ref: "Atlas",
			text,
			anchors: {
				off: Uint32Array.from(off),
				row: Uint32Array.from(rows.map((_, i) => i + 1)),
				col: new Uint16Array(rows.length).fill(1),
			},
		};
		const blocks = sheetBlocks(u);
		expect(blocks.length).toBeGreaterThan(2);
		expect(blocks[0]!.ref).toBe("Atlas, rows 1-25");
		expect(blocks.map((x) => x.text).join("\n")).toBe(text);
		expect(
			sheetBlocks({
				...u,
				text: rows.slice(0, 3).join("\n"),
				anchors: {
					off: u.anchors.off.slice(0, 3),
					row: u.anchors.row.slice(0, 3),
					col: u.anchors.col.slice(0, 3),
				},
			})[0]!.ref,
		).toBe("Atlas");
	});
	it("stops at the deadline, and gives ReadError on noise and a cut file", async () => {
		const many: Cell[] = Array.from({ length: 3000 }, (_, i) => rkInt(i, 0, i));
		const big = workbook([{ name: "Walnut", cells: many }], ["a"]);
		expect(await failure(() => xlsReader.read(big, ctx("xls", {}, { deadline: performance.now() - 1 })))).toBe(
			"timeout",
		);
		expect(await failure(() => xlsReader.read(noise(5000), ctx("xls")))).toBe("corrupt");
		const f = book();
		expect(await failure(() => xlsReader.read(f.subarray(0, f.length - 600), ctx("xls")))).toBe("corrupt");
	});
	it("flags truncated at the output cap and keeps what was read", async () => {
		const many: Cell[] = Array.from({ length: 3000 }, (_, i) => rkInt(i, 0, i));
		const r = await xlsReader.read(
			workbook([{ name: "Walnut", cells: many }], ["a"]),
			ctx("xls", { maxOutputChars: 500 }),
		);
		expect(r.flags).toContain("truncated");
		expect(allText(r)).toMatch(/^Walnut\n\S+\n0\n1\n2/);
	});
});

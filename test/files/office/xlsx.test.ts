import { describe, expect, it } from "vitest";
import { xlsxReader } from "../../../src/files/readers/office/xlsx";
import type { FileUnit } from "../../../src/files/readers/types";
import { allText, makeZip, read, wordsOf } from "./helpers";
import { robustness } from "./robustness";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rel = (id: string, type: string, target: string): string =>
	`<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`;

const sheet = (rows: string): string => `<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`;

const book = (
	sheets: { name: string; xml: string; hidden?: boolean }[],
	extra: Record<string, string> = {},
	names = "",
): Uint8Array => {
	const files: Record<string, string> = {
		"[Content_Types].xml": "<Types/>",
		"xl/workbook.xml":
			`<workbook ${NS} xmlns:r="${R}"><workbookPr/><sheets>` +
			sheets
				.map(
					(s, i) =>
						`<sheet name="${s.name}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`,
				)
				.join("") +
			`</sheets><definedNames>${names}</definedNames></workbook>`,
		"xl/_rels/workbook.xml.rels":
			"<Relationships>" +
			sheets.map((_, i) => rel(`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`)).join("") +
			rel("rS", "sharedStrings", "sharedStrings.xml") +
			rel("rT", "styles", "styles.xml") +
			"</Relationships>",
		"xl/sharedStrings.xml": `<sst ${NS}><si><t>Cobalt</t></si><si><r><t>Amber </t></r><r><t>Studio</t></r></si><si><t>Kiosk</t><rPh><t>kioku</t></rPh></si></sst>`,
		"xl/styles.xml": `<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/><xf numFmtId="10"/></cellXfs></styleSheet>`,
		...extra,
	};
	sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = s.xml));
	return makeZip(files);
};

const ledger = sheet(
	'<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
		'<row r="2"><c r="A2" s="1"><v>1234.5</v></c><c r="B2" s="2"><v>45306</v></c><c r="C2" s="3"><v>0.256</v></c>' +
		'<c r="D2" t="inlineStr"><is><t>Nebula</t></is></c><c r="E2" t="str"><v>Moonbridge</v></c></row>',
);

describe("xlsx", () => {
	it("reads shared and inline strings, and numbers and dates as the cell shows them", async () => {
		const r = await read(xlsxReader, book([{ name: "Ledger", xml: ledger }]), "xlsx");
		const u = r.units.find((x) => x.label === "Ledger")!;
		// each value once as the cell shows it; the plain number and the ISO date are searched, not shown
		expect(u.text).toBe("Cobalt\tAmber Studio\tKiosk\n$1,234.50\t1/15/2024\t25.60%\tNebula\tMoonbridge");
		expect(u.extra).toBe("1234.5 2024-01-15 0.256");
		expect(allText(r)).not.toContain("kioku");
	});

	it("gives no text for an empty cell that only has a number format", async () => {
		const xml = sheet('<row r="1"><c r="A1" s="1"/><c r="B1" s="1"><v>2</v></c><c r="C1" s="3"/></row>');
		const r = await read(xlsxReader, book([{ name: "Ledger", xml }]), "xlsx");
		expect(r.units.find((x) => x.label === "Ledger")!.text).toBe("$2.00");
		expect(allText(r)).not.toContain("NaN");
	});

	it("names every sheet in unit 0, also the empty and the hidden one, and reads hidden sheets", async () => {
		const r = await read(
			xlsxReader,
			book([
				{ name: "Ledger", xml: ledger },
				{ name: "Empty", xml: sheet("") },
				{
					name: "Secret",
					xml: sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>Atlas plan</t></is></c></row>'),
					hidden: true,
				},
			]),
			"xlsx",
		);
		expect(r.units[0]).toMatchObject({ n: 0, label: "properties", text: "Ledger\nEmpty\nSecret" });
		expect(r.units.map((u) => u.label)).toEqual(["properties", "Ledger", "Secret"]);
		expect(r.meta.count).toBe(3);
	});

	it("reads defined names (not the built-in ones) and comments", async () => {
		const r = await read(
			xlsxReader,
			book(
				[{ name: "Ledger", xml: ledger }],
				{
					"xl/comments1.xml": `<comments ${NS}><commentList><comment ref="A1"><text><r><t>Check with Hazel</t></r></text></comment></commentList></comments>`,
				},
				'<definedName name="TaxRate">Ledger!$B$2</definedName><definedName name="_xlnm.Print_Area">Ledger!$A$1</definedName>',
			),
			"xlsx",
		);
		// defined names sit in unit 0 with the sheet names, so no output cap can cut them off
		expect(r.units.map((u) => u.label)).toEqual(["properties", "Ledger", "comments"]);
		expect(r.units.find((u) => u.label === "comments")!.text).toContain("Check with Hazel");
		expect(r.units[0]!.text).toBe("Ledger\nTaxRate\n");
	});

	it("cuts a big sheet into blocks of rows labelled with the rows they hold, keeping every word", async () => {
		const rows = Array.from(
			{ length: 200 },
			(_, i) =>
				`<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>Walnut row ${i + 1}</t></is></c><c r="B${i + 1}" t="inlineStr"><is><t>Atlas harbour ledger entry</t></is></c></row>`,
		).join("");
		const r = await read(xlsxReader, book([{ name: "Big", xml: sheet(rows) }]), "xlsx");
		const blocks = r.units.filter((u) => u.label.startsWith("Big"));
		expect(blocks.length).toBeGreaterThan(2);
		expect(blocks[0]!.label).toMatch(/^Big, rows 1-\d+$/);
		expect(blocks.every((b) => /^Big, rows \d+-\d+$/.test(b.label) && b.text.length <= 3000)).toBe(true);
		expect(blocks[0]!.text.startsWith("Walnut row 1\t")).toBe(true);
		expect(wordsOf(blocks.map((b) => b.text).join("\n")).length).toBe(200 * 7);
	});

	/** Rows of two cells, the second a formatted number (its plain value goes with the row's block). */
	const ledgerRows = (n: number, word: string): string =>
		sheet(
			Array.from(
				{ length: n },
				(_, i) =>
					`<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>${word} entry ${i + 1} of the harbour ledger</t></is></c><c r="B${i + 1}" s="1"><v>${i * 3}.5</v></c></row>`,
			).join(""),
		);

	/** The units a sink with these caps keeps of `units`, as the reader's sink cuts them. */
	const capped = (units: FileUnit[], maxChars: number, maxUnits: number): FileUnit[] => {
		const out: FileUnit[] = [];
		let chars = 0;
		for (const u of units) {
			if (out.length >= maxUnits) break;
			const room = maxChars - chars;
			if (u.text.length > room) {
				out.push({ n: u.n, label: u.label, text: u.text.slice(0, Math.max(0, room)) });
				break;
			}
			if (u.extra !== undefined && u.text.length + u.extra.length > room) {
				const extra = u.extra.slice(0, Math.max(0, room - u.text.length));
				out.push({ n: u.n, label: u.label, text: u.text, ...(extra ? { extra } : {}) });
				break;
			}
			chars += u.text.length + (u.extra?.length ?? 0);
			out.push(u);
		}
		return out;
	};

	it("stops reading sheets once the output is full, with the text the whole read cut at the cap gives", async () => {
		const bytes = book([
			{ name: "Walnut", xml: ledgerRows(900, "walnut") },
			{ name: "Hazel", xml: ledgerRows(900, "hazel") },
		]);
		const whole = await read(xlsxReader, bytes, "xlsx");
		expect(whole.flags).toEqual([]);
		for (const [maxChars, maxUnits] of [
			[20_000, 60],
			[50_000, 1000],
			[30, 1000],
		] as const) {
			const cut = await read(xlsxReader, bytes, "xlsx", { maxOutputChars: maxChars, maxUnits });
			expect(cut.units, `${maxChars} ${maxUnits}`).toEqual(capped(whole.units, maxChars, maxUnits));
			expect(cut.flags).toEqual(["truncated"]);
		}
	});

	it("never reads a sheet past the output cap, so a damaged one there does not fail the file", async () => {
		const bytes = book([
			{ name: "Walnut", xml: ledgerRows(900, "walnut") },
			{ name: "Broken", xml: ledgerRows(50, "broken") },
		]);
		// The second sheet's compressed bytes, made unreadable.
		const name = new TextEncoder().encode("xl/worksheets/sheet2.xml");
		const at = bytes.findIndex((_, i) => name.every((b, k) => bytes[i + k] === b)) + name.length;
		bytes.fill(0xff, at, at + 8);
		await expect(read(xlsxReader, bytes, "xlsx")).rejects.toThrow();
		const cut = await read(xlsxReader, bytes, "xlsx", { maxOutputChars: 20_000, maxUnits: 60 });
		expect(cut.units.some((u) => u.label.startsWith("Walnut"))).toBe(true);
		expect(cut.flags).toEqual(["truncated"]);
	});

	robustness(xlsxReader, "xlsx", () => book([{ name: "Ledger", xml: ledger }]));
});

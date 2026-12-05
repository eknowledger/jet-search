import { describe, expect, it } from "vitest";
import { flatOdfReader, odfReader } from "../../../src/files/readers/office/odf";
import { allText, capped, ctx, makeZip, read, readBothWays, utf8 } from "./helpers";
import { robustness } from "./robustness";

const NS =
	'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="t" xmlns:draw="d" xmlns:presentation="p"';
const odf = (mime: string, body: string, meta = ""): Uint8Array =>
	makeZip(
		{
			mimetype: `application/vnd.oasis.opendocument.${mime}`,
			"meta.xml": `<office:document-meta ${NS} xmlns:dc="dc"><office:meta>${meta}</office:meta></office:document-meta>`,
			"content.xml": `<office:document-content ${NS}><office:automatic-styles><style:style/></office:automatic-styles><office:body>${body}</office:body></office:document-content>`,
		},
		{ stored: true },
	);

const odt = (): Uint8Array =>
	odf(
		"text",
		'<office:text><text:h>Atlas</text:h><text:p>Cobalt<text:s text:c="2"/>ledger</text:p><text:tracked-changes><text:changed-region><text:deletion><text:p>Walnut removed</text:p></text:deletion></text:changed-region></text:tracked-changes></office:text>',
		"<dc:title>Amber Studio notes</dc:title><meta:keyword>harbour</meta:keyword><meta:keyword>plan</meta:keyword>",
	);

describe("odf", () => {
	it("reads a text document, its properties, and never the tracked deletions", async () => {
		const r = await read(odfReader, odt(), "odt");
		expect(r.kind).toBe("odf");
		expect(r.units.map((u) => [u.n, u.label, u.text])).toEqual([
			[0, "properties", "Amber Studio notes\nharbour, plan"],
			[1, "document", "Atlas\nCobalt  ledger\n"],
		]);
		expect(allText(r)).not.toContain("Walnut");
		expect(r.meta).toMatchObject({ title: "Amber Studio notes", keywords: "harbour, plan" });
	});

	it("reads a spreadsheet: sheet names in unit 0, the displayed text of each cell", async () => {
		const body =
			'<office:spreadsheet><table:table table:name="Budget"><table:table-row><table:table-cell office:value-type="string"><text:p>Kiosk</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="12.5"><text:p>12.50</text:p></table:table-cell><table:table-cell table:number-columns-repeated="3"/><table:table-cell office:value-type="float" office:value="7"/></table:table-row></table:table><table:table table:name="Blank"/></office:spreadsheet>';
		const r = await read(odfReader, odf("spreadsheet", body), "ods");
		expect(r.units.map((u) => [u.label, u.text])).toEqual([
			["properties", "Budget\nBlank"],
			["Budget", "Kiosk\t12.50\t7"],
		]);
		expect(r.meta.count).toBe(2);
	});

	/** Sheets of rows of two cells, the second a number shown formatted, and a text box outside the cells. */
	const ledger = (sheets: Array<[name: string, rows: number]>): string =>
		"<office:spreadsheet>" +
		sheets
			.map(
				([name, rows]) =>
					`<table:table table:name="${name}"><table:shapes><draw:frame><draw:text-box><text:p>${name} box</text:p></draw:text-box></draw:frame></table:shapes>` +
					Array.from(
						{ length: rows },
						(_, i) =>
							`<table:table-row><table:table-cell office:value-type="string"><text:p>${name} entry ${i + 1} of the harbour ledger</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="${i * 3}.5"><text:p>${i * 3},50</text:p></table:table-cell></table:table-row>`,
					).join("") +
					"</table:table>",
			)
			.join("") +
		"</office:spreadsheet>";

	it("keeps no sheet text past the output cap, with the text the whole read cut at the cap gives, every sheet named", async () => {
		const bytes = odf(
			"spreadsheet",
			ledger([
				["Walnut", 900],
				["Hazel", 900],
				["Nebula", 5],
			]),
		);
		const whole = await read(odfReader, bytes, "ods");
		expect(whole.flags).toEqual([]);
		for (const [maxChars, maxUnits] of [
			[20_000, 60],
			[50_000, 1000],
			[30, 1000],
		] as const) {
			const cut = await read(odfReader, bytes, "ods", { maxOutputChars: maxChars, maxUnits });
			expect(cut.units, `${maxChars} ${maxUnits}`).toEqual(capped(whole.units, maxChars, maxUnits));
			expect(cut.flags).toEqual(["truncated"]);
			expect(cut.meta.count).toBe(3);
		}
	});

	it("counts sheets without names past the output cap too", async () => {
		const body = ledger([
			["Walnut", 900],
			["Hazel", 900],
			["Nebula", 5],
		]).replace(/ table:name="[^"]*"/g, "");
		const bytes = odf("spreadsheet", body);
		const whole = await read(odfReader, bytes, "ods");
		const cut = await read(odfReader, bytes, "ods", { maxOutputChars: 20_000, maxUnits: 60 });
		expect(whole.meta.count).toBe(3);
		expect(cut.meta.count).toBe(3);
		expect(cut.units).toEqual(capped(whole.units, 20_000, 60));
	});

	it("reads a long text document in flat pieces, with the same text", async () => {
		const paras = Array.from(
			{ length: 6000 },
			(_, i) => `<text:p><text:span>atlas ${i} </text:span><text:span>kiosk</text:span><text:tab/>moon</text:p>`,
		).join("");
		const r = await read(odfReader, odf("text", `<office:text>${paras}</office:text>`), "odt");
		const want = Array.from({ length: 6000 }, (_, i) => `atlas ${i} kiosk\tmoon\n`).join("");
		expect(
			r.units
				.filter((u) => u.label.startsWith("document"))
				.map((u) => u.text)
				.join("\n")
				.replace(/\s+/g, " "),
		).toBe(want.replace(/\s+/g, " "));
	});

	it("reads from a byte source with the same result as from its bytes, zipped or flat", async () => {
		const sheet = odf(
			"spreadsheet",
			ledger([
				["Walnut", 200],
				["Hazel", 3],
			]),
		);
		const zipped = await readBothWays(odfReader, sheet, "ods");
		expect(zipped.ranged).toEqual(zipped.whole);
		const xml = `<?xml version="1.0" encoding="UTF-8"?><office:document ${NS} office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text><text:p>Flat Walnut text</text:p></office:text></office:body></office:document>`;
		const flat = await readBothWays(odfReader, utf8(xml), "fodt");
		expect(flat.ranged).toEqual(flat.whole);
	});

	it("reads a presentation, one unit per slide", async () => {
		const page = (name: string, t: string): string =>
			`<draw:page draw:name="${name}"><draw:frame><draw:text-box><text:p>${t}</text:p></draw:text-box></draw:frame></draw:page>`;
		const body = `<office:presentation>${page("page1", "Nebula intro")}${page("page2", "Moonbridge close")}</office:presentation>`;
		const r = await read(odfReader, odf("presentation", body), "odp");
		expect(r.units.map((u) => [u.n, u.label, u.text])).toEqual([
			[1, "slide 1", "Nebula intro\n"],
			[2, "slide 2", "Moonbridge close\n"],
		]);
	});

	it("reads a flat .fodt", async () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?><office:document ${NS} office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text><text:p>Flat Walnut text</text:p></office:text></office:body></office:document>`;
		const r = await read(flatOdfReader, utf8(xml), "fodt");
		expect(r.units.map((u) => u.text)).toEqual(["Flat Walnut text\n"]);
		// The registry's one "odf" reader takes flat files too, by their extension.
		expect((await read(odfReader, utf8(xml), "FODT")).units.map((u) => u.text)).toEqual(["Flat Walnut text\n"]);
	});

	it("stops a flat file at the deadline", async () => {
		const xml = `<office:document ${NS} office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text>${"<text:p>Kiosk</text:p>".repeat(20000)}</office:text></office:body></office:document>`;
		const late = flatOdfReader.read(utf8(xml), ctx("fodt", {}, { deadline: performance.now() - 1 }));
		await expect(late).rejects.toMatchObject({ name: "ReadError", code: "timeout" });
	});

	robustness(odfReader, "odt", odt);
});

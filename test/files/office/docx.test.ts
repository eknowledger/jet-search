import { describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { docxReader } from "../../../src/files/readers/office/docx";
import { allText, makeZip, read, readBothWays } from "./helpers";
import { robustness } from "./robustness";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
const p = (t: string): string => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;

const docx = (body: string, extra: Record<string, string> = {}): Uint8Array =>
	makeZip({
		"[Content_Types].xml": "<Types/>",
		"_rels/.rels": `<Relationships><Relationship Id="r1" Type="${REL}" Target="word/document.xml"/></Relationships>`,
		"word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`,
		...extra,
	});

describe("docx: extra properties", () => {
	it("puts Company, Manager and custom text properties in unit 0, without identifiers", async () => {
		const zip = docx(p("Body"), {
			"docProps/app.xml":
				"<Properties><Company>Amber Studio</Company><Manager>Hazel</Manager><Pages>3</Pages></Properties>",
			"docProps/custom.xml":
				'<Properties xmlns:vt="v"><property name="Client"><vt:lpwstr>Moonbridge Ltd</vt:lpwstr></property><property name="Id"><vt:lpwstr>{0b5c4f1e-1234-4abc-9def-0123456789ab}</vt:lpwstr></property><property name="Rev"><vt:i4>7</vt:i4></property></Properties>',
		});
		const r = await read(docxReader, zip, "docx");
		expect(r.units[0]).toMatchObject({ n: 0, label: "properties", text: "Amber Studio\nHazel\nMoonbridge Ltd" });
	});
});

describe("docx: embedded documents", () => {
	it("reads an embedded document one level deep, never the one embedded inside it", async () => {
		const deep = docx(p("Hazel deep secret"));
		const inner = docx(p("Kiosk pasted object"), { "word/embeddings/deep.docx": deep as unknown as string });
		const outer = docx(p("Cobalt cover"), { "word/embeddings/inner.docx": inner as unknown as string });
		const r = await read(docxReader, outer, "docx");
		expect(r.units.map((u) => u.label)).toEqual(["document", "embedded inner.docx"]);
		expect(allText(r)).toContain("Kiosk pasted object");
		expect(allText(r)).not.toContain("Hazel deep secret");
	});
	it(
		"50 embedded bomb-like documents share the outer inflate cap",
		async () => {
			// each inner document inflates to about 4 MB from a few kilobytes, all of it read and none of it text
			const filler = "<w:t>x</w:t>".repeat((4 << 20) / 12);
			const bomb = docx(
				p("Walnut ") + `<mc:AlternateContent><mc:Fallback>${filler}</mc:Fallback></mc:AlternateContent>`,
			);
			const files: Record<string, string> = {};
			for (let k = 0; k < 50; k++) files[`word/embeddings/b${k}.docx`] = bomb as unknown as string;
			const outer = docx(p("Atlas cover"), files);
			const t0 = performance.now();
			const r = await read(docxReader, outer, "docx", { maxInflatedBytes: 16 << 20 });
			const names = (x: typeof r): Set<string> =>
				new Set(
					x.units
						.filter((u) => u.label.startsWith("embedded"))
						.map((u) => u.label.replace(/, part \d+$/, "")),
				);
			expect(names(r).size).toBeGreaterThanOrEqual(1);
			expect(names(r).size).toBeLessThanOrEqual(4); // about 16 MB / 4 MB, not 50 times 4 MB
			expect(performance.now() - t0).toBeLessThan(budget(5000));
			const r2 = await read(docxReader, outer, "docx");
			expect(names(r2).size).toBeLessThanOrEqual(16); // the count cap
			// two reads of 50 inner documents: the time asserted above is the check, not the runner's default limit
		},
		budget(30_000),
	);
});

describe("docx: by ranges", () => {
	it("reads from a byte source with the same result as from its bytes", async () => {
		const body = Array.from({ length: 400 }, (_, i) => p(`Hazel atlas paragraph ${i}`)).join("");
		const { whole, ranged } = await readBothWays(docxReader, docx(body), "docx");
		expect(ranged).toEqual(whole);
		expect(whole.units.length).toBeGreaterThan(1);
	});
});

describe("docx", () => {
	it("cuts pages at the page marks Word leaves", async () => {
		const body = p("Cobalt harbour") + `<w:p><w:r><w:lastRenderedPageBreak/><w:t>Amber Studio</w:t></w:r></w:p>`;
		const r = await read(docxReader, docx(body), "docx");
		expect(r.kind).toBe("docx");
		expect(r.units.map((u) => [u.n, u.label, u.text])).toEqual([
			[1, "page 1", "Cobalt harbour\n"],
			[2, "page 2", "Amber Studio\n"],
		]);
		expect(r.meta.count).toBe(2);
	});

	it("gives one document unit without page marks, cut into slices when long", async () => {
		const body = Array.from({ length: 300 }, (_, i) => p(`Paragraph ${i} about the Moonbridge ledger`)).join("");
		const r = await read(docxReader, docx(body), "docx");
		expect(r.units[0]!.label).toBe("document");
		expect(r.units[1]!.label).toBe("document, part 2");
		expect(r.units.every((u) => u.text.length <= 3000)).toBe(true);
		expect(allText(r)).toContain("Paragraph 299 about");
	});

	it("puts properties and headings in unit 0", async () => {
		const body = `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Moonbridge plan</w:t></w:r></w:p>${p("Body text")}`;
		const core = `<cp:coreProperties xmlns:cp="x" xmlns:dc="y"><dc:title>Atlas report</dc:title><dc:creator>Hazel</dc:creator></cp:coreProperties>`;
		const r = await read(docxReader, docx(body, { "docProps/core.xml": core }), "docx");
		expect(r.units[0]).toMatchObject({ n: 0, label: "properties", text: "Atlas report\nHazel\nMoonbridge plan" });
		expect(r.meta).toMatchObject({ title: "Atlas report", author: "Hazel" });
	});

	it("reads comments, footnotes, headers once, alt text and tracked insertions, never deleted text", async () => {
		const body =
			p("First page") +
			`<w:p><w:r><w:lastRenderedPageBreak/><w:t>Second page</w:t></w:r></w:p>` +
			`<w:p><w:ins><w:r><w:t>Hazel added</w:t></w:r></w:ins><w:del><w:r><w:delText>Walnut removed</w:delText></w:r></w:del></w:p>` +
			`<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="p" descr="Kiosk photo"/></wp:inline></w:drawing></w:r></w:p>`;
		const r = await read(
			docxReader,
			docx(body, {
				"word/comments.xml": `<w:comments ${W}><w:comment><w:p><w:r><w:t>Check with Nebula</w:t></w:r></w:p></w:comment></w:comments>`,
				"word/footnotes.xml": `<w:footnotes ${W}><w:footnote><w:p><w:r><w:t>Source Atlas</w:t></w:r></w:p></w:footnote></w:footnotes>`,
				"word/header1.xml": `<w:hdr ${W}>${p("Cobalt header")}</w:hdr>`,
				"word/footer1.xml": `<w:ftr ${W}>${p("Amber footer")}</w:ftr>`,
			}),
			"docx",
		);
		const text = allText(r);
		expect(r.units.map((u) => u.label)).toEqual([
			"page 1",
			"page 2",
			"footnotes",
			"comments",
			"headers and footers",
			"alt text",
		]);
		expect(text).toContain("Hazel added");
		expect(text).not.toContain("Walnut");
		expect(text).toContain("Check with Nebula");
		expect(text).toContain("Source Atlas");
		expect(text).toContain("Kiosk photo");
		expect(text.split("Cobalt header").length - 1).toBe(1);
		expect(text.split("Amber footer").length - 1).toBe(1);
	});

	it("reads by what the zip holds when the extension lies", async () => {
		const xlsxBytes = makeZip({
			"[Content_Types].xml": "<Types/>",
			"xl/workbook.xml": '<workbook><sheets><sheet name="Kiosk" r:id="rId1"/></sheets></workbook>',
		});
		const r = await read(docxReader, xlsxBytes, "docx");
		expect(r.kind).toBe("xlsx");
		expect(allText(r)).toContain("Kiosk");
	});

	robustness(docxReader, "docx", () => docx(p("Cobalt ") + p("Amber Studio and the Moonbridge harbour ledger")));
});

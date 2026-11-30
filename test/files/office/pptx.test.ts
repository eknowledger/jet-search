import { describe, expect, it } from "vitest";
import { pptxReader } from "../../../src/files/readers/office/pptx";
import { allText, makeZip, read } from "./helpers";
import { robustness } from "./robustness";

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${R}"`;
const rel = (id: string, type: string, target: string): string =>
	`<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`;
const sp = (ph: string, text: string, descr = ""): string =>
	`<p:sp><p:nvSpPr><p:cNvPr id="1" name="s"${descr ? ` descr="${descr}"` : ""}/><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ""}</p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const sld = (shapes: string, hidden = false): string =>
	`<p:sld ${NS}${hidden ? ' show="0"' : ""}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;

const deck = (): Uint8Array =>
	makeZip({
		"[Content_Types].xml": "<Types/>",
		"ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId9"/></p:sldIdLst></p:presentation>`,
		"ppt/_rels/presentation.xml.rels": `<Relationships>${rel("rId1", "slide", "slides/slide1.xml")}${rel("rId2", "slide", "slides/slide2.xml")}</Relationships>`,
		"ppt/slides/slide1.xml": sld(
			sp("title", "Moonbridge roadmap") + sp("body", "Cobalt launch", "Kiosk photo") + sp("sldNum", "99"),
		),
		"ppt/slides/_rels/slide1.xml.rels": `<Relationships>${rel("n", "notesSlide", "../notesSlides/notesSlide1.xml")}${rel("c", "chart", "../charts/chart1.xml")}${rel("d", "diagramData", "../diagrams/data1.xml")}</Relationships>`,
		"ppt/notesSlides/notesSlide1.xml": `<p:notes ${NS}><p:cSld><p:spTree>${sp("body", "Remember Walnut")}</p:spTree></p:cSld></p:notes>`,
		"ppt/charts/chart1.xml": `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Atlas revenue</a:t></a:r></a:p></c:rich></c:tx></c:title><c:ser><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>Quarter one</c:v></c:pt></c:strCache></c:strRef></c:cat></c:ser></c:chart></c:chartSpace>`,
		"ppt/diagrams/data1.xml": `<dgm:dataModel xmlns:dgm="d" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt><dgm:t><a:p><a:r><a:t>Nebula step</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>`,
		"ppt/slides/slide2.xml": sld(sp("", "Hazel backup"), true),
	});

describe("pptx", () => {
	it("gives one unit per slide with its title, notes in extra, charts and diagrams in the text", async () => {
		const r = await read(pptxReader, deck(), "pptx");
		expect(r.kind).toBe("pptx");
		expect(r.units.map((u) => [u.n, u.label])).toEqual([
			[0, "properties"],
			[1, "slide 1: Moonbridge roadmap"],
			[2, "slide 2"],
		]);
		const s1 = r.units[1]!;
		for (const w of [
			"Moonbridge roadmap",
			"Cobalt launch",
			"Kiosk photo",
			"Atlas revenue",
			"Quarter one",
			"Nebula step",
		])
			expect(s1.text).toContain(w);
		expect(s1.text).not.toContain("99");
		expect(s1.extra).toContain("Remember Walnut");
		expect(r.units[0]!.text).toBe("Moonbridge roadmap");
		expect(r.meta.count).toBe(2);
	});

	it("leaves out alt text that is only a picture's file name", async () => {
		const zip = makeZip({
			"[Content_Types].xml": "<Types/>",
			"ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
			"ppt/_rels/presentation.xml.rels": `<Relationships>${rel("rId1", "slide", "slides/slide1.xml")}</Relationships>`,
			"ppt/slides/slide1.xml": sld(
				sp("body", "Cobalt launch", "image2.png") +
					sp("", "Walnut plan", "Screenshot 2026-03-01 at 10.14.22.JPEG") +
					sp("", "Hazel", "Kiosk at night"),
			),
		});
		const text = allText(await read(pptxReader, zip, "pptx"));
		expect(text).not.toContain("image2");
		expect(text).not.toContain("Screenshot");
		expect(text).toContain("Kiosk at night");
	});

	it("reads hidden slides", async () => {
		const r = await read(pptxReader, deck(), "pptx");
		expect(allText(r)).toContain("Hazel backup");
	});

	it("reads header, footer and date texts once per file, not once per slide, and never slide numbers", async () => {
		const foot = sp("ftr", "Amber Studio confidential") + sp("dt", "March plan") + sp("sldNum", "7");
		const zip = makeZip({
			"[Content_Types].xml": "<Types/>",
			"ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>`,
			"ppt/_rels/presentation.xml.rels": `<Relationships>${rel("rId1", "slide", "slides/slide1.xml")}${rel("rId2", "slide", "slides/slide2.xml")}</Relationships>`,
			"ppt/slides/slide1.xml": sld(sp("body", "Atlas one") + foot),
			"ppt/slides/slide2.xml": sld(sp("body", "Atlas two") + foot),
			"ppt/slides/_rels/slide1.xml.rels": `<Relationships>${rel("n", "notesSlide", "../notesSlides/notesSlide1.xml")}</Relationships>`,
			"ppt/notesSlides/notesSlide1.xml": `<p:notes ${NS}><p:cSld><p:spTree>${sp("hdr", "Kiosk header")}${sp("body", "Say hello")}</p:spTree></p:cSld></p:notes>`,
		});
		const r = await read(pptxReader, zip, "pptx");
		expect(r.units.map((u) => u.label)).toEqual(["slide 1", "slide 2", "headers and footers"]);
		expect(r.units[2]!.text).toBe("Amber Studio confidential\nMarch plan\nKiosk header");
		expect(r.units[0]!.text).not.toContain("Amber");
		expect(allText(r).match(/Amber Studio/g)).toHaveLength(1);
		expect(allText(r)).not.toContain("7");
	});

	it("reads free text on masters and layouts once, without placeholder prompts, and embedded workbooks", async () => {
		const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
		const book = makeZip({
			"[Content_Types].xml": "<Types/>",
			"xl/workbook.xml": `<workbook ${X} xmlns:r="${R}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
			"xl/_rels/workbook.xml.rels": `<Relationships>${rel("rId1", "worksheet", "worksheets/sheet1.xml")}</Relationships>`,
			"xl/worksheets/sheet1.xml": `<worksheet ${X}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Walnut harbour arrivals</t></is></c></row></sheetData></worksheet>`,
		});
		const inner = makeZip({ "[Content_Types].xml": "<Types/>", "ppt/embeddings/deeper.xlsx": book });
		const master = `<p:sldMaster ${NS}><p:cSld><p:spTree>${sp("title", "Click to edit Master title style")}${sp("", "Nebula Institute")}</p:spTree></p:cSld></p:sldMaster>`;
		const layout = `<p:sldLayout ${NS}><p:cSld><p:spTree>${sp("", "Nebula Institute")}${sp("body", "Click to edit text")}</p:spTree></p:cSld></p:sldLayout>`;
		const zip = makeZip({
			"[Content_Types].xml": "<Types/>",
			"ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
			"ppt/_rels/presentation.xml.rels": `<Relationships>${rel("rId1", "slide", "slides/slide1.xml")}</Relationships>`,
			"ppt/slides/slide1.xml": sld(sp("body", "Atlas chart")),
			"ppt/slideMasters/slideMaster1.xml": master,
			"ppt/slideLayouts/slideLayout1.xml": layout,
			"ppt/handoutMasters/handoutMaster1.xml": `<p:handoutMaster ${NS}><p:cSld><p:spTree>${sp("ftr", "Kiosk handout footer")}${sp("sldNum", "4")}</p:spTree></p:cSld></p:handoutMaster>`,
			"ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx": book,
			"ppt/embeddings/broken.docx": "not a zip",
			"ppt/embeddings/nested.pptx": inner,
		});
		const r = await read(pptxReader, zip, "pptx");
		expect(r.units.map((u) => u.label)).toEqual([
			"slide 1",
			"master slides",
			"embedded Microsoft_Excel_Worksheet1.xlsx",
		]);
		expect(r.units[1]!.text).toBe("Nebula Institute\nKiosk handout footer");
		expect(r.units[2]!.text).toContain("Walnut harbour arrivals");
		expect(allText(r)).not.toContain("Click to edit");
	});

	it("reads the text of equations", async () => {
		const eq =
			'<p:sp><p:txBody><a:p><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="a14"><a14:m xmlns:a14="a14"><m:oMathPara xmlns:m="m"><m:oMath><m:r><m:t>velocity</m:t></m:r></m:oMath></m:oMathPara></a14:m></mc:Choice><mc:Fallback><a:r><a:t>image</a:t></a:r></mc:Fallback></mc:AlternateContent></a:p></p:txBody></p:sp>';
		const zip = makeZip({
			"[Content_Types].xml": "<Types/>",
			"ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
			"ppt/_rels/presentation.xml.rels": `<Relationships>${rel("rId1", "slide", "slides/slide1.xml")}</Relationships>`,
			"ppt/slides/slide1.xml": sld(eq),
		});
		const r = await read(pptxReader, zip, "pptx");
		expect(r.units[0]!.text).toBe("velocity\n");
	});

	robustness(pptxReader, "pptx", deck);
});

import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { budget } from "../../budget";
import { inflatedFor, makeBudget } from "../../../src/files/readers/common/budget";
import { useLegacyForEmbedded } from "../../../src/files/readers/office";
import { docxReader } from "../../../src/files/readers/office/docx";
import { gunzip, metafileText } from "../../../src/files/readers/office/metafile";
import { pptxReader } from "../../../src/files/readers/office/pptx";
import { stream, utf16 as utf16le, writeCfb } from "./cfb-writer";
import { allText, ctx, makeZip, read } from "./helpers";

const zeros = (n: number): number[] => Array.from({ length: n }, () => 0);
const le32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const le16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
const pad4 = (b: number[]): number[] => (b.length % 4 ? [...b, ...zeros(4 - (b.length % 4))] : b);
const rec = (type: number, body: number[]): number[] => {
	const b = pad4(body);
	return [...le32(type), ...le32(8 + b.length), ...b];
};
const w16 = (s: string): number[] => [...utf16le(s)];

/** EMR_EXTTEXTOUTW at baseline y. */
const extTextW = (s: string, y: number): number[] => {
	const head = [...zeros(16), ...le32(1), ...le32(0), ...le32(0)]; // bounds, mode, scales
	const off = 8 + head.length + 40; // EmrText is 40 bytes with its rectangle
	const emrText = [...le32(0), ...le32(y), ...le32(s.length), ...le32(off), ...le32(0), ...zeros(16), ...le32(0)];
	return rec(84, [...head, ...emrText, ...w16(s)]);
};
/** EMR_SMALLTEXTOUT with 8-bit characters and no bounds. */
const smallText = (s: string, y: number): number[] =>
	rec(108, [
		...le32(0),
		...le32(y),
		...le32(s.length),
		...le32(0x300),
		...le32(1),
		...le32(0),
		...le32(0),
		...[...s].map((c) => c.charCodeAt(0)),
	]);
/** EMR_COMMENT holding an EMF+ DrawString. */
const emfPlus = (s: string): number[] => {
	const data = [...le32(0), ...le32(0), ...le32(s.length), ...zeros(16), ...w16(s)];
	const plus = [...le16(0x401c), ...le16(0), ...le32(12 + data.length), ...le32(data.length), ...data];
	return rec(70, [...le32(4 + plus.length), ...le32(0x2b464d45), ...plus]);
};
const emf = (...records: number[][]): Uint8Array => {
	const header = zeros(80);
	header.splice(40, 4, ...le32(0x464d4520));
	return Uint8Array.from([
		...rec(1, header.slice(8)),
		...records.flat(),
		...rec(14, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
	]);
};

const wmfRec = (fn: number, params: number[]): number[] => {
	const p = params.length % 2 ? [...params, 0] : params;
	return [...le32((6 + p.length) / 2), ...le16(fn), ...p];
};
const wmf = (...records: number[][]): Uint8Array =>
	Uint8Array.from([
		...le32(0x9ac6cdd7),
		...zeros(18),
		...le16(1),
		...le16(9),
		...le16(0x300),
		...le32(0),
		...le16(0),
		...le32(0),
		...le16(0),
		...records.flat(),
		...wmfRec(0, []),
	]);
const cp1251 = (s: string): number[] =>
	[...s].map((c) => (c >= "А" && c <= "я" ? c.charCodeAt(0) - 0x410 + 0xc0 : c.charCodeAt(0)));
const font = (charset: number): number[] => wmfRec(0x02fb, [...zeros(13), charset, 0, 0, 0, 0]);
const textOut = (bytes: number[], y: number): number[] =>
	wmfRec(0x0521, [...le16(bytes.length), ...(bytes.length % 2 ? [...bytes, 0] : bytes), ...le16(y), ...le16(0)]);
const extTextOut = (bytes: number[], y: number): number[] =>
	wmfRec(0x0a32, [...le16(y), ...le16(0), ...le16(bytes.length), ...le16(0), ...bytes]);

describe("metafile text", () => {
	it("reads EMF text records and EMF+ strings, joining glyphs drawn one by one", () => {
		const pic = emf(
			extTextW("Walnut harbour", 10),
			extTextW("arrivals", 10),
			...[..."Kiosk"].map((c) => extTextW(c, 40)),
			smallText("Atlas 2024", 70),
			emfPlus("Nebula label"),
		);
		expect(metafileText(pic)).toBe("Walnut harbour arrivals\nKiosk\nAtlas 2024\nNebula label");
	});
	it("reads WMF text in the font's character set, and gzip-compressed pictures", () => {
		const pic = wmf(
			textOut(
				[..."Cobalt"].map((c) => c.charCodeAt(0)),
				5,
			),
			font(204),
			extTextOut(cp1251("Привет"), 30),
		);
		expect(metafileText(pic)).toBe("Cobalt\nПривет");
		expect(metafileText(gunzip(new Uint8Array(gzipSync(pic)), 1 << 20)!)).toBe("Cobalt\nПривет");
		expect(metafileText(new Uint8Array(gzipSync(pic)))).toBe(""); // never opens gzip itself
	});
	it("stops at records that do not fit, strings past their record, and the deadline", () => {
		const bad = emf(extTextW("Hazel", 0));
		const cut = bad.slice();
		new DataView(cut.buffer).setUint32(80 + 4, 0xfffffff0, true); // the text record claims 4 GB
		expect(metafileText(cut)).toBe("");
		const one = Uint8Array.from(rec(9, [0, 0, 0, 0]));
		const head = emf();
		const big = new Uint8Array(head.length - 20 + one.length * 300000);
		big.set(head.subarray(0, head.length - 20));
		for (let k = 0; k < 300000; k++) big.set(one, head.length - 20 + k * one.length);
		expect(() => metafileText(big, makeBudget({ ms: -1 }))).toThrow("time budget exceeded");
		const t0 = performance.now();
		expect(metafileText(big)).toBe("");
		expect(performance.now() - t0).toBeLessThan(budget(1000));
		expect(metafileText(Uint8Array.of(1, 2, 3))).toBe("");
	});
});

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${R}"`;
const deck = (extra: Record<string, Uint8Array>): Uint8Array =>
	makeZip({
		"[Content_Types].xml": "<Types/>",
		"ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
		"ppt/_rels/presentation.xml.rels": `<Relationships><Relationship Id="rId1" Type="${R}/slide" Target="slides/slide1.xml"/></Relationships>`,
		"ppt/slides/slide1.xml": `<p:sld ${NS}><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide body</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
		...extra,
	});

describe("pictures and OLE objects in Office files", () => {
	afterEach(() => useLegacyForEmbedded(false));

	it("indexes the text of EMF and WMF pictures once per distinct line", async () => {
		const pic = emf(extTextW("Moonbridge chart", 0));
		const r = await read(
			pptxReader,
			deck({
				"ppt/media/image1.emf": pic,
				"ppt/media/image2.emf": pic,
				"ppt/media/image3.wmz": new Uint8Array(
					gzipSync(
						wmf(
							textOut(
								[..."Amber"].map((c) => c.charCodeAt(0)),
								1,
							),
						),
					),
				),
			}),
			"pptx",
		);
		const u = r.units.find((x) => x.label === "text in pictures")!;
		expect(u.text).toBe("Moonbridge chart\nAmber");
		const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
		const doc = makeZip({
			"[Content_Types].xml": "<Types/>",
			"word/document.xml": `<w:document ${W}><w:body><w:p><w:r><w:t>Body</w:t></w:r></w:p></w:body></w:document>`,
			"word/media/image1.wmf": wmf(
				textOut(
					[..."Kiosk"].map((c) => c.charCodeAt(0)),
					1,
				),
			),
		});
		expect(allText(await read(docxReader, doc, "docx"))).toContain("Kiosk");
	});

	it("compressed pictures share the outer inflate cap, and gzip inside gzip is not opened", async () => {
		// each picture inflates to about 8 MB: its text, then one large comment record
		const bomb = (k: number): Uint8Array => {
			const head = emf(extTextW(`Walnut label ${k}`, 0));
			const pic = new Uint8Array(head.length + (8 << 20));
			pic.set(head.subarray(0, head.length - 20));
			new DataView(pic.buffer).setUint32(head.length - 20, 70, true);
			new DataView(pic.buffer).setUint32(head.length - 16, 8 << 20, true);
			return new Uint8Array(gzipSync(pic));
		};
		const files: Record<string, Uint8Array> = {};
		for (let k = 0; k < 40; k++) files[`ppt/media/image${k}.emz`] = bomb(k);
		files["ppt/media/nested.emz"] = new Uint8Array(gzipSync(gzipSync(Buffer.alloc(64 << 20))));
		const t0 = performance.now();
		const r = await read(pptxReader, deck(files), "pptx", { maxInflatedBytes: 24 << 20 });
		const u = r.units.find((x) => x.label === "text in pictures");
		expect(u?.text).toContain("Walnut label");
		expect((u?.text.split("\n") ?? []).length).toBeLessThanOrEqual(3); // about 24 MB / 8 MB, not 40 times 8 MB
		expect(performance.now() - t0).toBeLessThan(budget(10000));
	});

	it("caps a compressed picture by what is left after its own entry was inflated", async () => {
		// a 4 MB incompressible comment, then 8 MB of zeros: the .emz is about 4 MB and inflates to 12 MB
		const head = emf(extTextW("Atlas", 0));
		const pic = new Uint8Array(head.length + (12 << 20));
		pic.set(head.subarray(0, head.length - 20));
		const dv = new DataView(pic.buffer);
		dv.setUint32(head.length - 20, 70, true);
		dv.setUint32(head.length - 16, 12 << 20, true);
		let x = 7;
		for (let i = head.length; i < head.length + (4 << 20); i++)
			pic[i] = (x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 24;
		const emz = new Uint8Array(gzipSync(pic));
		const c = ctx("pptx", { maxInflatedBytes: 6 << 20 });
		await pptxReader.read(deck({ "ppt/media/big.emz": emz }), c);
		expect(inflatedFor(c).used).toBeLessThanOrEqual((6 << 20) + (1 << 18));
	});

	it("three levels of nesting, each with bombs, stay under the file's one inflate cap", async () => {
		const bombPic = (): Uint8Array => {
			const head = emf(extTextW("Hazel", 0));
			const pic = new Uint8Array(head.length + (8 << 20));
			pic.set(head.subarray(0, head.length - 20));
			new DataView(pic.buffer).setUint32(head.length - 20, 70, true);
			new DataView(pic.buffer).setUint32(head.length - 16, 8 << 20, true);
			return new Uint8Array(gzipSync(pic));
		};
		const pics = (): Record<string, Uint8Array> => {
			const f: Record<string, Uint8Array> = {};
			for (let k = 0; k < 5; k++) f[`ppt/media/b${k}.emz`] = bombPic();
			return f;
		};
		const level3 = deck(pics());
		const level2 = deck({ ...pics(), "ppt/embeddings/inner.pptx": level3 });
		const files: Record<string, Uint8Array> = pics();
		for (let k = 0; k < 3; k++) files[`ppt/embeddings/l2_${k}.pptx`] = level2;
		const level1 = deck(files);
		const c = ctx("pptx", { maxInflatedBytes: 24 << 20 });
		const t0 = performance.now();
		await pptxReader.read(level1, c);
		expect(inflatedFor(c).used).toBeGreaterThan(8 << 20); // bombs were opened
		expect(inflatedFor(c).used).toBeLessThanOrEqual((24 << 20) + (1 << 20));
		expect(performance.now() - t0).toBeLessThan(budget(15000));
	});

	it("reads an OLE object that wraps a modern Office file, and legacy ones only when they are turned on", async () => {
		const inner = deck({});
		const pkg = writeCfb([stream("Package", inner)]);
		const legacy = writeCfb([stream("WordDocument", new Uint8Array(1024))]);
		const zip = deck({ "ppt/embeddings/oleObject1.bin": pkg, "ppt/embeddings/oleObject2.bin": legacy });
		const r = await read(pptxReader, zip, "pptx");
		expect(r.units.map((u) => u.label)).toContain("embedded oleObject1.bin");
		expect(r.units.map((u) => u.label)).not.toContain("embedded oleObject2.bin");
		useLegacyForEmbedded(true);
		// the legacy reader now gets the object; this one is not a valid Word file, so it is skipped quietly
		const r2 = await read(pptxReader, zip, "pptx");
		expect(r2.units.map((u) => u.label)).toContain("embedded oleObject1.bin");
	});
});

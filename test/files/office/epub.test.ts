import { describe, expect, it } from "vitest";
import { epubReader } from "../../../src/files/readers/office/epub";
import { makeZip, read } from "./helpers";
import { robustness } from "./robustness";

const xhtml = (body: string): string =>
	`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body>${body}</body></html>`;

const book = (ch1 = "<p>Cobalt sails at dawn.</p>"): Uint8Array =>
	makeZip({
		mimetype: "application/epub+zip",
		"META-INF/container.xml":
			'<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
		"OEBPS/content.opf":
			'<package><metadata><dc:title>Atlas Voyage</dc:title><dc:creator>Hazel</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch%201.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/><item id="img" href="i.png" media-type="image/png"/></manifest><spine><itemref idref="c1"/><itemref idref="img"/><itemref idref="c2"/></spine></package>',
		"OEBPS/nav.xhtml": xhtml('<nav><ol><li><a href="ch%201.xhtml#s">Departure</a></li></ol></nav>'),
		"OEBPS/ch 1.xhtml": xhtml(ch1),
		"OEBPS/ch2.xhtml": xhtml('<h1>Return home</h1><p>Moonbridge at night.</p><img src="x.png" alt="Kiosk sign"/>'),
	});

describe("epub", () => {
	it("gives one unit per chapter labelled from the table of contents or the first heading", async () => {
		const r = await read(epubReader, book(), "epub");
		expect(r.kind).toBe("epub");
		expect(r.units.map((u) => [u.n, u.label])).toEqual([
			[0, "properties"],
			[1, "chapter 1: Departure"],
			[2, "chapter 2: Return home"],
		]);
		// properties, headings, then the table of contents entries the headings lack
		expect(r.units[0]!.text).toBe("Atlas Voyage\nHazel\nReturn home\nDeparture");
		expect(r.units[2]!.text).toContain("Moonbridge at night.");
		expect(r.units[2]!.text).not.toContain("Kiosk sign"); // alt text of images is not read in books
		expect(r.meta).toMatchObject({ title: "Atlas Voyage", author: "Hazel", language: "en" });
	});

	it("reads a container and a package whose elements carry a namespace prefix", async () => {
		const zip = makeZip({
			mimetype: "application/epub+zip",
			"META-INF/container.xml":
				'<ns0:container xmlns:ns0="urn:oasis:names:tc:opendocument:xmlns:container"><ns0:rootfiles><ns0:rootfile full-path="b/content.opf"/></ns0:rootfiles></ns0:container>',
			"b/content.opf":
				'<opf:package xmlns:opf="http://www.idpf.org/2007/opf"><opf:manifest><opf:item id="c" href="c.html" media-type="application/xhtml+xml"/></opf:manifest><opf:spine><opf:itemref idref="c"/></opf:spine></opf:package>',
			"b/c.html": xhtml("<p>Walnut grove chapter</p>"),
		});
		const r = await read(epubReader, zip, "epub");
		expect(r.units.map((u) => u.text)).toEqual(["Walnut grove chapter\n"]);
	});

	it("cuts a long chapter into slices", async () => {
		const long = Array.from({ length: 200 }, (_, i) => `<p>Paragraph ${i} of the Walnut chronicle.</p>`).join("");
		const r = await read(epubReader, book(long), "epub");
		expect(r.units[1]!.label).toBe("chapter 1: Departure");
		expect(r.units[2]!.label).toBe("chapter 1: Departure, part 2");
	});

	robustness(epubReader, "epub", () => book());
});

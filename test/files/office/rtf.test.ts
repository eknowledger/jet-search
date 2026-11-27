import { describe, expect, it } from "vitest";
import { rtfReader, rtfToText } from "../../../src/files/readers/office/rtf";
import { ReadError } from "../../../src/files/readers/types";
import { allText, ctx, read, utf8 } from "./helpers";
import { encodeLegacy } from "./legacy-bytes";

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => "\\'" + b.toString(16).padStart(2, "0")).join("");

describe("rtf", () => {
	it("decodes escaped bytes in the code page of the font", () => {
		const ru = hex(encodeLegacy("Привет", "windows-1251"));
		const src = `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\froman Times;}{\\f1\\fcharset204 Arial Cyr;}}
{\\f0 Caf\\'e9 Moonbridge}\\par {\\f1 ${ru} Atlas}\\par}`;
		expect(rtfToText(utf8(src))).toBe("Café Moonbridge\nПривет Atlas\n");
	});
	it("reads \\u characters and skips the \\uc fallback bytes", () => {
		expect(rtfToText(utf8("{\\rtf1\\uc1 Kiosk \\u8364? and \\u-3913? end}"))).toBe("Kiosk € and \uf0b7 end");
		expect(rtfToText(utf8("{\\rtf1\\uc2 x\\u1046\\'3f\\'3fy}"))).toBe("xЖy");
	});
	it("skips the font table, pictures, headers and starred destinations, keeps shape text", () => {
		const src =
			"{\\rtf1{\\fonttbl{\\f0 Hidden Font;}}{\\colortbl;\\red0\\green0\\blue0;}{\\header Walnut Header}" +
			"{\\pict\\pngblip 89504e47}{\\*\\generator Nebula Writer;}{\\*\\shpinst{\\shptxt Box text}}Body Hazel\\par}";
		const t = rtfToText(utf8(src))!;
		expect(t).toContain("Body Hazel");
		expect(t).toContain("Box text");
		for (const w of ["Hidden", "Walnut", "89504e47", "Nebula"]) expect(t).not.toContain(w);
	});
	it("returns null for bytes that are not RTF, and the reader throws a ReadError", async () => {
		expect(rtfToText(utf8("plain"))).toBeNull();
		await expect((async () => rtfReader.read(utf8("plain text"), ctx("rtf")))()).rejects.toBeInstanceOf(ReadError);
		expect(rtfReader.sniff!(utf8("{\\rtf1"))).toBe(true);
	});
	it("slices a long document and flags truncation at the output cap", async () => {
		const body = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} of the Amber Studio report.\\par`).join(
			"\n",
		);
		const r = await read(rtfReader, utf8(`{\\rtf1 ${body}}`), "rtf");
		expect(r.units.length).toBeGreaterThan(3);
		expect(r.units[1]!.label).toBe("document, part 2");
		expect(allText(r)).toContain("Paragraph 399");
		const t = await read(rtfReader, utf8(`{\\rtf1 ${body}}`), "rtf", { maxOutputChars: 1000 });
		expect(t.flags).toContain("truncated");
	});
});

import { describe, expect, it } from "vitest";
import { openWay } from "../../src/files/ui/open";

describe("how a file found by Files opens", () => {
	it("Obsidian's own views first", () => {
		for (const p of ["a.pdf", "b.PNG", "c.canvas", "d.mp4", "Notes/e.md"]) expect(openWay(p), p).toBe("view");
	});

	it("the system's app only for document types the readers index", () => {
		for (const p of [
			"a.docx",
			"b.XLSX",
			"c.pptx",
			"d.odt",
			"e.epub",
			"f.rtf",
			"g.eml",
			"h.csv",
			"i.txt",
			"j.Pages",
		])
			expect(openWay(p), p).toBe("system");
	});

	it("never anything that can run: scripts, programs, web pages, a disguised second extension", () => {
		for (const p of [
			"run.command",
			"x.sh",
			"x.bat",
			"x.ps1",
			"x.js",
			"x.vbs",
			"x.app",
			"x.exe",
			"x.html",
			"x.htm",
			"x.py",
			"x.jar",
			"x.pdf.command",
			"x.docx.exe",
			"x.PDF.SH",
			"Makefile",
			".hidden",
		])
			expect(openWay(p), p).toBe("reveal");
	});
});

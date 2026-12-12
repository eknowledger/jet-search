import { describe, expect, it } from "vitest";
import { badgeOf, kindKeeps, kindOf, moreLabel, parseExt, parseKind, unitLabel } from "../../src/files/ui/kinds";
import { filterLabel, filterText, findFilters, passes, validFilter } from "../../src/filters/filter";

const facts = (path: string) => ({
	path,
	props: {},
	tags: [],
	links: {},
	mtime: 0,
	ctime: 0,
	outgoing: [],
});

describe("file kinds", () => {
	it("a kind by extension; notes are md; anything else the readers take is text and code", () => {
		expect(kindOf("Finance/2025 Tax Return.pdf")).toBe("pdf");
		expect(kindOf("a/Letter.DOCX")).toBe("word");
		expect(kindOf("Budget.xlsx")).toBe("sheet");
		expect(kindOf("Board.pptx")).toBe("slides");
		expect(kindOf("Novel.epub")).toBe("ebook");
		expect(kindOf("IMG_4821.jpeg")).toBe("image");
		expect(kindOf("Plan.canvas")).toBe("canvas");
		expect(kindOf("Inbox/offer.eml")).toBe("mail");
		expect(kindOf("src/main.ts")).toBe("text");
		expect(kindOf("Daily/2026-01-01.md")).toBe("note");
		expect(kindOf("Makefile")).toBe("text");
	});

	it("the macro-enabled, template, show and flat variants of an Office file are its kind, not text", () => {
		for (const e of ["docm", "dotx", "dotm", "dot", "ott", "fodt"]) expect(kindOf(`a.${e}`)).toBe("word");
		for (const e of ["xlsm", "xltx", "xltm", "xlt", "ots", "fods"]) expect(kindOf(`a.${e}`)).toBe("sheet");
		for (const e of ["pptm", "ppsx", "ppsm", "potx", "potm", "pps", "pot", "otp", "fodp"])
			expect(kindOf(`a.${e}`)).toBe("slides");
		for (const e of ["azw", "prc"]) expect(kindOf(`a.${e}`)).toBe("ebook");
		expect(kindOf("a.excalidrawlib")).toBe("canvas");
		expect(kindOf("a.mbx")).toBe("mail");
	});

	it("kind:files keeps every file but notes; one kind keeps its own", () => {
		expect(kindKeeps("files", "a.pdf")).toBe(true);
		expect(kindKeeps("files", "a.md")).toBe(false);
		expect(kindKeeps("pdf", "a.pdf")).toBe(true);
		expect(kindKeeps("pdf", "a.docx")).toBe(false);
		expect(kindKeeps("note", "a.md")).toBe(true);
	});

	it("kind: and ext: values as typed", () => {
		expect(parseKind("files")).toBe("files");
		expect(parseKind("PDFs")).toBe("pdf");
		expect(parseKind("sheets")).toBe("sheet");
		expect(parseKind("slides")).toBe("slides");
		expect(parseKind("notes")).toBe("note");
		expect(parseKind("weather")).toBeNull();
		expect(parseExt(".docx")).toBe("docx");
		expect(parseExt("DOCX")).toBe("docx");
		expect(parseExt("a b")).toBeNull();
	});

	it("badges and where a hit is", () => {
		expect(badgeOf("a.pdf")).toBe("PDF");
		expect(badgeOf("IMG_1.png")).toBe("Image");
		expect(unitLabel("a.pdf", 37, 214)).toBe("page 37 of 214");
		expect(unitLabel("a.pdf", 1, 1)).toBe("page 1");
		expect(unitLabel("a.pdf", 0, 12)).toBe("name only");
		expect(unitLabel("a.pdf", 0, 12, "", true)).toBe("properties");
		expect(unitLabel("b.xlsx", 2, 3, "sheet Plan · rows 1–24")).toBe("sheet Plan · rows 1–24");
		expect(unitLabel("c.pptx", 7, 20)).toBe("slide 7");
		expect(unitLabel("d.txt", 2, 4, "lines 40–80")).toBe("lines 40–80");
		expect(moreLabel("a.pdf", 2)).toBe("+2 more pages");
		expect(moreLabel("a.pptx", 1)).toBe("+1 more slide");
	});
});

describe("kind: and ext: filters", () => {
	const known = () => false;

	it("are chips once finished, whatever the vault's properties", () => {
		const f = findFilters("budget kind:files ext:docx ", known);
		expect(f.map((x) => x.filter)).toEqual([
			{ kind: "kind", value: "files" },
			{ kind: "ext", value: "docx" },
		]);
		expect(f.every((x) => x.complete)).toBe(true);
		expect(filterLabel({ kind: "kind", value: "files" })).toEqual(["kind", "files"]);
		expect(filterText({ kind: "kind", value: "pdf" })).toBe("kind:pdf");
		expect(filterText({ kind: "ext", value: "docx" })).toBe("ext:docx");
	});

	it("a value that is not a kind stays text, or a property when notes use the key", () => {
		expect(findFilters("kind:weather ", known)).toEqual([]);
		expect(findFilters("kind:weather ", (k) => k === "kind")[0]?.filter).toEqual({
			kind: "prop",
			key: "kind",
			value: "weather",
		});
	});

	it("keeps notes only for kind:note and ext:md", () => {
		const n = facts("a.md");
		expect(passes({ kind: "kind", value: "note" }, n, 0)).toBe(true);
		expect(passes({ kind: "kind", value: "files" }, n, 0)).toBe(false);
		expect(passes({ kind: "kind", value: "pdf" }, n, 0)).toBe(false);
		expect(passes({ kind: "ext", value: "md" }, n, 0)).toBe(true);
		expect(passes({ kind: "ext", value: "pdf" }, n, 0)).toBe(false);
	});

	it("a saved one is valid only with a known value", () => {
		expect(validFilter({ kind: "kind", value: "pdf" })).toBe(true);
		expect(validFilter({ kind: "kind", value: "weather" })).toBe(false);
		expect(validFilter({ kind: "ext", value: "docx" })).toBe(true);
		expect(validFilter({ kind: "ext", value: "a b" })).toBe(false);
	});
});

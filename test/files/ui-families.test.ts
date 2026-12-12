import { describe, expect, it } from "vitest";
import { FILE_EXTENSIONS, LEGACY_EXTENSIONS } from "../../src/files/readers/exts";
import { defaultRegistry } from "../../src/files/readers/registry";
import { FAMILIES, familyOf, TEXT_EXTS, wantedExt } from "../../src/files/ui/families";

describe("file type families", () => {
	it("put every extension a reader takes in one family, by the reader's kind", () => {
		const reg = defaultRegistry({ legacy: true });
		const family: Record<string, string> = {
			pdf: "pdf",
			docx: "office",
			xlsx: "office",
			pptx: "office",
			odf: "office",
			epub: "ebook",
			fb2: "ebook",
			rtf: "ebook",
			html: "ebook",
			canvas: "canvas",
			excalidraw: "canvas",
			ipynb: "canvas",
			eml: "mail",
			mbox: "mail",
			subtitles: "mail",
		};
		for (const e of [...FILE_EXTENSIONS, ...LEGACY_EXTENSIONS]) {
			const id = reg.forFile(e)?.id ?? "?";
			const want = LEGACY_EXTENSIONS.has(e) ? "legacy" : (family[id] ?? "text");
			expect(familyOf(e), `${e} (${id})`).toBe(want);
		}
		expect(FAMILIES.flatMap((f) => f.exts).length).toBe(new Set(FAMILIES.flatMap((f) => f.exts)).size);
		expect(TEXT_EXTS).not.toContain("docm");
	});

	it("reads the older formats only with their switch on", () => {
		expect(wantedExt("doc", { families: {}, textExts: null })).toBe(false);
		expect(wantedExt("msg", { families: { legacy: true }, textExts: null })).toBe(true);
		expect(wantedExt("pptm", { families: { office: false }, textExts: null })).toBe(false);
		expect(wantedExt("pptm", { families: {}, textExts: null })).toBe(true);
	});
});

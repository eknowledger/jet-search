import { App, TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import { openFileAt, openTarget, pageSubpath } from "../../src/files/open";

describe("open a file at the hit's page", () => {
	it("gives PDFs a page subpath and every other kind none", () => {
		expect(pageSubpath("pdf", 37)).toBe("#page=37");
		expect(pageSubpath("pdf", 0)).toBeUndefined();
		expect(pageSubpath("docx", 4)).toBeUndefined();
		expect(openTarget("Papers/atlas report.pdf", "pdf", 3)).toBe("Papers/atlas report.pdf#page=3");
		expect(openTarget("Docs/plan.txt", "text", 3)).toBe("Docs/plan.txt");
	});

	it("opens the file in a leaf with the page as its state", async () => {
		const app = new App();
		app.vault.files.set("Papers/atlas.pdf", new TFile("Papers/atlas.pdf"));
		app.vault.files.set("Docs/plan.txt", new TFile("Docs/plan.txt"));
		const opened: Array<[string, unknown, unknown]> = [];
		(app.workspace as unknown as { getLeaf: (how: unknown) => unknown }).getLeaf = (how: unknown) => ({
			openFile: (f: TFile, state?: unknown) => (opened.push([f.path, state, how]), Promise.resolve()),
		});
		expect(await openFileAt(app as never, "Papers/atlas.pdf", "pdf", 12, "tab")).toBe(true);
		expect(await openFileAt(app as never, "Docs/plan.txt", "text", 2)).toBe(true);
		expect(await openFileAt(app as never, "Gone.pdf", "pdf", 1)).toBe(false);
		expect(opened).toEqual([
			["Papers/atlas.pdf", { eState: { subpath: "#page=12" } }, "tab"],
			["Docs/plan.txt", undefined, false],
		]);
	});
});

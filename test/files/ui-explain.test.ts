import { afterEach, describe, expect, it } from "vitest";
import { fileLines, listedView, missingView } from "../../src/files/ui/explain-file";
import { ExplainPane } from "../../src/modal/explain-pane";
import type { Explained } from "../../src/explain/explainer";

describe("Explain, for a file", () => {
	it("a listed file: its rank, its words on its best page, the other pages, its scores", () => {
		const v = listedView({
			path: "Finance/2025 Tax Return.pdf",
			rank: 3,
			of: 3,
			words: 3,
			matched: 3,
			pages: 12,
			score: 0.94,
			top: { score: 1, unit: 1 },
			units: [
				{ n: 3, score: 0.91 },
				{ n: 7, score: 0.4 },
				{ n: 9, score: 0.3 },
			],
		});
		expect(v.head).toBe("Ranked 3rd: all three words are on page 3");
		expect(v.detail).toBe("Pages 7 and 9 hold some of them.");
		expect(v.tables.map((t) => t.title)).toEqual(["How it was read", "Why this rank"]);
		expect(v.tables[1]?.rows.map((r) => r.map((c) => c.text))).toEqual([
			["Best page (3)", "0.91"],
			["Other pages with the words", "2"],
			["Together", "0.94"],
		]);
		expect(v.setup).toEqual([
			["Look in", "Notes and files"],
			["By", "Words"],
			["Word forms", "Notes only"],
		]);
		// The report has counts, never the file's name.
		expect(fileLines(v).join("\n")).not.toContain("Tax Return");
	});

	it("a missing file: why, in words, and what can be done", () => {
		const big = missingView("Resources/Manuals.pdf", { state: "skipped", code: "size", size: 612e6 }, null, 200);
		expect(big.view.head).toBe("Manuals.pdf is not searchable");
		expect(big.view.detail).toBe("It is over the size limit (200 MB). Its name is searchable.");
		expect(big.actions.map((a) => a.label)).toEqual(["Never index", "Index anyway"]);
		const left = missingView(
			"Resources/Manuals.pdf",
			{ state: "indexed", size: 1 },
			{ path: "Resources/Manuals.pdf", at: 0 },
			200,
		);
		expect(left.view.head).toBe("Manuals.pdf is never indexed");
		expect(left.actions).toEqual([{ id: "again", label: "Search again", cta: true }]);
		expect(missingView("a.docx", { state: "failed", code: "encrypted", size: 1 }, null, 200).view.detail).toBe(
			"Password protected. Its name is searchable.",
		);
	});
});

describe("the pane, for a file", () => {
	afterEach(() => document.body.replaceChildren());

	it("names the tab This file, offers A file I expected, and draws the file's own buttons", async () => {
		const acted: string[] = [];
		const m = missingView("Manuals.pdf", { state: "skipped", code: "size", size: 612e6 }, null, 200);
		const result: Explained = {
			search: { tone: "ok", head: "s", detail: null, tables: [], notes: [], setup: [] },
			note: { ...m.view, actions: m.actions },
			lines: () => [],
		};
		const pane = new ExplainPane(document.body, {
			explain: async () => result,
			find: () => [],
			keep: () => {},
			support: () => {},
			back: () => {},
			act: async (id, path) => void acted.push(`${id} ${path}`),
			files: () => true,
		});
		pane.open({ path: "Manuals.pdf", name: "Manuals" }, "words", false);
		await new Promise((r) => setTimeout(r, 5));
		expect([...document.querySelectorAll(".jet-ex-tab")].map((t) => t.textContent)).toEqual([
			"This file",
			"The search",
			"A file I expected",
		]);
		const buttons = [...document.querySelectorAll<HTMLButtonElement>(".jet-ex-bar button")];
		expect(buttons.map((b) => b.textContent)).toEqual(["Never index", "Index anyway", "Report issue"]);
		expect(buttons[1]?.classList.contains("mod-cta")).toBe(true);
		buttons[1]?.click();
		await new Promise((r) => setTimeout(r, 0));
		expect(acted).toEqual(["anyway Manuals.pdf"]);
		pane.close();
	});
});

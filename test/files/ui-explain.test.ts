import { afterEach, describe, expect, it } from "vitest";
import { fileLines, filteredView, listedView, missingView } from "../../src/files/ui/explain-file";
import type { Context } from "../../src/explain/view";
import { ExplainPane } from "../../src/modal/explain-pane";
import type { Explained } from "../../src/explain/explainer";

describe("Explain, for a file", () => {
	it("a file listed by filters alone: they keep it, in the scope chosen, and the order it is listed in", () => {
		const c: Context = {
			text: "",
			mode: "words",
			scoped: true,
			scopeNames: ["Walnut"],
			filters: 2,
			filterItems: [
				{ text: "kind pdf", hidden: "kind pdf" },
				{ text: "path Walnut", hidden: "path" },
			],
			titleOnly: false,
			sort: "Created: newest first",
			byRelevance: false,
			limit: 50,
			building: null,
		};
		const v = filteredView(c);
		expect(v).toMatchObject({
			tone: "ok",
			head: "Listed: it is in Walnut, and these filters keep it.",
			detail: "No word typed: listed in the order you chose, Created: newest first.",
			notes: [],
			tables: [],
		});
		expect(fileLines(v)).toEqual(["file: listed"]);
		// Title only alone is no filter that keeps a file: what Title only says of a note listed with it.
		const title = filteredView({
			...c,
			scoped: false,
			scopeNames: [],
			filters: 1,
			filterItems: [],
			titleOnly: true,
		});
		expect(title.head).toBe("Title only is on: only note names are searched.");
		expect(title.head).not.toContain("filters keep");
	});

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
		expect(v.tables[0]?.rows.map((r) => r[0]?.text)).toEqual(["Text", "Rank"]);
		expect(v.tables[1]?.rows.map((r) => r.map((c) => c.text))).toEqual([
			["Best page (3)", "0.91"],
			["Other pages with the words", "2"],
			["Together", "0.94"],
		]);
		expect(v.setup).toEqual([
			["Look in", "Notes and files"],
			["By", "Words"],
			["Word forms", "Notes and files"],
		]);
		// With the time it was read: a "Last read" row.
		const read = listedView({
			path: "a.pdf",
			rank: 1,
			of: 1,
			words: 1,
			matched: 1,
			pages: 2,
			score: 1,
			top: { score: 1, unit: 1 },
			units: [{ n: 1, score: 1 }],
			readAt: Date.UTC(2026, 2, 3, 10, 12),
		});
		expect(read.tables[0]?.rows.map((r) => r[0]?.text)).toEqual(["Text", "Last read", "Rank"]);
		expect(read.tables[0]?.rows[1]?.[1]?.text).toMatch(/Mar/);
		// The report has counts, never the file's name.
		expect(fileLines(v).join("\n")).not.toContain("Tax Return");
	});

	it("a file found by its author only says so, not by its name", () => {
		const base = {
			path: "Library/Atlas.pdf",
			rank: 1,
			of: 9,
			words: 1,
			matched: 1,
			pages: 24,
			score: 2,
			top: { score: 2, unit: 1 },
		};
		expect(listedView({ ...base, units: [{ n: 0, score: 5, props: true }] }).head).toBe(
			"Ranked 1st: the word is in its properties (author, subject or keywords)",
		);
		expect(listedView({ ...base, units: [{ n: 0, score: 5 }] }).head).toBe("Ranked 1st: the word is in its name");
	});

	it("a file found by meaning: its rank, its closest page and block, what the search scored, no words", () => {
		const v = listedView({
			path: "Home/Flat/Documents/Tenancy handbook.pdf",
			rank: 3,
			of: 50,
			words: 4,
			matched: 0,
			pages: 214,
			score: 1.2,
			top: { score: 2, unit: 1 },
			units: [{ n: 37, score: 0.61 }],
			meaning: {
				by: "meaning",
				closeness: 0.61,
				page: 37,
				block: 1,
				ofBlocks: 3,
				meaningZ: 2.1,
				wordsZ: -0.2,
				fused: 1.9,
			},
			info: {
				used: true,
				model: "potion-base-8M",
				dims: 128,
				files: 4800,
				waiting: 8,
				pages: 118_900,
				allPages: 119_036,
				blocks: 381_000,
				scanMs: 30,
				lastCloseness: 0.48,
				words: "deposit back",
			},
		});
		expect(v.head).toBe("Ranked 3 of 50, close in meaning");
		expect(v.detail).toBe("Best page 37 of 214, block 2 of 3. Closeness 0.61; the last listed is 0.48.");
		expect(v.tables.map((t) => t.title)).toEqual(["How it was found"]);
		expect(v.tables[0]?.rows.map((r) => r.map((c) => c.text))).toEqual([
			["Searched", "By meaning, files included"],
			["Pages with a meaning", "118,900 of 119,036"],
			["Blocks scored", "381,000"],
			["Words", "None of the question's words is on this page"],
			["Model", "potion-base-8M"],
		]);
		expect(v.setup).toEqual([
			["Look in", "Notes and files"],
			["By", "Meaning"],
			["Files by meaning", "On"],
		]);
		// The report has counts, never the file's name.
		expect(fileLines(v).join("\n")).not.toContain("Tenancy");
	});

	it("a file found by words in a search that went by meaning too says how the search was set", () => {
		const v = listedView({
			path: "a.pdf",
			rank: 1,
			of: 2,
			words: 1,
			matched: 1,
			pages: 2,
			score: 1,
			top: { score: 1, unit: 1 },
			units: [{ n: 1, score: 1 }],
			meaning: { by: "both", closeness: 0.5, page: 1, block: 0, ofBlocks: 1, meaningZ: 1, wordsZ: 1, fused: 2 },
			info: {
				used: true,
				model: "potion-base-8M",
				dims: 128,
				files: 2,
				waiting: 0,
				pages: 4,
				allPages: 4,
				blocks: 6,
				scanMs: 1,
				lastCloseness: 0.3,
				words: "deposit",
			},
		});
		expect(v.head).toBe("Ranked 1st: the word is on page 1");
		expect(v.setup).toEqual([
			["Look in", "Notes and files"],
			["By", "Words and meaning"],
			["Files by meaning", "On"],
		]);
	});

	it("a missing file: why, in words, and what can be done", () => {
		const big = missingView("Resources/Manuals.pdf", { state: "skipped", code: "size", size: 612e6 }, null, 200);
		expect(big.view.head).toBe("Manuals.pdf is not searchable");
		expect(big.view.detail).toBe("It is over the size limit (200 MB). Its name is searchable.");
		expect(big.actions.map((a) => a.label)).toEqual(["Never index", "Index anyway"]);
		// Over what Jet can read at all: Index anyway could not help, so it is not offered.
		const huge = missingView("Mail/Archive.mbox", { state: "skipped", code: "size", size: 3.4e9 }, null, 200);
		expect(huge.view.detail).toBe("It is over 2 GB, the most Jet reads. Its name is searchable.");
		expect(huge.actions).toEqual([{ id: "never", label: "Never index", cta: true }]);
		// 2,000 MB is still read; one byte more is not. With the setting at 2 GB, the same.
		const MB = 1024 * 1024;
		const at = (size: number, maxMB: number) =>
			missingView("Mail/Archive.mbox", { state: "skipped", code: "size", size }, null, maxMB);
		expect(at(2000 * MB, 200).actions.map((a) => a.label)).toEqual(["Never index", "Index anyway"]);
		expect(at(2000 * MB + 1, 200).actions.map((a) => a.label)).toEqual(["Never index"]);
		expect(at(2000 * MB + 1, 2000).view.detail).toBe(
			"It is over 2 GB, the most Jet reads. Its name is searchable.",
		);
		// A slow file is offered Retry (a longer time); one over a limit nothing lifts only Never index.
		const slow = missingView("Hazel/Field notes.pdf", { state: "skipped", code: "timeout", size: 48e6 }, null, 200);
		expect(slow.view.detail).toBe("Reading it took too long. Its name is searchable.");
		expect(slow.actions).toEqual([
			{ id: "never", label: "Never index" },
			{ id: "retry", label: "Retry", cta: true },
		]);
		const pages = missingView(
			"Nebula/Catalogue.pdf",
			{ state: "skipped", code: "over-limit", size: 96e6 },
			null,
			200,
		);
		expect(pages.view.detail).toBe(
			"It holds more than Jet reads of one file, such as over 6,000 pages or 512 MB unzipped. Its name is searchable.",
		);
		expect(pages.actions).toEqual([{ id: "never", label: "Never index", cta: true }]);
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

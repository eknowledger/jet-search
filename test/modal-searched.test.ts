import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { App, Menu } from "obsidian";
import type { SearchedPart } from "../src/corrected";
import { normalizeData } from "../src/data";
import { pinsHost } from "../src/pins/host-pins";
import { PinKeeper } from "../src/pins/keeper";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { withSearched } from "../src/modal/searched";

const item = (path: string, mtime: number): Entry =>
	({
		type: "item",
		path,
		title: path.replace(/\.md$/, ""),
		titleRanges: [],
		crumb: "",
		meta: "",
		icon: "file-text",
		mtime,
	}) as Entry;

const KITCHEN: SearchedPart[] = [{ text: "kitchen", fix: true }, { text: " tiles" }];

/**
 * A host that lists two sections; with a typo in the text, the first header holds the search's corrections and
 * every row holds kitchen.
 */
const host = (): ModalHost => ({
	placeholder: "Search notes…",
	list: (text, paint) => {
		const typo = text.startsWith("b");
		const fixes = typo ? { fixes: ["kitchen"] } : {};
		const corrected = { text, fixes: [{ word: text.split(" ")[0] ?? "", to: ["kitchen"] }] };
		paint([
			{ type: "header", label: "Titles", count: 1, ...(typo ? { corrected } : {}) },
			{ ...item("Floor tiles.md", 2), ...fixes } as Entry,
			{ type: "header", label: "In text", count: 2 },
			{ ...item("Budget.md", 3), ...fixes } as Entry,
			{ ...item("Kitchen.md", 1), ...fixes } as Entry,
		]);
	},
	open: () => {},
	hints: () => [["↵", "Open"]],
	closed: () => {},
	previewOn: () => false,
	setPreviewOn: () => {},
	copyLink: () => {},
	insertLink: () => {},
	create: () => {},
});

const type = (m: JetModal, text: string) => {
	m.inputEl.value = text;
	m.inputEl.setSelectionRange(text.length, text.length);
	m.inputEl.dispatchEvent(new Event("input"));
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const rows = () => [...document.querySelectorAll(".jet-h, .jet-row")].map((r) => r.textContent);

describe("the Searched for line on the first header", () => {
	afterEach(() => document.body.replaceChildren());

	it("is muted, its words in normal text, and no row moves when it comes or goes", () => {
		const m = new JetModal(new App() as never, host());
		m.open();
		type(m, "kitchen tiles");
		const before = rows().length;
		expect($(".jet-hfix")).toBeNull();
		type(m, "bitchen tiles");
		expect($(".jet-hfix")?.textContent).toBe("· Searched for kitchen tiles");
		expect([...document.querySelectorAll(".jet-hfix-w")].map((w) => w.textContent)).toEqual(["kitchen"]);
		expect($(".jet-hfix")?.closest(".jet-h")?.textContent).toContain("Titles");
		expect(rows().length).toBe(before);
		type(m, "kitchen tiles");
		expect($(".jet-hfix")).toBeNull();
		expect(rows().length).toBe(before);
	});

	it("stays on the first header in another order, before the sort control and the count", () => {
		const m = new JetModal(new App() as never, host());
		m.open();
		type(m, "bitchen tiles");
		const sort = $(".jet-sort");
		expect(sort).not.toBeNull();
		(sort as HTMLElement).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		(sort as HTMLElement).click();
		const menu = (Menu as unknown as { last: { items: Array<{ title: string; click: (() => void) | null }> } })
			.last;
		menu.items.find((x) => x.title.startsWith("Last edited: newest"))?.click?.();
		const h = [...document.querySelectorAll(".jet-h")];
		expect(h.length).toBe(1);
		expect(h[0]?.textContent).toMatch(/^Results· Searched for kitchen tiles/u);
		const kids = [...(h[0]?.children ?? [])].map((c) => c.className);
		expect(kids.indexOf("jet-hfix")).toBeLessThan(kids.indexOf("jet-sort"));
	});

	it("moves to the first header a layout makes, and off every other", () => {
		const out = withSearched(
			[
				{ type: "header", label: "Try instead", plain: true },
				{ type: "header", label: "By words", count: 1 },
				item("a.md", 1),
				{ type: "header", label: "By meaning", count: 1, searched: KITCHEN },
			],
			KITCHEN,
		);
		expect(out.map((e) => (e.type === "header" ? [e.label, !!e.searched] : null)).filter(Boolean)).toEqual([
			["Try instead", false],
			["By words", true],
			["By meaning", false],
		]);
	});
});

/** The host above with pins and lower ranks in force: `pinned` pinned, `lowered` ranked lower by itself. */
const pinnedHost = (pinned: string[], lowered: string[]): ModalHost => {
	const data = normalizeData({ settings: { ranksApply: "every" } });
	const keeper = new PinKeeper({
		lists: () => data.settings.ranks,
		save: (l) => (data.settings.ranks = l),
		send: () => {},
		reopened: () => {},
		exists: { file: () => true, folder: () => true },
	});
	for (const p of pinned) keeper.pin(p, true);
	for (const p of lowered) keeper.lowerNote(p, true);
	const pins = pinsHost({
		keeper,
		settings: () => data.settings,
		notesView: () => keeper.ranks,
		filesView: () => keeper.ranks,
		windows: true,
	});
	return { ...host(), pins };
};
const headLines = (): Array<[string, string | null]> =>
	[...document.querySelectorAll(".jet-h")].map((h) => [
		(h.querySelector(".jet-lowl") ?? h.firstElementChild)?.textContent ?? "",
		h.querySelector(".jet-hfix")?.textContent ?? null,
	]);

describe("the Searched for line with pins and lower ranks", () => {
	afterEach(() => document.body.replaceChildren());

	it("stays on the first header, the pinned row first under it, and never on the Ranked lower line", () => {
		const m = new JetModal(new App() as never, pinnedHost(["Kitchen.md"], ["Budget.md"]));
		m.open();
		type(m, "bitchen tiles");
		expect(headLines()).toEqual([
			["Titles", "· Searched for kitchen tiles"],
			["In text", null],
			["Ranked lower: Budget", null],
		]);
		const titles = ["Floor tiles", "Kitchen", "Budget"];
		const listed = [...document.querySelectorAll(".jet-row")].map((r) =>
			titles.find((t) => r.textContent?.startsWith(t)),
		);
		expect(listed).toEqual(["Floor tiles", "Kitchen", "Budget"]);
	});

	it("moves to the next section when every row of the first is ranked lower", () => {
		const m = new JetModal(new App() as never, pinnedHost([], ["Floor tiles.md"]));
		m.open();
		type(m, "bitchen tiles");
		expect(headLines()).toEqual([
			["In text", "· Searched for kitchen tiles"],
			["Ranked lower: Floor tiles", null],
		]);
	});
});

describe("the Searched for line's styles", () => {
	const css = readFileSync("styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	const rule = (selector: string): string => {
		for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
			if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
		return "";
	};

	it("is muted and ends in … before it reaches the sort control or the count", () => {
		const r = rule(".jet-hfix");
		for (const want of [
			/min-width:\s*0/,
			/overflow:\s*hidden/,
			/text-overflow:\s*ellipsis/,
			/white-space:\s*nowrap/,
		])
			expect(r).toMatch(want);
		expect(r).toMatch(/color:\s*var\(--text-faint\)/);
		expect(rule(".jet-hfix ~ .jet-sort")).toMatch(/flex-shrink:\s*0/);
		expect(rule(".jet-hfix ~ .jet-hs")).toMatch(/white-space:\s*nowrap/);
		// Not the red of an error.
		expect(rule(".jet-hfix-w")).toMatch(/color:\s*var\(--text-normal\)/);
	});
});

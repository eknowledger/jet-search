/**
 * The Ranked lower section at the end of the list, in Jet's window: after every other section whether the
 * search is typed, pasted or recalled, with an either-or chip, for files that come late, with the number
 * keys, Explain and a sort by date.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, Menu, type Modifier } from "obsidian";
import { normalizeData } from "../src/data";
import { composeResults, fileItem, type FileItem, type FilesLayout } from "../src/files/ui/layout";
import { type Filter, findFilters } from "../src/filters/filter";
import { keyMap } from "../src/keys/keymap";
import { type Entry, JetModal, type ModalHost, type OpenHow } from "../src/modal/jet-modal";
import { pinsHost } from "../src/pins/host-pins";
import { PinKeeper } from "../src/pins/keeper";

type Item = Extract<Entry, { type: "item" }>;
const LIST = "Lists/Shopping list — kitchen.md";
const TRIP = "Plans/Shopping trip.md";
const OLD = "Archive/Old shopping.md";
const GROCERIES = "Lists/Groceries.md";
const PANTRY = "Notes/Pantry.md";
const PLAN = "Plans/Floor plan.pdf";
const RECEIPT = "Archive/Receipt.pdf";

const item = (path: string, extra: Partial<Item> = {}): Item => ({
	type: "item",
	path,
	title: path.slice(path.lastIndexOf("/") + 1).replace(/\.\w+$/u, ""),
	titleRanges: [],
	crumb: path.slice(0, path.lastIndexOf("/")),
	meta: "",
	icon: "file-text",
	...extra,
});
const text = (path: string): Item => item(path, { excerpt: { text: `a line of ${path}`, marks: [], more: 0 } });
const file = (path: string): FileItem =>
	fileItem({ path, pages: 3, units: [{ n: 1 }], mtime: 0, ctime: 0, size: 1 }, new Map(), [], 0);

const NOTES: Entry[] = [
	{ type: "header", label: "Titles", count: 2 },
	item(LIST, { mtime: 5 }),
	item(TRIP, { mtime: 1 }),
	{ type: "header", label: "In text", count: 2 },
	text(OLD),
	text(GROCERIES),
	{ type: "header", label: "By meaning", count: 1 },
	item(PANTRY, { meaning: true }),
];

const rig = (o: { nth?: Modifier; apply?: "every" | "best" } = {}) => {
	const data = normalizeData({ settings: { ranksApply: o.apply ?? "every" } });
	const keeper = new PinKeeper({
		lists: () => data.settings.ranks,
		save: (l) => (data.settings.ranks = l),
		send: () => {},
		reopened: () => {},
		exists: { file: () => true, folder: () => true },
	});
	keeper.lowerNote(LIST, true);
	keeper.lowerFolder("Archive", true);
	const pins = pinsHost({
		keeper,
		settings: () => data.settings,
		notesView: () => keeper.ranks,
		filesView: () => keeper.ranks,
		windows: true,
	});
	const state = { files: null as FileItem[] | null, layout: "block" as FilesLayout };
	let painter: ((e: Entry[], st?: string) => void) | null = null;
	const asked: Filter[][] = [];
	const shown: Array<string | null> = [];
	const opened: Array<[string, OpenHow]> = [];
	const draw = () =>
		painter?.(
			composeResults({
				notes: NOTES,
				files: state.files,
				layout: state.layout,
				phase: "ready",
				filesOnly: false,
			}),
		);
	const host: ModalHost = {
		placeholder: "",
		list: (t, paint, _scope, filters = []) => {
			painter = paint;
			asked.push([...filters]);
			if (t.trim() || filters.length) draw();
			else
				paint([
					{ type: "header", label: "Recent searches" },
					{ type: "search", query: "shopping" },
				]);
		},
		open: (p, how) => opened.push([p, how]),
		hints: () => [["↵", "Open"]],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		keys: () => ({ map: keyMap(), tap: null, nth: o.nth ?? null }),
		pins,
		files: {
			layout: () => state.layout,
			setLayout: (l) => (state.layout = l),
			kinds: () => [],
		},
		filters: {
			find: (t) => findFilters(t, () => false),
			values: () => [],
			tags: () => [],
			keys: () => [],
			scopes: () => [],
			complete: () => null,
			fix: () => null,
			preview: () => [],
		},
		explain: {
			run: (r) => {
				shown.push(r.shown);
				return Promise.resolve({ search: null, note: null, lines: () => [] });
			},
			find: () => [],
			keep: () => {},
		},
	};
	const m = new JetModal(new App() as never, host);
	m.open();
	return { m, state, draw, asked, shown, opened, keeper };
};

const press = (m: JetModal, key: string, mods: Modifier[] = []): boolean =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
/** As a paste or a recalled text: the whole text at once. */
const put = (m: JetModal, t: string): void => {
	m.inputEl.value = t;
	m.inputEl.setSelectionRange(t.length, t.length);
	m.inputEl.dispatchEvent(new Event("input"));
};
/** Typed key by key. */
const typed = (m: JetModal, t: string): void => {
	for (let i = 1; i <= t.length; i++) put(m, t.slice(0, i));
};
/** The list as drawn: headers as `# label`, rows by title. */
const list = (): string[] =>
	[...document.querySelectorAll<HTMLElement>(".jet-list > div")]
		.map((r) =>
			r.classList.contains("fx-strip")
				? "LINE"
				: r.classList.contains("jet-h")
					? `# ${r.querySelector(":scope > span:not(.jet-lowi)")?.textContent ?? ""}`
					: (r.querySelector(".jet-rt")?.textContent ?? ""),
		)
		.filter(Boolean);
const selected = () => document.querySelector(".jet-row.is-selected .jet-rt")?.textContent;
const END = ["# Ranked lower: Shopping list — kitchen, Archive", "Shopping list — kitchen", "Old shopping"];
const BLOCK = ["LINE", "# Titles", "Shopping trip", "# In text", "Groceries", "# By meaning", "Pantry", ...END];

afterEach(() => document.body.replaceChildren());

describe("the Ranked lower section, at the end of Jet's window", () => {
	it("comes after every section, the same typed, pasted and recalled", () => {
		const a = rig();
		typed(a.m, "shopping");
		expect(list()).toEqual(BLOCK);
		a.m.close();
		document.body.replaceChildren();
		const b = rig();
		put(b.m, "shopping");
		expect(list()).toEqual(BLOCK);
		b.m.close();
		document.body.replaceChildren();
		const c = rig();
		expect(list()).toEqual(["# Recent searches", "shopping"]);
		press(c.m, "Enter");
		expect(c.m.inputEl.value).toBe("shopping");
		expect(list()).toEqual(BLOCK);
	});

	it("keeps each row's own look: a text hit keeps its excerpt line under the line", () => {
		const { m } = rig();
		put(m, "shopping");
		const rows = [...document.querySelectorAll<HTMLElement>(".jet-row")];
		const old = rows.find((r) => r.querySelector(".jet-rt")?.textContent === "Old shopping");
		expect(old?.querySelector(".jet-l3")?.textContent).toContain("a line of Archive/Old shopping.md");
	});

	it("comes after an either-or chip's sections too", () => {
		const { m, asked } = rig();
		put(m, "shopping or groceries");
		press(m, "Tab");
		expect(asked.at(-1)?.[0]?.kind).toBe("either");
		expect(list()).toEqual(BLOCK);
	});

	it("comes after the files' own block, and in one list after every file", () => {
		const { m, state, draw } = rig();
		state.files = [file(PLAN), file(RECEIPT)];
		put(m, "shopping");
		expect(list()).toEqual([
			"LINE",
			"# Titles",
			"Shopping trip",
			"# In text",
			"Groceries",
			"# By meaning",
			"Pantry",
			"# Files",
			"Floor plan",
			"# Ranked lower: Shopping list — kitchen, Archive",
			"Shopping list — kitchen",
			"Old shopping",
			"Receipt",
		]);
		press(m, "l", ["Mod"]);
		expect(state.layout).toBe("list");
		draw();
		const got = list();
		const line = got.indexOf("# Ranked lower: Shopping list — kitchen, Archive");
		expect(got.slice(line + 1).sort()).toEqual(["Old shopping", "Receipt", "Shopping list — kitchen"]);
		expect(got.slice(0, line)).toContain("Floor plan");
	});

	it("never puts a late file that is not lowered under the line, a lowered row selected", () => {
		const { m, state, draw } = rig();
		state.layout = "list";
		put(m, "shopping");
		while (selected() !== "Old shopping") press(m, "ArrowDown");
		const scrolled: string[] = [];
		const was = HTMLElement.prototype.scrollIntoView;
		HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
			scrolled.push(this.querySelector(".jet-rt")?.textContent ?? "");
		};
		state.files = [file(PLAN), file(RECEIPT)];
		draw();
		HTMLElement.prototype.scrollIntoView = was;
		const got = list();
		const line = got.findIndex((r) => r.startsWith("# Ranked lower"));
		expect(got.indexOf("Floor plan")).toBeLessThan(line);
		expect(got.indexOf("Receipt")).toBeGreaterThan(got.indexOf("Old shopping"));
		expect(selected()).toBe("Old shopping");
		// Pushed down by the file above the line, the selected row is kept in view.
		expect(scrolled).toEqual(["Old shopping"]);
	});

	it("the number keys count the rows in view, the line skipped", () => {
		const { m, opened } = rig({ nth: "Ctrl" });
		put(m, "shopping");
		const el = document.querySelector(".jet-list") as HTMLElement;
		const rect = (top: number, h: number) => ({ top, bottom: top + h, height: h, left: 0, right: 600 }) as DOMRect;
		Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 900 });
		el.getBoundingClientRect = () => rect(0, 900);
		let y = 0;
		for (const c of el.children) {
			const h = c.classList.contains("jet-h") ? 30 : 44;
			const top = y;
			(c as HTMLElement).getBoundingClientRect = () => rect(top, h);
			y += h;
		}
		press(m, "4", ["Ctrl"]);
		expect(opened).toEqual([[LIST, "default"]]);
	});

	it("Explain says a lowered row is listed under its own section", async () => {
		const { m, shown } = rig();
		put(m, "shopping");
		while (selected() !== "Shopping list — kitchen") press(m, "ArrowDown");
		press(m, "e", ["Mod", "Shift"]);
		await new Promise((r) => setTimeout(r, 0));
		expect(shown.at(-1)).toBe("Titles");
	});

	it("sorted by date: the same, unless the lists apply in Best match only", () => {
		const pick = (title: string) => {
			(document.querySelector(".jet-h .jet-sort") as HTMLElement | null)?.click();
			const menu = (Menu as unknown as { last: { items: Array<{ title: string; click: () => void }> } }).last;
			menu.items.find((i) => i.title === title)?.click();
		};
		const a = rig();
		put(a.m, "shopping");
		pick("Last edited: newest first");
		expect(list().slice(-END.length)).toEqual(END);
		a.m.close();
		document.body.replaceChildren();
		const b = rig({ apply: "best" });
		put(b.m, "shopping");
		pick("Last edited: newest first");
		expect(list().some((r) => r.startsWith("# Ranked lower"))).toBe(false);
	});

	it("a pin in a lowered folder counts as pinned, first in its own section", () => {
		const { m, keeper } = rig();
		keeper.pin(OLD, true);
		put(m, "shopping");
		expect(list()).toEqual([
			"LINE",
			"# Titles",
			"Shopping trip",
			"# In text",
			"Old shopping",
			"Groceries",
			"# By meaning",
			"Pantry",
			"# Ranked lower: Shopping list — kitchen",
			"Shopping list — kitchen",
		]);
		expect(document.querySelectorAll(".jet-pinm")).toHaveLength(1);
	});
});

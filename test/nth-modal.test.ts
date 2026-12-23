/**
 * The number keys in the window: ⌃1 to ⌃9 open the result rows in view, from the top, headers skipped;
 * their numbers on each counted row's second line; the hint after ↵'s. With no key set, nothing of it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, type Modifier, Platform } from "obsidian";
import { findFilters } from "../src/filters/filter";
import { keyMap } from "../src/keys/keymap";
import { type Entry, JetModal, type ModalHost, type OpenHow } from "../src/modal/jet-modal";
import { SETTLE_MS } from "../src/modal/nth-rows";
import type { OpenTabs } from "../src/tabs/watch";

type Item = Extract<Entry, { type: "item" }>;
const item = (title: string, more: Partial<Item> = {}): Item => ({
	type: "item",
	path: `Projects/${title}.md`,
	title,
	titleRanges: [],
	crumb: "Projects / Kitchen Renovation",
	meta: "Aug 30",
	icon: "file-text",
	...more,
});
const header = (label: string, count: number): Entry => ({ type: "header", label, count });
const TITLES = [
	"Kitchen Renovation",
	"Sharpen a kitchen knife",
	"Shopping list — kitchen",
	"Floor tiles",
	"Budget tracker",
	"Renovation log",
	"Quote comparison",
	"Countertop — quartz",
];
const KITCHEN: Entry[] = [
	header("Titles", TITLES.length),
	...TITLES.map((t) => item(t)),
	header("In text", 3),
	item("Decision — induction or gas"),
	item("Oven manual notes"),
	item("Pantry shelves"),
];
const PDF = (title: string, more: Partial<Item> = {}): Item =>
	item(title, {
		path: `Manuals/${title}.pdf`,
		icon: "file-text",
		file: { kind: "pdf", pages: 12, page: 4, units: [] },
		...more,
	});
const STRIP: Entry = {
	type: "files",
	line: { n: "2 found", text: "below the notes", cls: "", key: "Jump to files", list: false },
};

type Opened = [path: string, how: OpenHow, at: unknown];

const setup = (
	entries: Entry[],
	nth: Modifier | null,
	more: Partial<ModalHost> = {},
): { m: JetModal; opened: Opened[] } => {
	const opened: Opened[] = [];
	const host: ModalHost = {
		placeholder: "",
		list: (_t, paint) => paint(entries),
		open: (path, how, at) => opened.push([path, how, at]),
		hints: () => [
			["↵", "Open"],
			["⌘↵", "New tab"],
			["⌥↵", "Insert link"],
		],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		keys: () => ({ map: keyMap(), tap: null, nth }),
		...more,
	};
	const m = new JetModal(new App() as never, host, "kitchen");
	m.open();
	return { m, opened };
};

const list = (): HTMLElement => document.querySelector<HTMLElement>(".jet-list") as HTMLElement;
const rect = (top: number, height: number): DOMRect =>
	({ top, bottom: top + height, height, left: 0, right: 600, width: 600, x: 0, y: top }) as DOMRect;
/**
 * The list laid out as the window would: `view` pixels tall, scrolled by `scroll`; a header 30 px, a row
 * 44, the Files line 34 and stuck at the top.
 */
const layout = (view = 600, scroll = 0, heights: Record<string, number> = {}): void => {
	const el = list();
	Object.defineProperty(el, "clientHeight", { configurable: true, get: () => view });
	Object.defineProperty(el, "scrollTop", { configurable: true, get: () => scroll, set: () => {} });
	el.getBoundingClientRect = () => rect(0, view);
	let y = 0;
	for (const child of el.children) {
		const c = child as HTMLElement;
		const title = c.querySelector(".jet-rt")?.textContent ?? "";
		const pinned = c.classList.contains("fx-strip");
		const h = heights[title] ?? (c.classList.contains("jet-h") ? 30 : pinned ? 34 : 44);
		const top = pinned ? 0 : y - scroll;
		c.getBoundingClientRect = () => rect(top, h);
		y += h;
	}
};
/** Scrolled to `scroll`, and stopped there. */
const scrolled = async (view: number, scroll: number): Promise<void> => {
	layout(view, scroll);
	list().dispatchEvent(new Event("scroll"));
	await sleep(SETTLE_MS + 30);
	await frame();
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
type IdleWindow = Window & {
	requestIdleCallback?: (f: () => void, o: { timeout: number }) => number;
	cancelIdleCallback?: (n: number) => void;
};
/** `run` with the window's idle moments given by `ask` and `drop`; the window's own are put back after. */
const withIdle = async (
	ask: NonNullable<IdleWindow["requestIdleCallback"]>,
	drop: NonNullable<IdleWindow["cancelIdleCallback"]>,
	run: () => Promise<void>,
): Promise<void> => {
	const w = window as IdleWindow;
	const had = { ask: w.requestIdleCallback, drop: w.cancelIdleCallback };
	w.requestIdleCallback = ask;
	w.cancelIdleCallback = drop;
	try {
		await run();
	} finally {
		if (had.ask) w.requestIdleCallback = had.ask;
		else delete w.requestIdleCallback;
		if (had.drop) w.cancelIdleCallback = had.drop;
		else delete w.cancelIdleCallback;
	}
};
/** From now on, how often the rows' places are read. */
const countReads = (): (() => number) => {
	let n = 0;
	for (const c of list().children) {
		const r = (c as HTMLElement).getBoundingClientRect;
		(c as HTMLElement).getBoundingClientRect = () => (n++, r());
	}
	return () => n;
};
/** The next frame, and the moment after it is drawn. */
const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const press = (m: JetModal, key: string, mods: Modifier[] = []): boolean =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
/** The numbers shown, by row title. */
const numbers = (): Array<[string, string]> =>
	[...document.querySelectorAll<HTMLElement>(".jet-row")]
		.filter((r) => r.querySelector(".jet-l2")?.hasAttribute("data-nth"))
		.map((r) => [
			r.querySelector(".jet-rt")?.textContent ?? "",
			r.querySelector(".jet-l2")?.getAttribute("data-nth") ?? "",
		]);
const hints = (): string[] => [...document.querySelectorAll(".jet-ht")].map((h) => h.textContent ?? "");
const pathOf = (title: string): string => `Projects/${title}.md`;

afterEach(() => document.body.replaceChildren());

describe("the number keys open the Nth result in view", () => {
	it("⌃3 after typing kitchen opens the third row, Shopping list — kitchen", () => {
		const { m, opened } = setup(KITCHEN, "Ctrl");
		layout();
		expect(press(m, "3", ["Ctrl"])).toBe(true);
		expect(opened).toEqual([[pathOf("Shopping list — kitchen"), "default", undefined]]);
		expect(m.isOpen).toBe(false);
	});

	it("counts from the top row in view: after scrolling down two rows, ⌃1 opens the top row you can see", async () => {
		const { m, opened } = setup(KITCHEN, "Ctrl");
		// The header (30) and two rows (88) scrolled out of view.
		await scrolled(300, 118);
		press(m, "1", ["Ctrl"]);
		expect(opened.map(([p]) => p)).toEqual([pathOf("Shopping list — kitchen")]);
	});

	it("skips headers, and counts a row cut by the edge only when half of it or more is in view", () => {
		const { m, opened } = setup(KITCHEN, "Ctrl");
		// 30 + 8 × 44 = 382 ends the titles; In text's header 382–412; its first row 412–456.
		layout(430);
		press(m, "9", ["Ctrl"]);
		expect(opened).toEqual([]);
		expect(m.isOpen).toBe(true);
		m.close();
		const again = setup(KITCHEN, "Ctrl");
		layout(440);
		press(again.m, "9", ["Ctrl"]);
		expect(again.opened.map(([p]) => p)).toEqual([pathOf("Decision — induction or gas")]);
	});

	it("a number with no row in view does nothing, and the key is still Jet's", () => {
		const { m, opened } = setup([header("Titles", 2), item("Kitchen Renovation"), item("Floor tiles")], "Ctrl");
		layout();
		expect(press(m, "5", ["Ctrl"])).toBe(true);
		expect(opened).toEqual([]);
		expect(m.isOpen).toBe(true);
	});

	it("⌘2 opens the second result; Jet's window takes the key, so Obsidian's tab 2 does not", () => {
		const { m, opened } = setup(KITCHEN, "Mod");
		layout();
		expect(press(m, "2", ["Mod"])).toBe(true);
		expect(opened.map(([p]) => p)).toEqual([pathOf("Sharpen a kitchen knife")]);
	});

	it("opens as ↵ does, with the same tab rules (a note open in another tab: ↵ and ⌃N both ask for its tab)", () => {
		const tabs: OpenTabs = { watch: () => () => {}, count: () => 1, switches: () => true };
		const enter = setup(KITCHEN, "Ctrl", { openTabs: () => tabs });
		layout();
		press(enter.m, "ArrowDown");
		press(enter.m, "Enter");
		const nth = setup(KITCHEN, "Ctrl", { openTabs: () => tabs });
		layout();
		press(nth.m, "2", ["Ctrl"]);
		expect(nth.opened).toEqual(enter.opened);
		expect(nth.opened).toEqual([[pathOf("Sharpen a kitchen knife"), "default", undefined]]);
	});

	it("opens a row found in the text at its hit, as ↵ does", () => {
		const hit = item("Pantry shelves", {
			excerpt: { text: "The kitchen pantry", marks: [[4, 11]], more: 0 },
			hit: { terms: ["kitchen"], offset: 120 },
		});
		const { m, opened } = setup([header("In text", 1), hit], "Ctrl");
		layout();
		press(m, "1", ["Ctrl"]);
		const enter = setup([header("In text", 1), hit], "Ctrl");
		layout();
		press(enter.m, "Enter");
		expect(opened).toEqual(enter.opened);
		expect(opened[0]?.[2]).toEqual({ offset: 120, len: 7 });
	});

	it("opens its own row, not the selected one: only the selecting is skipped", () => {
		const selected = () => document.querySelector(".jet-row.is-selected .jet-rt")?.textContent;
		// The row selected at the moment the note is opened.
		const opened: Array<[string, string | null | undefined]> = [];
		const { m } = setup(KITCHEN, "Ctrl", { open: (path) => void opened.push([path, selected()]) });
		layout();
		expect(selected()).toBe("Kitchen Renovation");
		press(m, "4", ["Ctrl"]);
		expect(opened).toEqual([[pathOf("Floor tiles"), "Kitchen Renovation"]]);
	});
});

describe("the numbers on the rows", () => {
	it("show on each counted row's second line once the first frame is drawn", async () => {
		setup(KITCHEN, "Ctrl");
		layout(300);
		await frame();
		expect(numbers()).toEqual([
			["Kitchen Renovation", "⌃1"],
			["Sharpen a kitchen knife", "⌃2"],
			["Shopping list — kitchen", "⌃3"],
			["Floor tiles", "⌃4"],
			["Budget tracker", "⌃5"],
			["Renovation log", "⌃6"],
		]);
	});

	it("never more than nine", async () => {
		setup(KITCHEN, "Alt");
		layout(2000);
		await frame();
		expect(numbers().map(([, n]) => n)).toEqual(["⌥1", "⌥2", "⌥3", "⌥4", "⌥5", "⌥6", "⌥7", "⌥8", "⌥9"]);
		expect(numbers().at(-1)?.[0]).toBe("Decision — induction or gas");
	});

	it("stay on their rows while the list scrolls, and follow once it stops", async () => {
		setup(KITCHEN, "Ctrl");
		layout(300);
		await frame();
		const before = numbers();
		for (const y of [40, 80, 118]) {
			layout(300, y);
			list().dispatchEvent(new Event("scroll"));
			await sleep(SETTLE_MS / 3);
			await frame();
		}
		expect(numbers()).toEqual(before);
		await sleep(SETTLE_MS + 30);
		await frame();
		expect(numbers()[0]).toEqual(["Shopping list — kitchen", "⌃1"]);
	});

	it("follow the scroll: the top row in view is 1 again", async () => {
		setup(KITCHEN, "Ctrl");
		layout(300);
		await frame();
		await scrolled(300, 118);
		expect(numbers().slice(0, 2)).toEqual([
			["Shopping list — kitchen", "⌃1"],
			["Floor tiles", "⌃2"],
		]);
		expect(numbers().some(([t]) => t === "Kitchen Renovation")).toBe(false);
	});

	it("are on the rows of the next search as they are drawn, placed as the last count found them", async () => {
		const { m } = setup(KITCHEN, "Ctrl");
		layout(300);
		await frame();
		const before = numbers();
		m.inputEl.value = "kitchen r";
		m.inputEl.dispatchEvent(new Event("input"));
		// Filled again, and numbered at once: nothing read, nothing waited for.
		expect(numbers()).toEqual(before);
		layout(300);
		await frame();
		expect(numbers()).toEqual(before);
	});

	it("after a scroll, the next search's rows are numbered from its top row, where the new list starts", async () => {
		const { m } = setup(KITCHEN, "Ctrl");
		layout(300);
		await frame();
		await scrolled(300, 118);
		expect(numbers()[0]).toEqual(["Shopping list — kitchen", "⌃1"]);
		m.inputEl.value = "kitchen r";
		m.inputEl.dispatchEvent(new Event("input"));
		// Drawn at its top, numbered at once: the first row is 1 before any frame.
		expect(numbers().slice(0, 3)).toEqual([
			["Kitchen Renovation", "⌃1"],
			["Sharpen a kitchen knife", "⌃2"],
			["Shopping list — kitchen", "⌃3"],
		]);
	});

	it("are put right once the frame is drawn, when the new rows sit otherwise", async () => {
		const { m } = setup(KITCHEN, "Ctrl");
		layout(300);
		await frame();
		expect(numbers()).toHaveLength(6);
		m.inputEl.value = "kitchen r";
		m.inputEl.dispatchEvent(new Event("input"));
		// Taller rows now: four fit.
		layout(300, 0, Object.fromEntries(TITLES.map((t) => [t, 66])));
		await frame();
		expect(numbers().map(([t]) => t)).toEqual(TITLES.slice(0, 4));
	});

	it("a count waiting for the idle moment waits again when new rows are drawn: it never reads rows not yet laid out", async () => {
		// The window's idle moments, run by hand.
		const idle = new Map<number, () => void>();
		let id = 0;
		const runIdle = (): void => {
			const fs = [...idle.values()];
			idle.clear();
			for (const f of fs) f();
		};
		await withIdle(
			(f) => (idle.set(++id, f), id),
			(n) => void idle.delete(n),
			async () => {
				const { m } = setup(KITCHEN, "Ctrl");
				layout(300);
				await frame();
				runIdle();
				expect(numbers()).toHaveLength(6);
				// A scroll stops: its count is drawn, then waits for the idle moment.
				await scrolled(300, 118);
				expect(idle.size).toBe(1);
				// The next search's rows come first.
				m.inputEl.value = "kitchen r";
				m.inputEl.dispatchEvent(new Event("input"));
				const reads = countReads();
				runIdle();
				expect(reads()).toBe(0);
				// Counted once the frame that draws them is drawn.
				await frame();
				runIdle();
				expect(reads()).toBeGreaterThan(0);
				expect(numbers()[0]).toEqual(["Shopping list — kitchen", "⌃1"]);
			},
		);
	});

	it("while rows keep being drawn and the window is never idle, they are still counted within the wait's limit", async () => {
		// Never idle: a count runs only when its wait times out.
		await withIdle(
			(f, o) => window.setTimeout(f, o.timeout),
			(n) => window.clearTimeout(n),
			async () => {
				const { m } = setup(KITCHEN, "Ctrl");
				layout(300);
				const reads = countReads();
				// A key every 30 ms for half a second: each draws the rows again.
				for (let k = 1; k <= 16; k++) {
					m.inputEl.value = "kitchen".slice(0, (k % 7) + 1);
					m.inputEl.dispatchEvent(new Event("input"));
					await sleep(30);
				}
				expect(reads()).toBeGreaterThan(0);
			},
		);
	});

	it("let go of the scroll, the size watch and the next frame when the window closes", () => {
		const seen: string[] = [];
		const RO = window.ResizeObserver;
		window.ResizeObserver = class {
			observe(): void {
				seen.push("observe");
			}
			disconnect(): void {
				seen.push("disconnect");
			}
			unobserve(): void {}
		} as unknown as typeof ResizeObserver;
		try {
			const { m } = setup(KITCHEN, "Ctrl");
			const el = list();
			const off = el.removeEventListener.bind(el);
			el.removeEventListener = ((type: string, fn: EventListener) => {
				seen.push(`off ${type}`);
				off(type, fn);
			}) as typeof el.removeEventListener;
			const cancel = window.cancelAnimationFrame;
			window.cancelAnimationFrame = (id: number) => {
				seen.push("cancel");
				cancel(id);
			};
			try {
				m.close();
			} finally {
				window.cancelAnimationFrame = cancel;
			}
			expect(seen).toEqual(expect.arrayContaining(["observe", "disconnect", "off scroll", "cancel"]));
		} finally {
			window.ResizeObserver = RO;
		}
	});

	it("are counted again at once when the list changes size (the filters bar, the window)", () => {
		// The list's own watch (the window's watches the whole window).
		let changed: () => void = () => {};
		const RO = window.ResizeObserver;
		window.ResizeObserver = class {
			constructor(private readonly cb: () => void) {}
			observe(el: Element): void {
				if (el.classList.contains("jet-list")) changed = this.cb;
			}
			disconnect(): void {}
			unobserve(): void {}
		} as unknown as typeof ResizeObserver;
		try {
			setup(KITCHEN, "Ctrl");
			layout(100);
			changed();
			expect(numbers().map(([, n]) => n)).toEqual(["⌃1", "⌃2"]);
			layout(200);
			changed();
			expect(numbers().map(([, n]) => n)).toEqual(["⌃1", "⌃2", "⌃3", "⌃4"]);
		} finally {
			window.ResizeObserver = RO;
		}
	});

	it("are counted again when the scope banner comes or goes above the rows", async () => {
		const { m } = setup(KITCHEN, "Ctrl");
		layout(300);
		await frame();
		// The banner pushed the rows down by one: Renovation log no longer fits half.
		layout(300, -44);
		(m as unknown as { drawBanner(): void }).drawBanner();
		await frame();
		expect(numbers().map(([t]) => t)).toEqual(TITLES.slice(0, 5));
	});
});

describe("on a phone", () => {
	it("the rows show no numbers; a keyboard's ⌃3 still opens", async () => {
		const p = Platform as { isPhone?: boolean };
		p.isPhone = true;
		try {
			const { m, opened } = setup(KITCHEN, "Ctrl");
			layout(300);
			await frame();
			expect(numbers()).toEqual([]);
			press(m, "3", ["Ctrl"]);
			expect(opened.map(([path]) => path)).toEqual([pathOf("Shopping list — kitchen")]);
		} finally {
			delete p.isPhone;
		}
	});
});

describe("files", () => {
	const BLOCK: Entry[] = [
		STRIP,
		header("Titles", 2),
		item("Kitchen Renovation"),
		item("Floor tiles"),
		{ type: "header", label: "Files", plain: true, count: 2, unit: "file" },
		PDF("Oven manual"),
		PDF("Tile catalogue"),
	];
	const LIST: Entry[] = [
		{
			...STRIP,
			line: { ...(STRIP as { line: object }).line, text: "in the list", key: "Next file", list: true },
		} as Entry,
		header("Results", 4),
		item("Kitchen Renovation"),
		PDF("Oven manual"),
		item("Floor tiles"),
		PDF("Tile catalogue"),
	];

	it("in their own block: counted after the notes, the Files header skipped; a file opens at its page as ↵ does", () => {
		const { m, opened } = setup(BLOCK, "Ctrl");
		layout();
		press(m, "3", ["Ctrl"]);
		const enter = setup(BLOCK, "Ctrl");
		layout();
		for (let i = 0; i < 2; i++) press(enter.m, "ArrowDown");
		press(enter.m, "Enter");
		expect(opened).toEqual(enter.opened);
		expect(opened[0]?.[0]).toBe("Manuals/Oven manual.pdf");
	});

	it("in one list: counted in the list's order", async () => {
		const { m, opened } = setup(LIST, "Ctrl");
		layout();
		await frame();
		expect(numbers()).toEqual([
			["Kitchen Renovation", "⌃1"],
			["Oven manual", "⌃2"],
			["Floor tiles", "⌃3"],
			["Tile catalogue", "⌃4"],
		]);
		press(m, "2", ["Ctrl"]);
		expect(opened[0]?.[0]).toBe("Manuals/Oven manual.pdf");
	});

	it("rows under the Files line, which stays at the top, are out of view", async () => {
		const { m, opened } = setup(LIST, "Ctrl");
		// The Files line 0–34 stays; Results' header (34–64) and Kitchen Renovation (64–108) scrolled up by
		// 60: Kitchen Renovation is at 4–48, only 14 px of it below the line.
		await scrolled(300, 60);
		expect(numbers()[0]).toEqual(["Oven manual", "⌃1"]);
		press(m, "1", ["Ctrl"]);
		expect(opened[0]?.[0]).toBe("Manuals/Oven manual.pdf");
	});
});

describe("where the digits do nothing", () => {
	it("in the ⌘K panel: nothing opens, and the key is not typed", () => {
		const { m, opened } = setup(KITCHEN, "Ctrl", {
			actions: () => [{ id: "copy-link", label: "Copy link", icon: "link" }],
			act: () => false,
		});
		layout();
		press(m, "k", ["Mod"]);
		expect(document.querySelector(".jet-act")).not.toBeNull();
		expect(press(m, "2", ["Ctrl"])).toBe(true);
		expect(opened).toEqual([]);
		expect(m.isOpen).toBe(true);
	});

	it("in a value list: nothing opens, and the list stays", () => {
		const known = (k: string) => k === "status";
		const { m, opened } = setup(KITCHEN, "Ctrl", {
			filters: {
				find: (t) => findFilters(t, known),
				values: () => [],
				tags: () => [],
				keys: () => [["status", 3]],
				scopes: () => [],
				complete: (text) =>
					text.endsWith("status:")
						? {
								from: 0,
								to: text.length,
								title: "status",
								items: [{ label: "draft", insert: "status:draft " }],
							}
						: null,
				fix: () => null,
				preview: () => [],
			},
		});
		m.inputEl.value = "status:";
		m.inputEl.setSelectionRange(7, 7);
		m.inputEl.dispatchEvent(new Event("input"));
		layout();
		expect(document.querySelector(".jet-ac")).not.toBeNull();
		expect(press(m, "1", ["Ctrl"])).toBe(true);
		expect(opened).toEqual([]);
		expect(document.querySelector(".jet-ac")).not.toBeNull();
	});

	it("without the modifier: a digit is left to type into the box", () => {
		const { m, opened } = setup(KITCHEN, "Ctrl");
		layout();
		expect(press(m, "3")).toBe(false);
		expect(press(m, "3", ["Shift"])).toBe(false);
		expect(press(m, "3", ["Alt"])).toBe(false);
		expect(opened).toEqual([]);
	});
});

describe("the hint", () => {
	it("⌃1–9 Open 1–9 comes right after ↵'s", () => {
		setup(KITCHEN, "Ctrl");
		expect(hints().slice(0, 3)).toEqual(["↵Open", "⌃1–9Open 1–9", "⌘↵New tab"]);
	});

	it("follows the modifier", () => {
		setup(KITCHEN, "Mod");
		expect(hints()[1]).toBe("⌘1–9Open 1–9");
	});
});

describe("with no key set", () => {
	it("⌃3 does nothing, as before", () => {
		const { m, opened } = setup(KITCHEN, null);
		layout();
		expect(press(m, "3", ["Ctrl"])).toBe(false);
		expect(opened).toEqual([]);
	});

	it("rows and hints are as they were: no numbers, no hint", async () => {
		const { m } = setup(KITCHEN, null);
		layout(600);
		await frame();
		await scrolled(300, 118);
		expect(document.querySelector("[data-nth]")).toBeNull();
		expect(hints()).toEqual(["↵Open", "⌘↵New tab", "⌥↵Insert link"]);
		// Help's tabs take a plain 3; the number keys would take 3 with a modifier.
		const keys = (m.scope as unknown as { keys: Array<{ modifiers: string[]; key: string | null }> }).keys;
		expect(keys.some((k) => k.key === "3" && k.modifiers.length > 0)).toBe(false);
	});

	it("draws the same rows as a host that never heard of the number keys", () => {
		setup(KITCHEN, null);
		const set = document.querySelector(".jet-list")?.innerHTML;
		document.body.replaceChildren();
		const plain = new JetModal(
			new App() as never,
			{
				placeholder: "",
				list: (_t, paint) => paint(KITCHEN),
				open: () => {},
				hints: () => [["↵", "Open"]],
				closed: () => {},
				previewOn: () => false,
				setPreviewOn: () => {},
			},
			"kitchen",
		);
		plain.open();
		expect(document.querySelector(".jet-list")?.innerHTML).toBe(set);
	});
});

import { afterEach, describe, expect, it } from "vitest";
import { App, Menu, Platform, type Scope, tooltips } from "obsidian";
import { findFilters } from "../src/filters/filter";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { normalizeData } from "../src/data";
import { PinKeeper } from "../src/pins/keeper";
import { pinsHost } from "../src/pins/host-pins";

const item = (path: string, extra: Partial<Extract<Entry, { type: "item" }>> = {}): Entry => ({
	type: "item",
	path,
	title: path.slice(path.lastIndexOf("/") + 1).replace(/\.\w+$/u, ""),
	titleRanges: [],
	crumb: path.slice(0, Math.max(0, path.lastIndexOf("/"))),
	meta: "Apr 29",
	icon: "file-text",
	...extra,
});
const RACE = "Projects/Half Marathon/Race — Lisbon Half Marathon 2027.md";
const QUAKE = "Resources/Articles/A short history of the Lisbon earthquake of 1755.md";
const MOVING = "Archive/Moving to Lisbon/Moving to Lisbon.md";
const INVOICE = "Projects/Kitchen/Countertop invoice.pdf";

const fakeHost = (quick: Array<string | null> = [null, null, null, null]) => {
	const data = normalizeData({ settings: { quick } });
	const ran: Array<[string, string]> = [];
	const opened: string[] = [];
	const keeper = new PinKeeper({
		lists: () => data.settings.ranks,
		save: (l) => (data.settings.ranks = l),
		send: () => {},
		reopened: () => {},
		exists: { file: () => true, folder: () => true },
	});
	const pins = pinsHost({
		keeper,
		settings: () => data.settings,
		notesView: () => keeper.ranks,
		filesView: () => keeper.ranks,
		windows: true,
	});
	const host: ModalHost = {
		placeholder: "",
		list: (_t, paint) =>
			paint([
				{ type: "header", label: "Titles", count: 4 },
				item(MOVING),
				item(RACE),
				item(QUAKE),
				item(INVOICE, { file: { kind: "pdf", pages: 1, units: [] } as never }),
			]),
		open: (p) => opened.push(p),
		background: (p) => {
			opened.push(`behind ${p}`);
			return true;
		},
		hints: () => [],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		actions: (path) => [{ id: "open", label: "Open", icon: "file", group: 0 }, ...pins.actions(path)],
		act: (id, path) => {
			if (pins.run(id, path)) return false;
			ran.push([id, path]);
			return false;
		},
		pins,
	};
	return { host, ran, opened, data, keeper };
};

const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const rows = () => [...document.querySelectorAll<HTMLElement>(".jet-row")];
const rowOf = (title: string): HTMLElement => {
	const r = rows().find((x) => x.querySelector(".jet-rt")?.textContent === title);
	if (!r) throw new Error(`no row ${title}`);
	return r;
};
let at = 0;
/** A real pointer move over a row (somewhere new each time). */
const hover = (el: Element) => {
	at += 7;
	el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: at, clientY: at }));
};
const bar = () => document.querySelector<HTMLElement>(".jet-hbar");
const icons = () => [...(bar()?.querySelectorAll<HTMLElement>(".clickable-icon") ?? [])];
const tips = () => icons().map((b) => b.getAttribute("aria-label"));
const click = (el: Element | undefined) => el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
const icon = (quick: string) => bar()?.querySelector<HTMLElement>(`[data-quick="${quick}"]`) ?? undefined;
const titles = () =>
	rows()
		.filter((r) => r.querySelector(".jet-rt"))
		.map((r) => `${r.querySelector(".jet-pinm") ? "📌 " : ""}${r.querySelector(".jet-rt")?.textContent}`);

const open = (host: ModalHost, text = "lisbon"): JetModal => {
	const m = new JetModal(new App() as never, host, text);
	m.open();
	return m;
};

describe("the quick actions on the row under the pointer", () => {
	afterEach(() => {
		document.body.replaceChildren();
		Platform.isMobile = false;
	});

	it("shows one bar, only after the pointer moves over a result: Open in background, Pin, then ⋯", () => {
		const { host } = fakeHost();
		const m = open(host);
		expect(bar()).toBeNull();
		hover(rowOf("A short history of the Lisbon earthquake of 1755"));
		expect(document.querySelectorAll(".jet-hbar")).toHaveLength(1);
		expect(bar()?.hasClass("is-hidden")).toBe(false);
		expect(tips()).toEqual(["Open in background", "Pin", "More actions"]);
		expect(rowOf("A short history of the Lisbon earthquake of 1755").hasClass("has-hbar")).toBe(true);
		// On another row: the same bar, moved; the first row has its date back.
		hover(rowOf(MOVING.slice(MOVING.lastIndexOf("/") + 1, -3)));
		expect(document.querySelectorAll(".jet-hbar")).toHaveLength(1);
		expect(rowOf("A short history of the Lisbon earthquake of 1755").hasClass("has-hbar")).toBe(false);
		// Typing and the arrow keys hide it.
		press(m, "ArrowDown");
		expect(bar()?.hasClass("is-hidden")).toBe(true);
		hover(rowOf("Moving to Lisbon"));
		expect(bar()?.hasClass("is-hidden")).toBe(false);
		m.inputEl.dispatchEvent(new Event("input"));
		// Hidden, or taken out with the row it was on as the list is drawn again.
		expect(bar()?.hasClass("is-hidden") ?? true).toBe(true);
	});

	it("stays hidden over a header, and is never made on a phone", () => {
		const { host } = fakeHost();
		open(host);
		hover(document.querySelector(".jet-h") as Element);
		expect(bar()?.hasClass("is-hidden") ?? true).toBe(true);
		document.body.replaceChildren();
		Platform.isMobile = true;
		open(host);
		hover(rowOf("Moving to Lisbon"));
		expect(bar()).toBeNull();
	});

	it("pins from the bar: the note moves to the top, still selected, and the bar reads Unpin", () => {
		const { host, opened } = fakeHost();
		const m = open(host);
		hover(rowOf("A short history of the Lisbon earthquake of 1755"));
		click(icon("pin"));
		expect(titles()[0]).toBe("📌 A short history of the Lisbon earthquake of 1755");
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).toBe(
			"A short history of the Lisbon earthquake of 1755",
		);
		expect(icon("pin")?.getAttribute("aria-label")).toBe("Unpin");
		expect(bar()?.hasClass("is-hidden")).toBe(false);
		// Clicking an icon never opens the note.
		expect(opened).toEqual([]);
		expect(m.isOpen).toBe(true);
		click(icon("pin"));
		expect(titles()[0]).toBe("Moving to Lisbon");
	});

	it("opens in the background from the bar, and the row reads ✓ Opened", () => {
		const { host, opened } = fakeHost();
		const m = open(host);
		hover(rowOf("Moving to Lisbon"));
		click(icon("background"));
		expect(opened).toEqual([`behind ${MOVING}`]);
		expect(rowOf("Moving to Lisbon").querySelector(".jet-open.is-opened")).not.toBeNull();
		expect(m.isOpen).toBe(true);
	});

	it("⋯ draws its menu itself, in Jet's window, each key a hint apart from its action", () => {
		const { host } = fakeHost();
		open(host);
		hover(rowOf("Moving to Lisbon"));
		click(icons().at(-1));
		const menu = Menu.last as Menu;
		// A native menu shows a title's text only, the key glued to the name: this one is drawn by Obsidian.
		expect(menu.native).toBe(false);
		expect(menu.doc).toBe(document);
		expect(menu.items.map((i) => [i.label, i.hint])).toEqual([
			["Open in a new window", "⌘⌥⇧↵"],
			["Rank lower", null],
			["All actions…", "⌘K"],
		]);
	});

	it("⋯ with fewer than four: the suggested actions not on the bar, Rank lower with its menu, then All actions", () => {
		const { host } = fakeHost();
		open(host);
		hover(rowOf("Moving to Lisbon"));
		click(icons().at(-1));
		const menu = Menu.last as Menu;
		expect(menu.items.map((i) => i.title)).toEqual(["Open in a new window⌘⌥⇧↵", "Rank lower", "All actions…⌘K"]);
		expect(menu.separators).toEqual([2]);
		expect(menu.items[1]?.sub?.items.map((i) => i.title)).toEqual([
			"This note",
			"Folder “Moving to Lisbon”",
			"Folder “Archive”",
		]);
		// The bar stays on its row while the menu is open.
		hover(rowOf("A short history of the Lisbon earthquake of 1755"));
		expect(rowOf("Moving to Lisbon").hasClass("has-hbar")).toBe(true);
		menu.items[1]?.sub?.items[2]?.click?.();
		menu.hide();
		expect(titles()).toEqual([
			"Race — Lisbon Half Marathon 2027",
			"A short history of the Lisbon earthquake of 1755",
			"Countertop invoice",
			"Moving to Lisbon",
		]);
		expect(document.querySelector(".jet-h.jet-lower")?.textContent).toBe("Ranked lower: Archive");
		click(icons().at(-1));
		(Menu.last as Menu).items.at(-1)?.click?.();
		expect(document.querySelector(".jet-acth")?.textContent).toBe("Actions for Moving to Lisbon");
	});

	it("⋯ with all four filled opens the row's ⌘K actions at once", () => {
		const { host } = fakeHost(["background", "pin", "copy-link", "explain"]);
		open(host);
		hover(rowOf("A short history of the Lisbon earthquake of 1755"));
		expect(tips()).toEqual([
			"Open in background",
			"Pin",
			"Copy wikilink",
			"Explain this result",
			"All actions (⌘K)",
		]);
		click(icons().at(-1));
		expect(document.querySelector(".jet-acth")?.textContent).toBe(
			"Actions for A short history of the Lisbon earthquake of 1755",
		);
	});

	it("Rank lower on the bar opens its menu under its icon; once lowered it offers Rank normally", () => {
		const { host } = fakeHost(["lower", null, null, null]);
		open(host);
		hover(rowOf("Moving to Lisbon"));
		click(icon("lower"));
		const menu = Menu.last as Menu;
		expect(menu.at).not.toBeNull();
		menu.items[0]?.click?.();
		menu.hide();
		hover(rowOf("Moving to Lisbon"));
		expect(icon("lower")?.getAttribute("aria-label")).toBe("Rank normally");
		click(icon("lower"));
		expect((Menu.last as Menu).items.map((i) => i.title)).toEqual(["Rank normally"]);
	});

	it("leaves out an action that does not apply to a file, keeping its room; a copy's tooltip reads Copied", () => {
		const { host, ran } = fakeHost(["background", "pin", "insert", "copy-link"]);
		open(host);
		hover(rowOf("Countertop invoice"));
		expect(bar()?.hasClass("is-file")).toBe(true);
		expect(icon("insert")?.hasClass("jet-hb-note")).toBe(true);
		hover(rowOf("Moving to Lisbon"));
		expect(bar()?.hasClass("is-file")).toBe(false);
		click(icon("copy-link"));
		expect(ran).toEqual([["copy-link", MOVING]]);
		expect(icon("copy-link")?.getAttribute("aria-label")).toBe("Copied");
		expect(tooltips.at(-1)?.text).toBe("Copied");
	});

	it("follows the slots: empty ones close up, in slot order", () => {
		const { host } = fakeHost(["none", "copy-path", "none", "pin"]);
		open(host);
		hover(rowOf("Moving to Lisbon"));
		expect(tips()).toEqual(["Copy file path", "Pin", "More actions"]);
	});

	it("pins from ⌘K too: the list reorders and the selection stays on the note", () => {
		const { host } = fakeHost();
		const m = open(host);
		press(m, "ArrowDown");
		press(m, "ArrowDown");
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).toBe(
			"A short history of the Lisbon earthquake of 1755",
		);
		press(m, "k", ["Mod"]);
		const q = document.querySelector<HTMLInputElement>(".jet-actq");
		if (!q) throw new Error("no input");
		q.value = "pin";
		q.dispatchEvent(new Event("input"));
		press(m, "Enter");
		expect(m.isOpen).toBe(true);
		expect(titles()[0]).toBe("📌 A short history of the Lisbon earthquake of 1755");
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).toBe(
			"A short history of the Lisbon earthquake of 1755",
		);
	});

	it("skips the Ranked lower line with the arrow keys, and counts the rows each section still lists", () => {
		const { host, keeper } = fakeHost();
		keeper.lowerFolder("Archive", true);
		const m = open(host);
		expect(document.querySelector(".jet-h.jet-lower")?.textContent).toBe("Ranked lower: Archive");
		expect(document.querySelector(".jet-h .jet-hs")?.textContent).toContain("3");
		for (let k = 0; k < 3; k++) press(m, "ArrowDown");
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).toBe("Moving to Lisbon");
	});

	it("reads Rank normally in ⋯ once the note is lowered, and runs it", () => {
		const { host, keeper } = fakeHost();
		keeper.lowerFolder("Archive", true);
		open(host);
		hover(rowOf("Moving to Lisbon"));
		click(icons().at(-1));
		const menu = Menu.last as Menu;
		expect(menu.items.map((i) => i.title)).toContain("Rank “Archive” normally");
		menu.items.find((i) => i.title === "Rank “Archive” normally")?.click?.();
		menu.hide();
		expect(document.querySelector(".jet-h.jet-lower")).toBeNull();
	});

	it("pins and unpins on the empty box: the Pinned section follows, the selection stays", () => {
		const { host, keeper } = fakeHost();
		const recents = (): Entry[] => {
			const pinned = keeper.ranks?.pinned(QUAKE) ?? false;
			return [
				...(pinned ? [{ type: "header", label: "Pinned" } as Entry, item(QUAKE, { pinned: true })] : []),
				{ type: "header", label: "Today" },
				...(pinned ? [] : [item(QUAKE)]),
				item(RACE),
			];
		};
		const list = host.list;
		host.list = (t, paint, ...rest) => (t.trim() ? list(t, paint, ...rest) : paint(recents()));
		open(host, "");
		hover(rowOf("A short history of the Lisbon earthquake of 1755"));
		click(icon("pin"));
		expect(titles()[0]).toBe("📌 A short history of the Lisbon earthquake of 1755");
		expect(document.querySelector(".jet-h")?.textContent).toBe("Pinned");
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).toBe(
			"A short history of the Lisbon earthquake of 1755",
		);
		click(icon("pin"));
		expect(document.querySelector(".jet-h")?.textContent).toBe("Today");
	});

	it("pins on the recents an unfinished filter lists: the Pinned section follows, as on the empty box", () => {
		const { host, keeper } = fakeHost();
		const recents = (): Entry[] => {
			const pinned = keeper.ranks?.pinned(QUAKE) ?? false;
			return [
				...(pinned ? [{ type: "header", label: "Pinned" } as Entry, item(QUAKE, { pinned: true })] : []),
				{ type: "header", label: "Today" },
				...(pinned ? [] : [item(QUAKE)]),
				item(RACE),
			];
		};
		const asked: string[] = [];
		const list = host.list;
		host.list = (t, paint, ...rest) => {
			asked.push(t);
			return t.trim() ? list(t, paint, ...rest) : paint(recents());
		};
		host.filters = {
			find: (t) => findFilters(t, () => true),
			values: () => [],
			tags: () => [],
			keys: () => [],
			scopes: () => [],
			complete: () => null,
			fix: () => null,
			preview: () => [],
		};
		const m = open(host, "");
		// An unfinished filter is not searched for: the box lists the recents.
		m.inputEl.value = "tag:wal";
		m.inputEl.setSelectionRange(7, 7);
		m.inputEl.dispatchEvent(new Event("input"));
		expect(asked.at(-1)).toBe("");
		hover(rowOf("A short history of the Lisbon earthquake of 1755"));
		click(icon("pin"));
		expect(titles()[0]).toBe("📌 A short history of the Lisbon earthquake of 1755");
		expect(document.querySelector(".jet-h")?.textContent).toBe("Pinned");
		click(icon("pin"));
		expect(document.querySelector(".jet-h")?.textContent).toBe("Today");
	});

	it("keeps the selection on the pinned note when the browser makes up a move where the pointer was", () => {
		const { host } = fakeHost();
		open(host);
		const quake = rowOf("A short history of the Lisbon earthquake of 1755");
		quake.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 500, clientY: 500 }));
		click(icon("pin"));
		// The rows moved under the still pointer: another row is there now.
		rows()[2]?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 500, clientY: 500 }));
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).toBe(
			"A short history of the Lisbon earthquake of 1755",
		);
		rows()[2]?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 501, clientY: 520 }));
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).not.toBe(
			"A short history of the Lisbon earthquake of 1755",
		);
	});
});

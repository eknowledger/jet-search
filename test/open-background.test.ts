import { afterEach, describe, expect, it } from "vitest";
import { App, Notice } from "obsidian";
import { clashes, comboLabel, keyActions, keyMap, refusal, setMac } from "../src/keys/keymap";
import { type Entry, JetModal, type ModalHost, type OpenAt } from "../src/modal/jet-modal";
import type { OpenTabs } from "../src/tabs/watch";
import { KITCHEN, Leaf, MANUAL, PHOTO, QUOTE, SCRIPT, settle, setup, TILES } from "./host-workspace";

const BUDGET = "Projects/Budget tracker.md";

afterEach(() => {
	setMac(true);
	document.body.replaceChildren();
});

const item = (path: string, more: Partial<Extract<Entry, { type: "item" }>> = {}): Entry => ({
	type: "item",
	path,
	title: path.split("/").pop()?.replace(/\.md$/, "") ?? path,
	titleRanges: [],
	crumb: "Projects",
	meta: "Aug 30",
	icon: "file-text",
	...more,
});

const press = (m: JetModal, key: string, mods: string[] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const background = (m: JetModal) => press(m, "Enter", ["Mod", "Shift"]);
const type = (m: JetModal, text: string) => {
	m.inputEl.value = text;
	m.inputEl.dispatchEvent(new Event("input"));
};
const row = (title: string): HTMLElement | undefined =>
	[...document.querySelectorAll<HTMLElement>(".jet-row")].find(
		(r) => r.querySelector(".jet-rt")?.textContent === title,
	);
const mark = (title: string) => row(title)?.querySelector(".jet-l2 .jet-open");
const hints = () => [...document.querySelectorAll(".jet-ht")].map((h) => h.textContent);

/** Open tabs as the window sees them, changed by the test as a layout change would. */
const tabsOf = (counts: Record<string, number>) => {
	let changed: () => void = () => {};
	const state = { counts: new Map(Object.entries(counts)) };
	const tabs: OpenTabs = {
		watch: (cb) => {
			changed = cb;
			return () => {};
		},
		count: (p) => state.counts.get(p) ?? 0,
		switches: (p) => state.counts.has(p),
	};
	return { tabs, state, change: () => changed() };
};

/** The window over these rows; the host opens in the background unless the path is in `refuse`. */
const modal = (
	entries: Entry[],
	opts: { tabs?: OpenTabs; refuse?: string[]; withBackground?: boolean; keys?: Parameters<typeof keyMap>[0] } = {},
) => {
	const asked: Array<[string, OpenAt | undefined]> = [];
	const acted: string[] = [];
	const closed: Array<[string, boolean]> = [];
	const created: string[] = [];
	let lists = 0;
	let repaint: (e: Entry[]) => void = () => {};
	const host: ModalHost = {
		placeholder: "",
		list: (_t, paint) => {
			lists++;
			repaint = paint;
			paint(entries);
		},
		open: () => {},
		hints: () => [
			["↵", "Open"],
			["⌘↵", "New tab"],
		],
		closed: (t, o) => void closed.push([t, o]),
		create: (t) => void created.push(t),
		...(opts.keys ? { keys: () => ({ map: keyMap(opts.keys), tap: "⇧⇧" }) } : {}),
		previewOn: () => false,
		setPreviewOn: () => {},
		actions: () => [
			{ id: "open", label: "Open", icon: "file", group: 0 },
			{ id: "background", label: "Open in background", icon: "square-arrow-down-right", group: 0 },
		],
		act: (id) => {
			acted.push(id);
			return false;
		},
		...(opts.tabs ? { openTabs: () => opts.tabs as OpenTabs } : {}),
		...(opts.withBackground === false
			? {}
			: {
					background: (p: string, at?: OpenAt) => {
						asked.push([p, at]);
						return !opts.refuse?.includes(p);
					},
				}),
	};
	const m = new JetModal(new App() as never, host, "kitchen");
	m.open();
	return { m, asked, acted, closed, created, lists: () => lists, repaint: (e: Entry[]) => repaint(e) };
};

describe("the key for Open in background", () => {
	it("is ⌘⇧↵ (Ctrl+Shift+↵ off macOS), after Open in a new window, and takes no other default", () => {
		const ids = keyActions().map((a) => a.id);
		expect(ids[ids.indexOf("window") + 1]).toBe("background");
		expect(comboLabel(keyMap().background)).toBe("⌘⇧↵");
		expect(clashes(keyMap())).toEqual([]);
		setMac(false);
		expect(comboLabel(keyMap().background)).toBe("Ctrl+Shift+↵");
		expect(clashes(keyMap())).toEqual([]);
	});

	it("is refused to another action, naming it, and a key saved there before is shown as a clash", () => {
		expect(refusal(keyMap(), "copyLink", { mods: ["Mod", "Shift"], key: "Enter" })).toBe(
			"⌘⇧↵ already does: Open in background.",
		);
		expect(clashes(keyMap({ create: { mods: ["Mod", "Shift"], key: "Enter" } }))).toEqual([
			["background", "create"],
		]);
	});
});

describe("⌘⇧↵ in the window", () => {
	it("opens the selected result in the background, at its hit; Jet stays open as it was", () => {
		const { m, asked, lists } = modal([item(KITCHEN), item(TILES, { hit: { terms: ["tiles"], offset: 10 } })]);
		const list = document.querySelector<HTMLElement>(".jet-list");
		press(m, "ArrowDown");
		const shown = lists();
		expect(background(m)).toBe(true);
		expect(asked).toEqual([[TILES, { offset: 10, len: 0 }]]);
		expect(m.isOpen).toBe(true);
		expect(m.inputEl.value).toBe("kitchen");
		expect(document.querySelector(".jet-row.is-selected")).toBe(row("Floor tiles"));
		// Not searched again: the same rows, in the same list.
		expect(lists()).toBe(shown);
		expect(document.querySelector(".jet-list")).toBe(list);
	});

	it("marks the row ✓ Opened at the end of its second line, in the accent colour as Already open is", () => {
		const { m } = modal([item(KITCHEN), item(TILES)]);
		background(m);
		const o = mark("Kitchen Renovation");
		expect(o?.classList.contains("is-opened")).toBe(true);
		expect(o?.textContent).toBe("Opened");
		expect(o?.querySelector(".jet-open-ico")?.getAttribute("data-icon")).toBe("check");
		expect(o?.getAttribute("aria-label")).toBe("Opened in the background");
		expect(row("Kitchen Renovation")?.querySelector(".jet-l2")?.lastElementChild).toBe(o);
		expect(mark("Floor tiles")).toBeNull();
	});

	it("does nothing on a second press on the same row", () => {
		const { m, asked } = modal([item(KITCHEN)]);
		background(m);
		expect(background(m)).toBe(true);
		expect(asked).toHaveLength(1);
		expect(document.querySelectorAll(".jet-open")).toHaveLength(1);
	});

	it("opens the next one too: both rows marked; one Esc closes Jet, the search kept as one that opened", () => {
		const { m, asked, closed } = modal([item(TILES), item(KITCHEN), item(BUDGET)]);
		background(m);
		press(m, "ArrowDown");
		press(m, "ArrowDown");
		background(m);
		expect(asked.map(([p]) => p)).toEqual([TILES, BUDGET]);
		expect(mark("Floor tiles")?.textContent).toBe("Opened");
		expect(mark("Budget tracker")?.textContent).toBe("Opened");
		expect(mark("Kitchen Renovation")).toBeNull();
		press(m, "Escape");
		expect(m.isOpen).toBe(false);
		expect(closed).toEqual([["kitchen", true]]);
	});

	it("keeps ✓ Opened while the list is drawn again, until Jet closes", () => {
		const { m } = modal([item(KITCHEN), item(TILES)]);
		background(m);
		type(m, "kitchen r");
		expect(mark("Kitchen Renovation")?.textContent).toBe("Opened");
		m.close();
		modal([item(KITCHEN)]);
		expect(mark("Kitchen Renovation")).toBeNull();
	});

	it("leaves a row the host did not open as it was (already open in a tab), and does not count it", () => {
		const t = tabsOf({ [KITCHEN]: 1 });
		const { m, asked, closed } = modal([item(KITCHEN)], { tabs: t.tabs, refuse: [KITCHEN] });
		background(m);
		expect(asked).toHaveLength(1);
		expect(mark("Kitchen Renovation")?.textContent).toBe("Already open");
		expect(mark("Kitchen Renovation")?.classList.contains("is-opened")).toBe(false);
		m.close();
		expect(closed).toEqual([["kitchen", false]]);
	});

	it("shows ✓ Opened, not Already open, once the new tab is in the layout", () => {
		const t = tabsOf({});
		const { m } = modal([item(TILES)], { tabs: t.tabs });
		background(m);
		t.state.counts.set(TILES, 1);
		t.change();
		expect(document.querySelectorAll(".jet-open")).toHaveLength(1);
		expect(mark("Floor tiles")?.textContent).toBe("Opened");
	});

	it("marks every row of the file it opened, a page row too", () => {
		const page = { kind: "pdf", pages: 9, page: 4, units: [], sub: true } as const;
		const { m, asked } = modal([item(MANUAL, { file: { ...page, sub: false } }), item(MANUAL, { file: page })]);
		press(m, "ArrowDown");
		background(m);
		expect(asked).toEqual([[MANUAL, { page: 4 }]]);
		expect(document.querySelectorAll(".jet-open.is-opened")).toHaveLength(2);
		press(m, "ArrowUp");
		background(m);
		expect(asked).toHaveLength(1);
	});

	it("is left alone where the host cannot open in the background (search in this note)", () => {
		const { m } = modal([item(KITCHEN)], { withBackground: false });
		expect(background(m)).toBe(false);
		expect(hints()).toEqual(["↵Open", "⌘↵New tab"]);
	});

	it("leaves Esc as it was until a result is opened: it clears the text first", () => {
		const { m } = modal([item(KITCHEN)]);
		press(m, "Escape");
		expect(m.isOpen).toBe(true);
		expect(m.inputEl.value).toBe("");
	});

	it("gives way to a key you saved on ⌘⇧↵ before it was this action's: that action still runs there", () => {
		const { m, asked, created } = modal([item(KITCHEN)], {
			keys: { create: { mods: ["Mod", "Shift"], key: "Enter" } },
		});
		background(m);
		expect(created).toEqual(["kitchen"]);
		expect(asked).toEqual([]);
	});

	it("closes the ⌘K panel first when it is open", () => {
		const { m, asked } = modal([item(KITCHEN)]);
		press(m, "k", ["Mod"]);
		expect(document.querySelector(".jet-act")).not.toBeNull();
		background(m);
		expect(document.querySelector(".jet-act")).toBeNull();
		expect(asked).toHaveLength(1);
		expect(m.isOpen).toBe(true);
	});
});

describe("the hint for Open in background", () => {
	it("follows the Open hint while a result is selected", () => {
		modal([item(KITCHEN)]);
		expect(hints()).toEqual(["↵Open", "⌘⇧↵Background", "⌘↵New tab"]);
	});

	it("follows Open's hint whichever row is selected, as New tab's does", () => {
		const { m } = modal([{ type: "search", query: "kitchen tiles" }, item(KITCHEN)]);
		expect(hints()).toEqual(["↵Open", "⌘⇧↵Background", "⌘↵New tab"]);
		press(m, "ArrowDown");
		expect(hints()).toEqual(["↵Open", "⌘⇧↵Background", "⌘↵New tab"]);
	});

	it("leaves the footer as it is when a later answer changes which row is selected", () => {
		const { repaint } = modal([{ type: "notice", title: "No results" }]);
		const drawn = [...document.querySelectorAll(".jet-ht")];
		repaint([item(KITCHEN)]);
		repaint([{ type: "notice", title: "No results" }]);
		// The same hints, not drawn again: typing redraws the footer no more often than before.
		expect([...document.querySelectorAll(".jet-ht")]).toEqual(drawn);
		expect(drawn.every((h) => h.isConnected)).toBe(true);
	});

	it("is not shown when ⌘⇧↵ runs a key you saved for another action before", () => {
		modal([item(KITCHEN)], { keys: { create: { mods: ["Mod", "Shift"], key: "Enter" } } });
		expect(hints()).toEqual(["↵Open", "⌘↵New tab"]);
	});
});

describe("Open in background in the ⌘K panel", () => {
	it("opens the note the panel is for, even when the results changed under it", () => {
		const { m, asked, repaint } = modal([item(KITCHEN), item(TILES)]);
		press(m, "k", ["Mod"]);
		// A later answer without the panel's note selected (it is gone from the list, then back second).
		repaint([item(TILES)]);
		repaint([item(TILES), item(KITCHEN)]);
		expect(document.querySelector(".jet-row.is-selected .jet-rt")?.textContent).toBe("Floor tiles");
		press(m, "ArrowDown");
		press(m, "Enter");
		expect(asked.map(([p]) => p)).toEqual([KITCHEN]);
		expect(mark("Kitchen Renovation")?.textContent).toBe("Opened");
		expect(mark("Floor tiles")).toBeNull();
	});

	it("opens as ⌘⇧↵ does: the panel closes, Jet stays open, the row is marked", () => {
		const { m, asked, acted } = modal([item(TILES, { hit: { terms: ["tiles"], offset: 10 } })]);
		press(m, "k", ["Mod"]);
		press(m, "ArrowDown");
		press(m, "Enter");
		expect(acted).toEqual([]);
		expect(asked).toEqual([[TILES, { offset: 10, len: 0 }]]);
		expect(document.querySelector(".jet-act")).toBeNull();
		expect(m.isOpen).toBe(true);
		expect(mark("Floor tiles")?.textContent).toBe("Opened");
	});
});

describe("opening a result in the background", () => {
	it("opens a new tab that is not made active, and says so", async () => {
		const { host, asked, newLeaf } = setup([new Leaf(KITCHEN)], null);
		expect(host.background(TILES)).toBe(true);
		await settle();
		expect(asked).toEqual(["getLeaf tab"]);
		expect(newLeaf.calls).toEqual([`openFile ${TILES} {"active":false}`]);
	});

	it("goes to the hit in it: the line, then the match selected", async () => {
		const { host, newLeaf } = setup([], null);
		host.background(TILES, { offset: 10, len: 5 });
		await settle();
		expect(newLeaf.calls).toEqual([
			`openFile ${TILES} {"eState":{"line":1},"active":false}`,
			`select ${JSON.stringify([
				{ line: 1, ch: 4 },
				{ line: 1, ch: 9 },
			])}`,
		]);
	});

	it("opens no second tab for a note already open in one, with Switch to opened tab on", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
		const { host, asked } = setup(tabs, tabs[0] ?? null);
		expect(host.background(KITCHEN)).toBe(false);
		expect(host.background(TILES)).toBe(false);
		await settle();
		expect(asked).toEqual([]);
	});

	it("opens it in a new tab like any other note with the setting off", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
		const { host, asked } = setup(tabs, tabs[0] ?? null, { switchTab: false });
		expect(host.background(KITCHEN)).toBe(true);
		await settle();
		expect(asked).toEqual(["getLeaf tab"]);
	});

	it("opens a document in the system's app; a PDF at its page and a picture in a tab behind", async () => {
		const { host, asked, newLeaf } = setup([], null);
		expect(host.background(QUOTE)).toBe(true);
		expect(host.background(MANUAL, { page: 4 })).toBe(true);
		expect(host.background(PHOTO)).toBe(true);
		await settle();
		expect(asked).toEqual([`system ${QUOTE}`, "getLeaf tab", "getLeaf tab"]);
		expect(newLeaf.calls).toEqual([
			`openFile ${MANUAL} {"eState":{"subpath":"#page=4"},"active":false}`,
			`openFile ${PHOTO} {"active":false}`,
		]);
	});

	it("keeps the tab you are in the active one when new tabs are focused (Always focus new tabs)", async () => {
		const tabs = [new Leaf(KITCHEN)];
		const { host, asked, newLeaf, app } = setup(tabs, tabs[0] ?? null);
		const ws = app.workspace as unknown as Record<string, unknown>;
		let recent: unknown = tabs[0];
		ws.getMostRecentLeaf = () => recent;
		ws.getLeaf = (how: unknown) => {
			asked.push(`getLeaf ${String(how)}`);
			recent = newLeaf;
			return newLeaf;
		};
		expect(host.background(TILES)).toBe(true);
		recent = tabs[0];
		expect(host.background(PHOTO)).toBe(true);
		await settle();
		expect(asked).toEqual([
			"getLeaf tab",
			'activate 0 {"focus":false}',
			"getLeaf tab",
			'activate 0 {"focus":false}',
		]);
		expect(newLeaf.calls).toEqual([`openFile ${TILES} {"active":false}`, `openFile ${PHOTO} {"active":false}`]);
	});

	it("opens no second tab for a PDF already open in one", () => {
		const tabs = [new Leaf(KITCHEN), new Leaf(MANUAL)];
		const { host, asked } = setup(tabs, tabs[0] ?? null);
		expect(host.background(MANUAL, { page: 4 })).toBe(false);
		expect(asked).toEqual([]);
	});

	it("opens nothing for a file Jet never hands on, or one gone from the vault", () => {
		const { host, asked } = setup([], null);
		const said = Notice.shown.length;
		expect(host.background(SCRIPT)).toBe(false);
		expect(host.background("Projects/Gone.md")).toBe(false);
		expect(asked).toEqual([`explorer ${SCRIPT}`]);
		expect(Notice.shown.slice(said)).toEqual([
			"Jet does not open clean.command: it is shown in the file explorer.",
			"“Gone” is no longer in the vault.",
		]);
	});
});

describe("Open in background in the ⌘K actions", () => {
	it("follows Open in a new window, with its key, for a note and for a file", () => {
		const { host } = setup([], null);
		for (const path of [KITCHEN, MANUAL]) {
			const all = host.actions(path);
			const i = all.findIndex((a) => a.id === "window");
			expect(all[i + 1]).toEqual({
				id: "background",
				label: "Open in background",
				icon: "square-arrow-down-right",
				key: "⌘⇧↵",
				group: 0,
			});
		}
	});

	it("shows no key when its key runs a key you saved for another action before", () => {
		const { host } = setup([], null, { keys: { create: { mods: ["Mod", "Shift"], key: "Enter" } } });
		for (const path of [KITCHEN, MANUAL]) {
			const row = host.actions(path).find((a) => a.id === "background");
			expect(row?.label).toBe("Open in background");
			expect(row?.key).toBeUndefined();
		}
	});
});

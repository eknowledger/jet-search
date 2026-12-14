import { afterEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import { type Entry, type HintState, JetModal, type ModalHost } from "../src/modal/jet-modal";
import type { OpenTabs } from "../src/tabs/watch";

const KITCHEN = "Projects/Kitchen Renovation.md";
const TILES = "Projects/Floor tiles.md";
const BUDGET = "Projects/Budget tracker.md";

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

/** Open tabs as the modal sees them: counts, the current tab's note, and the watch's calls. */
const tabsOf = (counts: Record<string, number>, here: string | null = null) => {
	const log: string[] = [];
	let changed: () => void = () => {};
	const state = { counts: new Map(Object.entries(counts)), here };
	const tabs: OpenTabs = {
		watch: (cb) => {
			log.push("watch");
			changed = cb;
			return () => log.push("stop");
		},
		count: (p) => state.counts.get(p) ?? 0,
		switches: (p) => state.here !== p && state.counts.has(p),
	};
	return { tabs, log, state, change: () => changed() };
};

const setup = (entries: Entry[], tabs?: OpenTabs) => {
	const states: HintState[] = [];
	const log: string[] = [];
	const host: ModalHost = {
		placeholder: "",
		list: (_t, paint) => {
			log.push("paint");
			paint(entries);
		},
		open: () => {},
		hints: (_t, st = {}) => {
			states.push(st);
			return [["↵", st.switchTab ? "Switch to tab" : "Open"]];
		},
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		...(tabs ? { openTabs: () => tabs } : {}),
	};
	const m = new JetModal(new App() as never, host, "kitchen");
	return { m, states, log };
};

const row = (title: string): HTMLElement | undefined =>
	[...document.querySelectorAll<HTMLElement>(".jet-row")].find(
		(r) => r.querySelector(".jet-rt")?.textContent === title,
	);
const mark = (title: string) => row(title)?.querySelector(".jet-l2 .jet-open");
const press = (m: JetModal, key: string) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, []);
const footer = () => document.querySelector(".jet-ht")?.textContent;

afterEach(() => document.body.replaceChildren());

describe("results already open in a tab", () => {
	it("show a tab icon and Already open at the end of their second line", () => {
		const t = tabsOf({ [BUDGET]: 1 });
		setup([item(KITCHEN), item(BUDGET)], t.tabs).m.open();
		expect(mark("Kitchen Renovation")).toBeNull();
		const m = mark("Budget tracker");
		expect(m?.textContent).toBe("Already open");
		expect(m?.querySelector(".jet-open-ico")?.getAttribute("data-icon")).toBe("app-window");
		expect(m?.querySelector(".jet-open-n")).toBeNull();
		expect(row("Budget tracker")?.querySelector(".jet-l2")?.lastElementChild).toBe(m);
	});

	it("put a count badge on the icon when open in two tabs or more; the text stays Already open", () => {
		const t = tabsOf({ [KITCHEN]: 2 });
		setup([item(KITCHEN)], t.tabs).m.open();
		const m = mark("Kitchen Renovation");
		expect(m?.querySelector(".jet-open-ico .jet-open-n")?.textContent).toBe("2");
		expect(m?.classList.contains("has-count")).toBe(true);
		expect(m?.querySelector(".jet-open-t")?.textContent).toBe("Already open");
		expect(m?.getAttribute("aria-label")).toBe("Already open in 2 tabs");
	});

	it("are marked in content rows too, after the +N more", () => {
		const t = tabsOf({ [TILES]: 1 });
		setup([item(TILES, { excerpt: { text: "The tiles", marks: [], more: 2 } })], t.tabs).m.open();
		const l2 = row("Floor tiles")?.querySelector(".jet-l2");
		expect(l2?.lastElementChild?.classList.contains("jet-open")).toBe(true);
	});

	it("leave dimmed rows and a file's page rows unmarked", () => {
		const t = tabsOf({ [KITCHEN]: 1, "Manuals/Oven.pdf": 1 });
		const page = { kind: "pdf", pages: 9, page: 4, units: [], sub: true } as const;
		setup([item(KITCHEN, { dim: true }), item("Manuals/Oven.pdf", { file: page })], t.tabs).m.open();
		expect(document.querySelectorAll(".jet-row")).toHaveLength(2);
		expect(document.querySelector(".jet-open")).toBeNull();
	});

	it("are not marked with the setting off (the host offers no tabs)", () => {
		setup([item(KITCHEN)]).m.open();
		expect(document.querySelector(".jet-open")).toBeNull();
	});

	it("read the tabs once when the window opens, before the first paint, and let go when it closes", () => {
		const t = tabsOf({});
		const { m, log } = setup([item(KITCHEN)], t.tabs);
		m.open();
		expect([...t.log, ...log]).toEqual(["watch", "paint"]);
		type(m, "kitchen r");
		type(m, "kitchen re");
		expect(t.log).toEqual(["watch"]);
		m.close();
		expect(t.log).toEqual(["watch", "stop"]);
	});

	it("follow a layout change while the window is open: marks and the ↵ hint", () => {
		const t = tabsOf({});
		setup([item(KITCHEN), item(TILES)], t.tabs).m.open();
		expect(mark("Kitchen Renovation")).toBeNull();
		expect(footer()).toBe("↵Open");
		t.state.counts.set(KITCHEN, 2);
		t.change();
		expect(mark("Kitchen Renovation")?.querySelector(".jet-open-n")?.textContent).toBe("2");
		expect(footer()).toBe("↵Switch to tab");
		t.state.counts.delete(KITCHEN);
		t.change();
		expect(mark("Kitchen Renovation")).toBeNull();
		expect(footer()).toBe("↵Open");
	});
});

const type = (m: JetModal, text: string) => {
	m.inputEl.value = text;
	m.inputEl.dispatchEvent(new Event("input"));
};

describe("the ↵ hint for a result open in another tab", () => {
	it("asks for Switch to tab while that row is selected, and Open on the others", () => {
		const t = tabsOf({ [TILES]: 1 });
		const { m, states } = setup([item(KITCHEN), item(TILES)], t.tabs);
		m.open();
		expect(states.at(-1)?.switchTab).toBeUndefined();
		press(m, "ArrowDown");
		expect(states.at(-1)?.switchTab).toBe(true);
		expect(footer()).toBe("↵Switch to tab");
	});

	it("keeps Open when the current tab shows the note, even if another tab does too", () => {
		const t = tabsOf({ [KITCHEN]: 2 }, KITCHEN);
		const { m, states } = setup([item(KITCHEN)], t.tabs);
		m.open();
		expect(states.at(-1)?.switchTab).toBeUndefined();
		expect(mark("Kitchen Renovation")).not.toBeNull();
	});
});

describe("the ⌘K panel on a result open in another tab", () => {
	it("tells the host, so its first action reads Switch to tab, as ↵ does", () => {
		const t = tabsOf({ [TILES]: 1 });
		const asked: Array<[string, boolean | undefined]> = [];
		const { m } = setup([item(KITCHEN), item(TILES)], t.tabs);
		const host = (m as unknown as { host: ModalHost }).host;
		host.actions = (path, switchTab) => {
			asked.push([path, switchTab]);
			return [{ id: "open", label: switchTab ? "Switch to tab" : "Open", icon: "file", group: 0 }];
		};
		host.act = () => false;
		m.open();
		press(m, "ArrowDown");
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("k", ["Mod"]);
		expect(asked).toEqual([[TILES, true]]);
		expect(document.querySelector(".jet-act .jet-actn")?.textContent).toBe("Switch to tab");
	});
});

describe("an open ⌘K panel when you go to another tab", () => {
	it("relabels its first action as ↵ now does, and keeps the rest and the selection", () => {
		const t = tabsOf({ [TILES]: 1 });
		const { m } = setup([item(TILES)], t.tabs);
		const host = (m as unknown as { host: ModalHost }).host;
		host.actions = (_path, switchTab) => [
			{ id: "open", label: switchTab ? "Switch to tab" : "Open", icon: "file", group: 0 },
			{ id: "copy-link", label: "Copy wikilink", icon: "link", group: 1 },
		];
		host.act = () => false;
		m.open();
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("k", ["Mod"]);
		const names = () => [...document.querySelectorAll(".jet-act .jet-actn")].map((x) => x.textContent);
		expect(names()).toEqual(["Switch to tab", "Copy wikilink"]);
		press(m, "ArrowDown");
		// You go to the tab that shows it: ↵ would stay there.
		t.state.here = TILES;
		t.change();
		expect(names()).toEqual(["Open", "Copy wikilink"]);
		expect(document.querySelector(".jet-act .is-selected .jet-actn")?.textContent).toBe("Copy wikilink");
	});
});

describe("an open, filtered ⌘K panel when you go to another tab", () => {
	it("filters the relabelled action by what is typed, and asks the host only when the label flips", () => {
		const t = tabsOf({ [TILES]: 1 });
		const { m } = setup([item(TILES)], t.tabs);
		const host = (m as unknown as { host: ModalHost }).host;
		let asked = 0;
		host.actions = (_path, switchTab) => {
			asked++;
			return [
				{ id: "open", label: switchTab ? "Switch to tab" : "Open", icon: "file", group: 0 },
				{ id: "other", label: "Open in new tab", icon: "app-window", group: 0 },
			];
		};
		host.act = () => false;
		m.open();
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("k", ["Mod"]);
		const q = document.querySelector<HTMLInputElement>(".jet-actq");
		if (!q) throw new Error("no panel");
		q.value = "open";
		q.dispatchEvent(new Event("input"));
		const names = () => [...document.querySelectorAll(".jet-act .jet-actn")].map((x) => x.textContent);
		expect(names()).toEqual(["Open in new tab"]);
		t.change();
		expect(asked).toBe(1);
		t.state.here = TILES;
		t.change();
		expect(asked).toBe(2);
		expect(names()).toEqual(["Open", "Open in new tab"]);
		expect(document.querySelector(".jet-act .is-selected .jet-actn")?.textContent).toBe("Open in new tab");
	});
});

import { describe, expect, it } from "vitest";
import { App, FileView, MarkdownView, TFile } from "obsidian";
import { type JetData, normalizeData } from "../src/data";
import { JetHost } from "../src/host";
import { type Entry, JetModal } from "../src/modal/jet-modal";
import type { Search } from "../src/search";

const KITCHEN = "Projects/Kitchen Renovation.md";
const TILES = "Projects/Floor tiles.md";
const MANUAL = "Manuals/Oven.pdf";
const MAIN_WIN = { name: "main window" };
const POP_WIN = { name: "pop-out" };
const SAVED = "Intro\nThe tiles for the floor\n";

/** A tab: what it shows, its window, and what was asked of it. */
class Leaf {
	readonly calls: string[] = [];
	/** The editor's text: the saved file's, or more when typed and not saved yet. */
	buffer = SAVED;
	readonly isDeferred = false;
	readonly view: FileView & {
		getMode: () => string;
		editor: { setSelection(a: unknown, b: unknown): void; scrollIntoView(): void; getValue(): string };
	};
	constructor(
		path: string,
		readonly win: unknown = MAIN_WIN,
		readonly activeTime = 0,
	) {
		const v = new MarkdownView() as Leaf["view"];
		v.file = new TFile(path);
		v.getMode = () => "source";
		v.editor = {
			setSelection: (a, b) => void this.calls.push(`select ${JSON.stringify([a, b])}`),
			scrollIntoView: () => {},
			getValue: () => this.buffer,
		};
		this.view = v;
	}
	getRoot(): unknown {
		return { r: "root" };
	}
	getContainer(): { win: unknown } {
		return { win: this.win };
	}
	getViewState(): { type: string; state: Record<string, unknown> } {
		return { type: "markdown", state: { file: this.view.file?.path } };
	}
	openFile(f: TFile, state?: unknown): Promise<void> {
		this.calls.push(`openFile ${f.path}${state ? ` ${JSON.stringify(state)}` : ""}`);
		return Promise.resolve();
	}
}

/** Jet's host over a workspace with these tabs; `here` is the tab you are in. */
const setup = (leaves: Leaf[], here: Leaf | null, settings: Partial<JetData["settings"]> = {}) => {
	const app = new App();
	for (const p of [KITCHEN, TILES, MANUAL]) app.vault.files.set(p, new TFile(p));
	app.vault.cachedRead = async () => SAVED;
	const asked: string[] = [];
	const ws = app.workspace as unknown as Record<string, unknown>;
	ws.iterateAllLeaves = (cb: (l: Leaf) => void) => leaves.forEach(cb);
	ws.getMostRecentLeaf = () => here;
	ws.revealLeaf = async (l: Leaf) => void asked.push(`reveal ${leaves.indexOf(l)}`);
	// The active view: the tab you are in, or a sidebar when focus is there; what an action then works on.
	const focus = { leaf: here as Leaf | null };
	const SIDEBAR = new Leaf(TILES);
	// As Jet's window does as it closes, right after a result is opened or an action runs (before anything
	// they wait for): focus back where it was when Jet opened, here a sidebar's search box.
	const closeFromSidebar = () => void (focus.leaf = SIDEBAR);
	ws.setActiveLeaf = (l: Leaf, p: unknown) => {
		focus.leaf = l;
		asked.push(`activate ${leaves.indexOf(l)} ${JSON.stringify(p)}`);
	};
	const newLeaf = new Leaf("");
	ws.getLeaf = (how: unknown) => {
		asked.push(`getLeaf ${String(how)}`);
		return newLeaf;
	};
	ws.openLinkText = async (link: string, _from: string, how: unknown) =>
		void asked.push(`openLinkText ${link} ${String(how)}`);
	const data = normalizeData({ settings });
	const host = new JetHost(
		app as never,
		() => data,
		() => {},
		() => data.settings.newTab,
		() => ({}) as Search,
	);
	return { host, asked, newLeaf, data, app, focus, leaves, SIDEBAR, closeFromSidebar };
};

const setupWithApp = setup;

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("↵ on a result already open in a tab", () => {
	it("brings that tab forward and opens nothing new", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
		const { host, asked } = setup(tabs, tabs[0] ?? null);
		host.open(KITCHEN, "default");
		await settle();
		expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}']);
		// A title hit: the tab is shown as it was, not opened again.
		expect(tabs[1]?.calls).toEqual([]);
		expect(tabs[0]?.calls).toEqual([]);
	});

	it("goes to the hit in that tab: the line, then the match selected", async () => {
		const tabs = [new Leaf(KITCHEN), new Leaf(TILES)];
		const { host, asked } = setup(tabs, tabs[0] ?? null);
		host.open(TILES, "default", { offset: 10, len: 5 });
		await settle();
		expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}']);
		expect(tabs[1]?.calls).toEqual([
			`openFile ${TILES} {"eState":{"line":1}}`,
			`select ${JSON.stringify([
				{ line: 1, ch: 4 },
				{ line: 1, ch: 9 },
			])}`,
		]);
	});

	it("finds the hit's line in the tab's own text when it has edits not saved yet", async () => {
		const tabs = [new Leaf(KITCHEN), new Leaf(TILES)];
		const t = tabs[1] as Leaf;
		// Two lines typed above the hit since the last save: the offset counts them.
		t.buffer = "New line\nAnother\nIntro\nThe tiles for the floor\n";
		const { host } = setup(tabs, tabs[0] ?? null);
		host.open(TILES, "default", { offset: 27, len: 5 });
		await settle();
		expect(t.calls).toEqual([
			`openFile ${TILES} {"eState":{"line":3}}`,
			`select ${JSON.stringify([
				{ line: 3, ch: 4 },
				{ line: 3, ch: 9 },
			])}`,
		]);
	});

	it("stays in the current tab when it shows the note, and goes to the hit there, even with new tabs on", async () => {
		const tabs = [new Leaf(KITCHEN, MAIN_WIN, 900), new Leaf(TILES, MAIN_WIN, 100)];
		const { host, asked } = setup(tabs, tabs[1] ?? null, { newTab: true });
		host.open(TILES, "default", { line: 1, ch: 4, len: 5 });
		await settle();
		// Revealing the tab you are in changes nothing; it is then focused, as focus may be in a sidebar.
		expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}']);
		expect(tabs[1]?.calls[0]).toBe(`openFile ${TILES} {"eState":{"line":1}}`);
	});

	it("ends with focus in the tab you are in when Jet was opened from a sidebar", async () => {
		const tabs = [new Leaf(KITCHEN), new Leaf(TILES)];
		const { host, focus, closeFromSidebar } = setup(tabs, tabs[0] ?? null);
		host.open(KITCHEN, "default");
		closeFromSidebar();
		await settle();
		expect(focus.leaf).toBe(tabs[0]);
	});

	it("switches with Open in a new tab on, rather than opening another tab", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
		const { host, asked } = setup(tabs, tabs[0] ?? null, { newTab: true });
		host.open(KITCHEN, "default");
		await settle();
		expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}']);
	});

	it("brings a pop-out forward when the only copy is there", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN, POP_WIN)];
		const { host, asked } = setup(tabs, tabs[0] ?? null);
		host.open(KITCHEN, "default");
		await settle();
		expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}']);
	});

	it("opens a PDF's tab at the page of the hit", async () => {
		const tabs = [new Leaf(KITCHEN), new Leaf(MANUAL)];
		const { host, asked } = setup(tabs, tabs[0] ?? null);
		host.open(MANUAL, "default", { page: 4 });
		await settle();
		expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}']);
		expect(tabs[1]?.calls).toEqual([`openFile ${MANUAL} {"eState":{"subpath":"#page=4"}}`]);
	});

	it("opens as before with the setting off", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
		const { host, asked, newLeaf } = setup(tabs, tabs[0] ?? null, { switchTab: false });
		host.open(KITCHEN, "default");
		await settle();
		expect(asked).toEqual(["getLeaf false"]);
		expect(newLeaf.calls).toEqual([`openFile ${KITCHEN}`]);
	});

	it("still opens another view on ⌘↵ and ⌘⌥↵", async () => {
		for (const [how, leafHow] of [
			["other", "tab"],
			["split", "split"],
		] as const) {
			const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
			const { host, asked, newLeaf } = setup(tabs, tabs[0] ?? null);
			host.open(KITCHEN, how);
			await settle();
			expect(asked).toEqual([`getLeaf ${leafHow}`]);
			expect(newLeaf.calls).toEqual([`openFile ${KITCHEN}`]);
		}
	});

	it("opens as usual when no tab shows the note", async () => {
		const tabs = [new Leaf(TILES)];
		const { host, asked } = setup(tabs, tabs[0] ?? null);
		host.open(KITCHEN, "default");
		await settle();
		expect(asked).toEqual(["getLeaf false"]);
	});
});

describe("⌘K's Search in this note and Show backlinks on a note already open in a tab", () => {
	/**
	 * The host with the in-note search and the backlinks command recorded in `asked`, each with what is
	 * active when it runs (both work on the active view): a tab's index, "new" for a new leaf, or "sidebar".
	 */
	const withActions = (tabs: Leaf[], here: Leaf | null, settings: Partial<JetData["settings"]> = {}) => {
		const s = setup(tabs, here, settings);
		const active = (): string => {
			const l = s.focus.leaf;
			if (l === s.SIDEBAR) return "sidebar";
			if (l === s.newLeaf) return "new";
			return String(s.leaves.indexOf(l as Leaf));
		};
		// Opening a note in a leaf makes it the active one, as Obsidian does.
		const open = s.newLeaf.openFile.bind(s.newLeaf);
		s.newLeaf.openFile = (f, st) => {
			s.focus.leaf = s.newLeaf;
			return open(f, st);
		};
		s.host.inNote = () => void s.asked.push(`in-note in ${active()}`);
		(s.app as unknown as Record<string, unknown>).commands = {
			executeCommandById: (id: string) => s.asked.push(`command ${id} in ${active()}`) > 0,
		};
		return s;
	};

	for (const [id, ran] of [
		["in-note", "in-note"],
		["backlinks", "command backlink:open-backlinks"],
	] as const) {
		it(`${id}: brings that tab forward, then runs there, and leaves the current tab as it is`, async () => {
			const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
			const { host, asked, newLeaf } = withActions(tabs, tabs[0] ?? null);
			expect(host.act(id, KITCHEN)).toBe(true);
			await settle();
			expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}', `${ran} in 1`]);
			expect([tabs[0]?.calls, tabs[1]?.calls, newLeaf.calls]).toEqual([[], [], []]);
		});

		it(`${id}: runs in the current tab when it shows the note, even with new tabs on`, async () => {
			const tabs = [new Leaf(KITCHEN), new Leaf(TILES)];
			const { host, asked, newLeaf } = withActions(tabs, tabs[0] ?? null, { newTab: true });
			host.act(id, KITCHEN);
			await settle();
			expect(asked).toEqual(["reveal 0", 'activate 0 {"focus":true}', `${ran} in 0`]);
			expect(newLeaf.calls).toEqual([]);
		});

		it(`${id}: runs in the current tab that shows the note when Jet was opened from a sidebar`, async () => {
			const tabs = [new Leaf(KITCHEN), new Leaf(TILES)];
			const { host, asked, closeFromSidebar } = withActions(tabs, tabs[0] ?? null);
			host.act(id, KITCHEN);
			closeFromSidebar();
			await settle();
			expect(asked).toEqual(["reveal 0", 'activate 0 {"focus":true}', `${ran} in 0`]);
		});

		it(`${id}: opens the note as before when no tab shows it, or with the setting off`, async () => {
			for (const [tabs, settings] of [
				[[new Leaf(TILES)], {}],
				[[new Leaf(TILES), new Leaf(KITCHEN)], { switchTab: false }],
			] as const) {
				const { host, asked, newLeaf } = withActions([...tabs], tabs[0] ?? null, settings);
				host.act(id, KITCHEN);
				await settle();
				expect(asked).toEqual(["getLeaf false", `${ran} in new`]);
				expect(newLeaf.calls).toEqual([`openFile ${KITCHEN}`]);
			}
		});
	}
});

describe("⌘K's first action on a result open in another tab", () => {
	it("reads Switch to tab in place of Open, for a note and for a file", () => {
		const { host } = setup([], null);
		for (const path of [KITCHEN, MANUAL]) {
			expect(host.actions(path, true)[0]?.label).toBe("Switch to tab");
			expect(host.actions(path)[0]?.label).toBe("Open");
		}
	});
});

describe("the ↵ hint for a result open in another tab", () => {
	it("reads Switch to tab for a note, in place of Open, wherever ↵ is offered", () => {
		const { host } = setup([], null);
		for (const st of [{}, { chip: "Cobalt" }, { suggest: "Cobalt" }, { widened: "Cobalt" }]) {
			const hints = host.hints("kitchen", { ...st, switchTab: true });
			expect(hints.find(([k]) => k === "↵")?.[1]).toBe("Switch to tab");
			expect(host.hints("kitchen", st).find(([k]) => k === "↵")?.[1]).toBe("Open");
		}
	});

	it("reads Switch to tab for a file, in place of Open at page", () => {
		const { host } = setup([], null);
		expect(host.hints("oven", { file: true, switchTab: true })[0]).toEqual(["↵", "Switch to tab"]);
		expect(host.hints("oven", { file: true })[0]).toEqual(["↵", "Open at page"]);
	});
});

describe("the open tabs the window is told about", () => {
	/** Layout-change and rename listeners on the mock workspace and vault, and their removal. */
	const listening = (app: App) => {
		const on = new Map<string, () => void>();
		const off: string[] = [];
		for (const [name, target] of [
			["workspace", app.workspace],
			["vault", app.vault],
		] as const) {
			const t = target as unknown as Record<string, unknown>;
			t.on = (event: string, cb: () => void) => {
				on.set(`${name} ${event}`, cb);
				return { name: `${name} ${event}` };
			};
			t.offref = (ref: { name: string }) => void off.push(ref.name);
		}
		return { on, off };
	};

	it("are none with the setting off: nothing is read or listened to", () => {
		const { host } = setup([new Leaf(KITCHEN)], null, { switchTab: false });
		expect(host.openTabs()).toBeNull();
	});

	it("are read when the window opens, again on a layout change or the rename of an open note, until it closes", () => {
		const tabs = [new Leaf(KITCHEN), new Leaf(KITCHEN), new Leaf(TILES)];
		const { host, app } = setupWithApp(tabs, tabs[2] ?? null);
		const ev = listening(app);
		const t = host.openTabs();
		if (!t) throw new Error("no tabs");
		let changes = 0;
		const stop = t.watch(() => changes++);
		expect([t.count(KITCHEN), t.count(TILES), t.count(MANUAL)]).toEqual([2, 1, 0]);
		expect([t.switches(KITCHEN), t.switches(TILES)]).toEqual([true, false]);
		tabs.splice(1, 2, new Leaf(MANUAL));
		ev.on.get("workspace layout-change")?.();
		expect([t.count(KITCHEN), t.count(TILES), t.count(MANUAL), changes]).toEqual([1, 0, 1, 1]);
		// A rename changes what an open tab shows; a rename of a note no tab shows changes nothing.
		const rename = ev.on.get("vault rename") as unknown as (f: unknown, old: string) => void;
		rename(new TFile("Archive/Floor tiles.md"), TILES);
		expect(changes).toBe(1);
		rename(new TFile("Archive/Oven.pdf"), MANUAL);
		expect(changes).toBe(2);
		stop();
		expect(ev.off.sort()).toEqual(["vault rename", "workspace active-leaf-change", "workspace layout-change"]);
	});

	it("follow the tab you are in when you go to another one, a pop-out's too, while the window is open", () => {
		const tabs = [new Leaf(KITCHEN), new Leaf(TILES, POP_WIN)];
		let here: Leaf | null = tabs[0] ?? null;
		const { host, app } = setupWithApp(tabs, null);
		(app.workspace as unknown as Record<string, unknown>).getMostRecentLeaf = () => here;
		const ev = listening(app);
		const t = host.openTabs();
		if (!t) throw new Error("no tabs");
		let changes = 0;
		t.watch(() => changes++);
		expect([t.switches(KITCHEN), t.switches(TILES)]).toEqual([false, true]);
		here = tabs[1] ?? null;
		ev.on.get("workspace active-leaf-change")?.();
		expect([t.switches(KITCHEN), t.switches(TILES), changes]).toEqual([true, false, 1]);
		// Focus moving within the same tab (or to a view that is not a tab) changes nothing to tell.
		ev.on.get("workspace active-leaf-change")?.();
		expect(changes).toBe(1);
	});
});

describe("the number keys on a result already open in a tab", () => {
	it("⌃1 brings that tab forward, as ↵ does", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
		const { host, asked, app } = setup(tabs, tabs[0] ?? null, {
			keys: { openNth: { mods: ["Ctrl"], key: "1" } },
		});
		expect(host.keys().nth).toBe("Ctrl");
		const row: Entry = {
			type: "item",
			path: KITCHEN,
			title: "Kitchen Renovation",
			titleRanges: [],
			crumb: "Projects",
			meta: "",
			icon: "file-text",
		};
		const m = new JetModal(
			app as never,
			{
				placeholder: "",
				list: (_t, paint) => paint([row]),
				open: (p, how, at) => host.open(p, how, at),
				hints: () => [],
				closed: () => {},
				previewOn: () => false,
				setPreviewOn: () => {},
				keys: () => host.keys(),
				openTabs: () => host.openTabs(),
			},
			"kitchen",
		);
		m.open();
		const list = document.querySelector<HTMLElement>(".jet-list") as HTMLElement;
		Object.defineProperty(list, "clientHeight", { configurable: true, get: () => 300 });
		const at = (top: number, height: number) => () => ({ top, bottom: top + height, height }) as DOMRect;
		list.getBoundingClientRect = at(0, 300);
		(list.querySelector(".jet-row") as HTMLElement).getBoundingClientRect = at(0, 44);
		(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press("1", ["Ctrl"]);
		await settle();
		expect(asked).toEqual(["reveal 1", 'activate 1 {"focus":true}']);
		expect(m.isOpen).toBe(false);
		document.body.replaceChildren();
	});
});

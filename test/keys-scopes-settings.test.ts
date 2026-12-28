/**
 * Fixes for several scopes, the keys and the drawn settings, each the
 * case that went wrong.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import JetSearchPlugin from "../src/main";
import { normalizeData } from "../src/data";
import { clashes, comboLabel, keyMap, refusal, setMac } from "../src/keys/keymap";
import { JetModal, type ModalHost } from "../src/modal/jet-modal";
import type { JetHost } from "../src/host";
import type { Scope } from "../src/scopes/model";
import { Search } from "../src/search";
import { drawScopeEditor } from "../src/settings/scope-editor";
import type { ScopesHost } from "../src/settings/scopes-page";
import { goTo, rowNamed, tabOf } from "./settings-ui";
import { edit } from "./box";
import { notesSearched } from "./searched-notes";

afterEach(() => {
	setMac(true);
	document.body.replaceChildren();
});

const loaded = async () => {
	const app = new App();
	(app.vault as unknown as { files: Map<string, TFile> }).files.set("A/One.md", new TFile("A/One.md"));
	const plugin = new JetSearchPlugin(app as never, { id: "jet-search", name: "Jet", version: "0.0.1" } as never);
	await plugin.onload();
	return { plugin, tab: tabOf(plugin) };
};

describe("Switch to opened tab in settings", () => {
	it("sits right after Open in a new tab, on, and says what ↵ and ⌘↵ do", async () => {
		const { tab } = await loaded();
		const el = goTo(tab, "open");
		const names = [...el.querySelectorAll(".setting-item-name")].map((n) => n.textContent);
		expect(names[names.indexOf("Open in a new tab") + 1]).toBe("Switch to opened tab");
		const row = rowNamed(el, "Switch to opened tab");
		expect(row?.querySelector(".setting-item-description")?.textContent).toBe(
			"If a result is already open in a tab, ↵ switches to that tab. ⌘↵ still opens a new tab.",
		);
		expect(row?.querySelector('[data-key="switchTab"]')?.classList.contains("is-enabled")).toBe(true);
	});

	it("says ⌘↵ opens in the same tab when Open in a new tab is on, and follows that switch", async () => {
		const { tab } = await loaded();
		const desc = () =>
			rowNamed(goTo(tab, "open"), "Switch to opened tab")?.querySelector(".setting-item-description")
				?.textContent;
		rowNamed(goTo(tab, "open"), "Open in a new tab")?.querySelector<HTMLElement>('[data-key="newTab"]')?.click();
		expect(desc()).toBe(
			"If a result is already open in a tab, ↵ switches to that tab. ⌘↵ still opens it in the same tab.",
		);
		rowNamed(goTo(tab, "open"), "Open in a new tab")?.querySelector<HTMLElement>('[data-key="newTab"]')?.click();
		expect(desc()).toBe("If a result is already open in a tab, ↵ switches to that tab. ⌘↵ still opens a new tab.");
	});

	it("keeps keyboard focus on Open in a new tab when flipping it draws the page again", async () => {
		const { tab } = await loaded();
		// In the page, as Obsidian shows it, so that it can take focus.
		document.body.append(tab.containerEl);
		const sw = rowNamed(goTo(tab, "open"), "Open in a new tab")?.querySelector<HTMLElement>('[data-key="newTab"]');
		sw?.focus();
		expect(sw?.ownerDocument.activeElement).toBe(sw);
		sw?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
		const now = tab.containerEl.ownerDocument.activeElement as HTMLElement | null;
		expect(now?.getAttribute("data-key")).toBe("newTab");
		expect(now?.isConnected).toBe(true);
	});

	it("turns off and on with its switch, and is saved", async () => {
		const { plugin, tab } = await loaded();
		const flip = () =>
			rowNamed(goTo(tab, "open"), "Switch to opened tab")
				?.querySelector<HTMLElement>('[data-key="switchTab"]')
				?.click();
		flip();
		expect(plugin.data.settings.switchTab).toBe(false);
		flip();
		expect(plugin.data.settings.switchTab).toBe(true);
	});
});

describe("keys in settings", () => {
	it("↺ does not put a default back onto a key another action has taken since", async () => {
		const { plugin, tab } = await loaded();
		tab.display();
		tab.setControlValue("key:actions", { mods: ["Mod"], key: "p" });
		tab.setControlValue("key:copyLink", { mods: ["Mod"], key: "k" });
		expect(plugin.data.settings.keys.copyLink).toEqual({ mods: ["Mod"], key: "k" });
		tab.setControlValue("key:actions", null);
		expect(plugin.data.settings.keys.actions).toEqual({ mods: ["Mod"], key: "p" });
		expect(tab.containerEl.querySelector(".jet-set-keymsg")?.textContent).toContain("Copy a link");
	});

	it("a key waiting for its press is let go when you change tab or search the settings", async () => {
		const { plugin, tab } = await loaded();
		goTo(tab, "open").querySelector<HTMLElement>('tr[data-action="open"] .jet-set-kbd')?.click();
		tab.containerEl.querySelector<HTMLElement>('.jet-set-tab[data-page="results"]')?.click();
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", metaKey: true }));
		expect(plugin.data.settings.keys.open).toBeUndefined();
		goTo(tab, "open").querySelector<HTMLElement>('tr[data-action="open"] .jet-set-kbd')?.click();
		const box = tab.containerEl.querySelector<HTMLInputElement>("input.jet-set-search");
		if (box) {
			box.value = "x";
			box.dispatchEvent(new Event("input"));
		}
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", metaKey: true }));
		expect(plugin.data.settings.keys.open).toBeUndefined();
	});

	it("↵ and ⇥ alone stay with Open and Accept (they also run the lists in the window)", () => {
		const m = keyMap({ open: { mods: ["Mod"], key: "o" } });
		expect(refusal(m, "create", { mods: [], key: "Enter" })).toContain("↵ alone");
		expect(refusal(m, "open", { mods: [], key: "Enter" })).toBeNull();
		expect(refusal(m, "filters", { mods: [], key: "Tab" })).toContain("⇥ alone");
	});

	it("off macOS, Ctrl is Mod: Ctrl+N is refused (kept for moving down), and shown once", () => {
		setMac(false);
		const m = keyMap();
		expect(refusal(m, "filters", { mods: ["Mod"], key: "n" })).toContain("kept for");
		expect(refusal(m, "filters", { mods: ["Ctrl"], key: "f" })).toBeNull();
		expect(comboLabel({ mods: ["Mod", "Ctrl"], key: "k" })).toBe("Ctrl+K");
	});

	it("search by meaning's progress redraws the tab only on its own page, keeping your typing in the search box", async () => {
		const { tab } = await loaded();
		document.body.appendChild(tab.containerEl);
		tab.display();
		const box = tab.containerEl.querySelector<HTMLInputElement>("input.jet-set-search");
		if (!box) throw new Error("no search box");
		box.focus();
		box.value = "dou";
		box.dispatchEvent(new Event("input"));
		box.setSelectionRange(3, 3);
		tab.progressChanged();
		expect(tab.containerEl.querySelector("input.jet-set-search")).toBe(box);
		tab.refresh();
		const again = tab.containerEl.querySelector<HTMLInputElement>("input.jet-set-search");
		expect(document.activeElement).toBe(again);
		expect(again?.value).toBe("dou");
		expect(again?.selectionStart).toBe(3);
	});
});

describe("several scopes handed to Obsidian Search", () => {
	it("writes them ORed; when one has no syntax there, writes none and names them all", () => {
		const app = new App();
		const describe = (id: string) =>
			id === "b" ? { name: "B", create: "" } : { name: id.toUpperCase(), create: "", query: `path:"${id}"` };
		const s = new Search(
			app as never,
			notesSearched(app as never),
			{} as never,
			{} as never,
			() => normalizeData(null),
			{
				ensure: () => {},
				membersOf: () => new Set(),
				describe,
			},
		);
		const row = (scope: string[]) =>
			(
				s as unknown as { coreRow(c: { text: string; scope: string[] }): { query: string; detail: string } }
			).coreRow({
				text: "plan",
				scope,
			});
		expect(row(["a", "c"]).query).toBe('((path:"a") OR (path:"c")) plan');
		const mixed = row(["a", "b"]);
		expect(mixed.query).toBe("plan");
		expect(mixed.detail).toContain("without A, B");
	});
});

describe("the scope editor", () => {
	it("says what “When typed” means once the name's mentions are counted, without redrawing the rest", async () => {
		let measured: { value: number; outside: number } | null = null;
		const s: Scope = {
			id: "g",
			name: "Garden",
			aliases: [],
			kind: "",
			rules: [],
			combine: "any",
			mode: "default",
			source: "manual",
		};
		const h = {
			app: new App(),
			scopes: () => [s],
			save: () => {},
			count: () => 1,
			ruleCount: () => 1,
			mentions: () => measured,
			changed: () => {},
			generate: () => {},
			canOpenPages: () => false,
			newCount: () => 0,
			everyMode: () => "suggest",
		} as unknown as ScopesHost;
		const el = document.body.createDiv();
		drawScopeEditor(el, h, s, () => {});
		const name = el.querySelector("input");
		expect(el.textContent).toContain("Checking how often");
		measured = { value: 0.2, outside: 3 };
		await new Promise((r) => setTimeout(r, 450));
		expect(el.textContent).toContain("is rare outside it");
		expect(el.querySelector("input")).toBe(name);
	});
});

describe("copy keys and key tooltips", () => {
	const item = {
		type: "item" as const,
		path: "A/One.md",
		title: "One",
		titleRanges: [],
		crumb: "",
		meta: "",
		icon: "file-text",
	};

	it("the copy keys: ⌘C a link, ⌘⇧C the URL, ⌘⌃C the path on disk (Ctrl+Alt+C off macOS)", () => {
		const m = keyMap();
		expect([m.copyLink, m.copyUrl, m.copyPath].map(comboLabel)).toEqual(["⌘C", "⌘⇧C", "⌘⌃C"]);
		expect(clashes(m)).toEqual([]);
		setMac(false);
		expect(comboLabel(keyMap().copyPath)).toBe("Ctrl+Alt+C");
		expect(clashes(keyMap())).toEqual([]);
	});

	it("a key saved before it became another action's default is shown as a clash, and not as changed", async () => {
		const { plugin, tab } = await loaded();
		plugin.data.settings.keys = {
			preview: { mods: ["Mod", "Shift"], key: "c" },
			copyLink: { mods: ["Mod"], key: "c" },
		};
		const el = goTo(tab, "open");
		expect(el.querySelector(".jet-set-keymsg")?.textContent).toContain("⌘⇧C is on two actions");
		expect(el.querySelector('tr[data-action="copyLink"] .jet-set-kbd.is-changed')).toBeNull();
	});

	it("⌘C copies a link to the note, but text you selected in the box is copied as usual", async () => {
		const copied: string[] = [];
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint) => paint([{ type: "header", label: "Results", count: 1 }, item]),
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			copyLink: (p) => copied.push(p),
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		const press = (k: string, mods: string[]) =>
			(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(k, mods);
		edit(m, "one two");
		m.box.select(0, 3);
		expect(press("c", ["Mod"])).toBe(false);
		expect(copied).toEqual([]);
		m.box.select(7);
		expect(press("c", ["Mod"])).toBe(true);
		expect(copied).toEqual(["A/One.md"]);
	});

	it("⌘⌃C copies the note's full path on disk; the ⌘K panel lists it with its key", async () => {
		const { plugin } = await loaded();
		(plugin.app.vault as unknown as { adapter: unknown }).adapter = {
			getFullPath: (p: string) => `/Vaults/demo/${p}`,
		};
		const written: string[] = [];
		const clip = navigator.clipboard;
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: (t: string) => (written.push(t), Promise.resolve()) },
		});
		try {
			const host = (plugin as unknown as { host: JetHost }).host;
			expect(host.actions("A/One.md").find((a) => a.id === "copy-path")).toMatchObject({
				label: "Copy file path",
				key: "⌘⌃C",
			});
			host.act("copy-path", "A/One.md");
			expect(written).toEqual(["/Vaults/demo/A/One.md"]);
		} finally {
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: clip });
		}
	});

	it("tooltips follow your keys: words or meaning, sort, filters, the preview's buttons", () => {
		const keys = keyMap({
			meaning: { mods: ["Mod"], key: "m" },
			sort: { mods: ["Mod", "Shift"], key: "o" },
			filters: { mods: ["Mod", "Alt"], key: "f" },
		});
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint) =>
				paint([
					{ type: "header", label: "Results", count: 2, mode: "words", sort: "Best match" },
					item,
					{ ...item, path: "B.md" },
				]),
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => true,
			setPreviewOn: () => {},
			keys: () => ({ map: keys, tap: "⇧⇧" }),
			meaning: { available: () => true, questions: () => "words" },
			filters: {
				values: () => [],
				tags: () => [],
				keys: () => [],
				scopes: () => [],
				complete: () => null,
				fix: () => null,
				preview: () => [],
			},
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		edit(m, "how do we ship it");
		const label = (sel: string) => document.querySelector(sel)?.getAttribute("aria-label");
		expect(label(".jet-h .jet-seg")).toBe("Words, meaning or both (⌘M)");
		expect(label(".jet-h .jet-sort")).toBe("Sort (⌘⇧O)");
		expect(label(".jet-fbtn")).toBe("Filters (⌘⌥F)");
		expect([...document.querySelectorAll(".jet-pb")].map((b) => b.getAttribute("aria-label"))).toEqual([
			"Copy link (⌘C)",
			"Open to the side (⌘⌥↵)",
			"Open (↵)",
		]);
	});
});

describe("by words and by meaning at once: the search and the settings", () => {
	it("one search asks both and paints them together, meaning's rows marked", async () => {
		const app = new App();
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		for (const p of ["A/One.md", "B/Two.md"]) files.set(p, new TFile(p));
		const client = {
			query: () =>
				Promise.resolve({ seq: 1, terms: ["ship"], hits: [{ path: "A/One.md", score: 1, matched: 1 }] }),
			nearest: () => Promise.resolve({ seq: 1, near: [{ path: "B/Two.md", score: 0.8 }], ms: 1 }),
		};
		const feeder = {
			progress: null,
			meaningProgress: null,
			ensure: () => Promise.resolve(),
			ensureMeaning: () => Promise.resolve(),
		};
		const data = normalizeData(null);
		data.indexedAt = 1;
		data.settings.excerpts = false;
		const s = new Search(app as never, notesSearched(app as never), client as never, feeder as never, () => data);
		const paints: Array<Array<{ type: string; path?: string; meaning?: boolean }>> = [];
		s.list("how do we ship", (e) => paints.push(e as never), undefined, [], {
			on: true,
			offered: false,
			both: true,
		});
		for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
		const last = (paints.at(-1) ?? []).filter((e) => e.type === "item");
		expect(last.map((e) => [e.path, !!e.meaning])).toEqual([
			["A/One.md", false],
			["B/Two.md", true],
		]);
	});

	it("saved data: the old switch migrates (on → both, the new default; off → words); the layout is checked", () => {
		expect(normalizeData(null).settings.questionShows).toBe("both");
		expect(normalizeData({ settings: { meaningQuestions: true } }).settings.questionShows).toBe("both");
		expect(normalizeData({ settings: { meaningQuestions: false } }).settings.questionShows).toBe("words");
		expect(normalizeData({ settings: { questionShows: "meaning" } }).settings.questionShows).toBe("meaning");
		expect(normalizeData(null).settings.bothLayout).toBe("groups");
		expect(normalizeData({ settings: { bothLayout: "ranked" } }).settings.bothLayout).toBe("ranked");
		expect(normalizeData({ settings: { bothLayout: "columns" } }).settings.bothLayout).toBe("groups");
	});

	it("the settings read and write both choices", async () => {
		const { plugin, tab } = await loaded();
		tab.setControlValue("questionShows", "meaning");
		tab.setControlValue("bothLayout", "first");
		expect([plugin.data.settings.questionShows, plugin.data.settings.bothLayout]).toEqual(["meaning", "first"]);
		tab.setControlValue("bothLayout", "nope");
		expect(tab.getControlValue("bothLayout")).toBe("first");
	});
});

describe("the search box readout setting", () => {
	it("is Icons by default; Text and None are kept; anything else is Icons", () => {
		expect(normalizeData(null).settings.readout).toBe("icons");
		expect(normalizeData({ settings: { readout: "text" } }).settings.readout).toBe("text");
		expect(normalizeData({ settings: { readout: "none" } }).settings.readout).toBe("none");
		expect(normalizeData({ settings: { readout: "loud" } }).settings.readout).toBe("icons");
	});

	it("sits on the Filters card, under Fix a misspelt key, and writes the setting", async () => {
		const { plugin, tab } = await loaded();
		const page = goTo(tab, "results");
		const names = [...page.querySelectorAll(".setting-item-name")].map((n) => n.textContent);
		expect(names.indexOf("Search box readout")).toBe(names.indexOf("Fix a misspelt key") + 1);
		const sel = rowNamed(page, "Search box readout")?.querySelector<HTMLSelectElement>(
			'select[data-key="readout"]',
		);
		expect([...(sel?.options ?? [])].map((o) => [o.value, o.text])).toEqual([
			["icons", "Icons"],
			["text", "Text"],
			["none", "None"],
		]);
		expect(sel?.value).toBe("icons");
		tab.setControlValue("readout", "text");
		expect(plugin.data.settings.readout).toBe("text");
		tab.setControlValue("readout", "nope");
		expect(tab.getControlValue("readout")).toBe("text");
	});
});

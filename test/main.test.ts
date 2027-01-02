import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { buttonNamed, goTo, rowNamed, tabOf, textsOf } from "./settings-ui";
import JetSearchPlugin from "../src/main";
import * as notes from "../src/whats-new/notes";

const manifest = { id: "jet-search", name: "Jet Search", version: "0.0.1" };

type Mocked = JetSearchPlugin & {
	commands: { id: string; name: string; callback?: () => unknown; checkCallback?: (checking: boolean) => boolean }[];
	settingTabs: { containerEl: HTMLElement; display: () => void }[];
};

const make = (): { app: App; plugin: Mocked } => {
	const app = new App();
	const plugin = new JetSearchPlugin(app as never, manifest as never) as Mocked;
	return { app, plugin };
};

describe("plugin start", () => {
	let workers = 0;

	beforeEach(() => {
		workers = 0;
		vi.stubGlobal(
			"Worker",
			class {
				constructor() {
					workers++;
				}
			},
		);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		document.body.replaceChildren();
	});

	it("registers the two search commands", async () => {
		const { plugin } = make();
		await plugin.onload();
		expect(plugin.commands.map((c) => c.id)).toEqual([
			"open",
			"open-in-note",
			"support-info",
			"explain",
			"whats-new",
			"skipped-files",
			"trace-start",
			"trace-stop",
		]);
		expect(plugin.commands[0]?.name).toBe("Search notes");
	});

	// A command with no icon shows Obsidian's question mark on a phone's navigation bar and toolbar. Each
	// icon is one the phone apps draw with a system symbol, so it follows the theme like the built-in ones.
	it("gives every command an icon of its own, a search icon for the two searches", async () => {
		const { plugin } = make();
		await plugin.onload();
		const icons = Object.fromEntries(plugin.commands.map((c) => [c.id, (c as { icon?: string }).icon]));
		expect(icons).toEqual({
			open: "search",
			"open-in-note": "file-search",
			"support-info": "bug",
			explain: "info",
			"whats-new": "newspaper",
			"skipped-files": "eye-off",
			"trace-start": "play-circle",
			"trace-stop": "stop-circle",
		});
	});

	it("offers Review skipped files while Files is on, and it opens the Skipped files window", async () => {
		const { plugin } = make();
		await plugin.onload();
		const cmd = plugin.commands.find((c) => c.id === "skipped-files");
		expect(cmd?.name).toBe("Review skipped files");
		const opened = vi.spyOn(plugin, "openSkipped").mockImplementation(() => {});
		plugin.data.settings.files = false;
		expect(cmd?.checkCallback?.(true)).toBe(false);
		plugin.data.settings.files = true;
		expect(cmd?.checkCallback?.(true)).toBe(true);
		expect(opened).not.toHaveBeenCalled();
		cmd?.checkCallback?.(false);
		expect(opened).toHaveBeenCalledOnce();
	});

	it("registers one settings tab", async () => {
		const { plugin } = make();
		await plugin.onload();
		expect(plugin.settingTabs).toHaveLength(1);
	});

	it("reads no files, starts no worker and waits for the layout before listening", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		expect(app.vault.calls).toEqual([]);
		expect(app.vault.listenerCount()).toBe(0);
		expect(app.workspace.layoutReadyCallbacks).toHaveLength(1);
		expect(workers).toBe(0);
	});

	it("with Files off makes nothing for files: no worker, no database, nothing done on vault events", async () => {
		const names: string[] = [];
		vi.stubGlobal(
			"Worker",
			class {
				constructor(_url: string, opts?: { name?: string }) {
					names.push(opts?.name ?? "");
				}
				postMessage(): void {}
				terminate(): void {}
			},
		);
		let opened = 0;
		vi.stubGlobal("indexedDB", { open: () => (opened++, {}) });
		const { app, plugin } = make();
		Object.assign(app.metadataCache, { on: () => ({ off: () => {} }) });
		await plugin.onload();
		for (const cb of app.workspace.layoutReadyCallbacks.splice(0)) cb();
		const { TFile } = await import("obsidian");
		const f = new TFile("Docs/plan.txt");
		app.vault.files.set(f.path, f);
		for (const e of ["create", "modify", "delete"]) app.vault.emit(e, f);
		app.vault.emit("rename", f, "Docs/old.txt");
		expect(plugin.files).toBeNull();
		expect(names).not.toContain("jet-search-files");
		expect(opened).toBe(0);
		// The window's own Files line and block replace the try-out command.
		expect(plugin.commands.find((c) => c.id === "files-search")).toBeUndefined();
		plugin.onunload();
	});

	it("with Files on, waits for the first files search before starting its worker", async () => {
		const names: string[] = [];
		vi.stubGlobal(
			"Worker",
			class {
				constructor(_url: string, opts?: { name?: string }) {
					names.push(opts?.name ?? "");
				}
				postMessage(): void {}
				terminate(): void {}
			},
		);
		const { app, plugin } = make();
		(plugin as unknown as { data: unknown }).data = { settings: { files: true } };
		Object.assign(app.metadataCache, { on: () => ({ off: () => {} }) });
		await plugin.onload();
		expect(plugin.files).toBeNull();
		for (const cb of app.workspace.layoutReadyCallbacks.splice(0)) cb();
		expect(plugin.files).not.toBeNull();
		expect(names).not.toContain("jet-search-files");
		plugin.setFiles(false);
		expect(plugin.files).toBeNull();
		plugin.onunload();
	});

	it("tells Jade it is on at start and off at unload, so Jade's search steps aside and back", async () => {
		const { app, plugin } = make();
		await plugin.onload();
		expect(app.workspace.triggered).toEqual(["jet-search:on"]);
		plugin.onunload();
		expect(app.workspace.triggered).toEqual(["jet-search:on", "jet-search:off"]);
	});

	it("opens the search modal from the command", async () => {
		const { plugin } = make();
		await plugin.onload();
		plugin.commands[0]?.callback?.();
		expect(document.querySelector(".jet-modal .jet-q")).not.toBeNull();
	});
});

describe("What's new", () => {
	/** The test app's vault id is its name. */
	const KEPT = "jet-search-whats-new-kept-test vault";
	beforeEach(() =>
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe(): void {}
				disconnect(): void {}
			},
		),
	);
	afterEach(() => {
		localStorage.clear();
		vi.unstubAllGlobals();
		document.body.replaceChildren();
	});

	it("opens nothing at start, and reads none of its text until it is opened", async () => {
		const read = vi.spyOn(notes, "releases");
		const { app, plugin } = make();
		const local = vi.spyOn(window.localStorage, "getItem");
		Object.assign(app.metadataCache, { on: () => ({ off: () => {} }) });
		await plugin.onload();
		for (const cb of app.workspace.layoutReadyCallbacks.splice(0)) cb();
		expect(document.querySelector(".jet-wn")).toBeNull();
		expect(read).not.toHaveBeenCalled();
		expect(local.mock.calls.filter(([k]) => String(k).startsWith("jet-search-whats-new"))).toEqual([]);
		local.mockRestore();
		plugin.whatsNew();
		expect(read).toHaveBeenCalledOnce();
		plugin.onunload();
		read.mockRestore();
	});

	it("removes the recordings kept for an older version at the first open of Jet's window after an update, once", async () => {
		const deleted: string[] = [];
		vi.stubGlobal("indexedDB", { deleteDatabase: (n: string) => (deleted.push(n), {}), open: () => ({}) });
		const { plugin } = make();
		localStorage.setItem(KEPT, "0.0.0");
		await plugin.onload();
		expect(deleted).toEqual([]);
		plugin.open();
		await new Promise((r) => setTimeout(r, 5));
		expect(deleted).toEqual([expect.stringMatching(/^jet-search-whats-new-/)]);
		expect(localStorage.getItem(KEPT)).toBeNull();
		localStorage.setItem(KEPT, "0.0.0");
		plugin.open();
		await new Promise((r) => setTimeout(r, 5));
		expect(deleted).toHaveLength(1);
		plugin.onunload();
	});

	it("keeps what was kept for this version, and removes nothing when nothing was kept", async () => {
		const deleted: string[] = [];
		vi.stubGlobal("indexedDB", { deleteDatabase: (n: string) => (deleted.push(n), {}), open: () => ({}) });
		const a = make();
		localStorage.setItem(KEPT, "0.0.1");
		await a.plugin.onload();
		a.plugin.open();
		const b = make();
		await b.plugin.onload();
		b.plugin.open();
		await new Promise((r) => setTimeout(r, 5));
		expect(deleted).toEqual([]);
		a.plugin.onunload();
		b.plugin.onunload();
	});

	it("removes an older version's recordings before What's new downloads, when it opens first", async () => {
		const deleted: string[] = [];
		vi.stubGlobal("indexedDB", { deleteDatabase: (n: string) => (deleted.push(n), {}), open: () => ({}) });
		const { plugin } = make();
		localStorage.setItem(KEPT, "0.0.0");
		await plugin.onload();
		plugin.whatsNew();
		expect(deleted).toHaveLength(1);
		plugin.onunload();
	});

	describe("the row after an update or a new install", () => {
		const SEEN = "jet-search-whats-new-seen-test vault";
		const updated = async (data: Record<string, unknown> = { settings: {} }) => {
			const { app, plugin } = make();
			// data.json from before: an update, not a new install.
			(plugin as unknown as { data: unknown }).data = data;
			await plugin.onload();
			return { app, plugin, host: plugin.host };
		};

		it("is offered after an update, with this build's words", async () => {
			const { plugin, host } = await updated();
			expect(host.whatsNewRow?.()).toEqual(notes.HEAD);
			plugin.onunload();
		});

		it("is offered on a new install too, until What's new is seen", async () => {
			const { plugin } = make();
			await plugin.onload();
			expect(plugin.host.whatsNewRow?.()).toEqual(notes.HEAD);
			expect(plugin.data.whatsNewSeen).toBeNull();
			plugin.host.whatsNew?.("hide");
			expect(plugin.data.whatsNewSeen).toBe("0.0.1");
			expect(plugin.host.whatsNewRow?.()).toBeNull();
			plugin.onunload();
		});

		it("is not offered on a new install where this device has seen this version or a later one", async () => {
			for (const seen of ["0.0.1", "0.0.2"]) {
				localStorage.setItem(SEEN, seen);
				const { plugin } = make();
				await plugin.onload();
				expect(plugin.host.whatsNewRow?.()).toBeNull();
				plugin.onunload();
			}
		});

		it("goes once What's new is opened, by any way, in the synced data and on this device", async () => {
			const { plugin, host } = await updated();
			plugin.whatsNew();
			expect(plugin.data.whatsNewSeen).toBe("0.0.1");
			expect(localStorage.getItem(SEEN)).toBe("0.0.1");
			expect(host.whatsNewRow?.()).toBeNull();
			plugin.onunload();
		});

		it("opens What's new when chosen, and goes without opening it when hidden", async () => {
			const a = await updated();
			a.host.whatsNew?.("open");
			expect(document.querySelector(".jet-wn")).not.toBeNull();
			a.plugin.onunload();
			document.body.replaceChildren();
			localStorage.clear();
			const b = await updated();
			b.host.whatsNew?.("hide");
			expect(document.querySelector(".jet-wn")).toBeNull();
			expect(b.plugin.data.whatsNewSeen).toBe("0.0.1");
			expect(b.host.whatsNewRow?.()).toBeNull();
			b.plugin.onunload();
		});

		it("takes the higher of the synced and this device's version, so a stale synced file does not bring it back", async () => {
			localStorage.setItem(SEEN, "0.0.1");
			const { plugin, host } = await updated({ settings: {}, whatsNewSeen: "0.0.0" });
			expect(host.whatsNewRow?.()).toBeNull();
			plugin.onunload();
		});

		it("turns the option off from What's new's footer, and offers no such button while it is off", async () => {
			const { plugin } = await updated();
			const saved = vi.spyOn(plugin, "saveData").mockResolvedValue();
			plugin.whatsNew();
			document.querySelector<HTMLElement>(".jet-wn-tell")?.click();
			expect(plugin.data.settings.whatsNew).toBe(false);
			plugin.save.run();
			expect(saved).toHaveBeenCalled();
			plugin.whatsNew();
			expect(document.querySelector(".jet-wn-tell")).toBeNull();
			plugin.onunload();
		});

		it("is not offered with the option off", async () => {
			const { plugin, host } = await updated({ settings: { whatsNew: false } });
			expect(host.whatsNewRow?.()).toBeNull();
			plugin.onunload();
		});

		it("reads this device's copy once a session, never at start", async () => {
			const get = vi.spyOn(window.localStorage, "getItem");
			const { plugin, host } = await updated();
			const reads = () => get.mock.calls.filter(([k]) => k === SEEN).length;
			expect(reads()).toBe(0);
			host.whatsNewRow?.();
			host.whatsNewRow?.();
			expect(reads()).toBe(1);
			get.mockRestore();
			plugin.onunload();
		});
	});

	it("lets go of the window once it is closed", async () => {
		const { plugin } = make();
		await plugin.onload();
		plugin.whatsNew();
		document.querySelector<HTMLElement>(".jet-wn-done")?.click();
		expect((plugin as unknown as { whatsNewWindow: unknown }).whatsNewWindow).toBeNull();
		plugin.onunload();
	});

	it("opens from its command", async () => {
		const { plugin } = make();
		await plugin.onload();
		const cmd = plugin.commands.find((c) => c.id === "whats-new");
		expect(cmd?.name).toBe("What's new");
		cmd?.callback?.();
		expect(document.querySelector(".jet-wn .jet-wn-title")?.textContent).toBe("What's new in Jet Search");
		plugin.onunload();
	});

	it("keeps one window when asked twice, and closes it at unload", async () => {
		const { plugin } = make();
		await plugin.onload();
		plugin.whatsNew();
		plugin.whatsNew();
		expect(document.querySelectorAll(".jet-wn")).toHaveLength(1);
		plugin.onunload();
		expect(document.querySelectorAll(".jet-wn")).toHaveLength(0);
	});
});

describe("settings tab", () => {
	afterEach(() => document.body.replaceChildren());
	const loaded = async () => {
		const { plugin } = make();
		await plugin.onload();
		return { plugin, tab: tabOf(plugin) };
	};

	it("is Jade's layout: a header with live numbers, a search box, seven tabs, cards", async () => {
		const { tab } = await loaded();
		tab.display();
		const el = tab.containerEl;
		expect(el.querySelector(".jet-set-h")?.textContent).toBe("Jet Search");
		expect(textsOf(el, ".jet-set-chip")).toEqual(["Index not built yet", "0 scopes"]);
		expect(el.querySelector("input.jet-set-search")).not.toBeNull();
		expect(textsOf(el, ".jet-set-tab")).toEqual([
			"Open & keys",
			"Results",
			"Scopes",
			"Meaning",
			"Files",
			"Index",
			"Advanced",
		]);
		expect(textsOf(el, ".jet-set-name")).toEqual(["Open Jet", "Keys in Jet"]);
		expect(rowNamed(el, "Double tap")).not.toBeNull();
		expect(textsOf(goTo(tab, "results"), ".jet-set-name")).toEqual([
			"Excerpts",
			"Preview",
			"Keep the last scope and filters",
			"Filters",
			"Pinned and ranked lower",
			"Quick actions",
		]);
		// Off by default: only its switch.
		const meaning = goTo(tab, "meaning");
		expect(textsOf(meaning, ".jet-set-name")).toEqual(["Search by meaning"]);
		expect(meaning.querySelector(".jet-set-opts")).toBeNull();
		expect(textsOf(goTo(tab, "advanced"), ".jet-set-name")).toEqual([
			"Word forms",
			"Folders to leave out",
			"Report issue",
			"Trace",
			"Why is a note not found?",
			"Version",
		]);
	});

	it("has the option to be told what's new after an update on the Version card, on by default", async () => {
		const { tab, plugin } = await loaded();
		const el = goTo(tab, "advanced");
		const card = [...el.querySelectorAll<HTMLElement>(".jet-set-card")].find(
			(c) => c.querySelector(".jet-set-name")?.textContent === "Version",
		) as HTMLElement;
		expect(rowNamed(card, "Tell me what's new after an update")?.textContent).toContain(
			"A row at the top of Jet's list until you open What's new or hide it. Nothing at start.",
		);
		const sw = card.querySelector<HTMLElement>('[data-key="whatsNew"]');
		expect(sw?.hasClass("is-enabled")).toBe(true);
		sw?.click();
		expect(plugin.data.settings.whatsNew).toBe(false);
	});

	it("opens What's new from the Version card", async () => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe(): void {}
				disconnect(): void {}
			},
		);
		const { tab, plugin } = await loaded();
		// Settings close first: opened from Settings' own window, What's new would be drawn behind it.
		const close = vi.fn(() => expect(document.querySelector(".jet-wn")).toBeNull());
		(plugin.app as unknown as { setting: { close: () => void } }).setting = { close };
		const el = goTo(tab, "advanced");
		const card = [...el.querySelectorAll<HTMLElement>(".jet-set-card")].find(
			(c) => c.querySelector(".jet-set-name")?.textContent === "Version",
		) as HTMLElement;
		buttonNamed(card, "What's new")?.click();
		expect(close).toHaveBeenCalledOnce();
		expect(document.querySelector(".jet-wn")).not.toBeNull();
		vi.unstubAllGlobals();
	});

	it("shows the version and the build", async () => {
		const { tab } = await loaded();
		const text = goTo(tab, "advanced").textContent ?? "";
		expect(text).toContain("Version");
		expect(text).toContain("0.0.1");
		expect(text).toContain("dev");
	});

	it("draws the index status at once and never changes the tab afterwards", async () => {
		// Obsidian 1.13+ redraws a settings tab whose text changes; a late update looped forever.
		const { tab } = await loaded();
		const el = goTo(tab, "index");
		const before = el.textContent ?? "";
		expect(before).toContain("Not built yet");
		expect(buttonNamed(el, "Rebuild")).not.toBeNull();
		expect(buttonNamed(el, "Clear")).not.toBeNull();
		await new Promise((r) => setTimeout(r, 20));
		expect(el.textContent).toBe(before);
	});

	it("reads and writes Jet's own settings through the control keys", async () => {
		const { tab, plugin } = await loaded();
		tab.setControlValue("shiftInterval", "500");
		expect(plugin.data.settings.shiftInterval).toBe(500);
		expect(tab.getControlValue("shiftInterval")).toBe("500");
		tab.setControlValue("stem:fr", true);
		expect(tab.getControlValue("stem:fr")).toBe(true);
		tab.setControlValue("stem:fr", false);
		expect(plugin.data.settings.stemming).not.toContain("fr");
		tab.setControlValue("exclude", "Archive/\n\n  Templates ");
		expect(plugin.data.settings.exclude).toEqual(["Archive", "Templates"]);
		expect(tab.getControlValue("exclude")).toBe("Archive\nTemplates");
	});

	it("a switch and a dropdown write their setting; the double tap off hides its window", async () => {
		const { tab, plugin } = await loaded();
		const el = goTo(tab, "results");
		el.querySelector<HTMLElement>('.checkbox-container[data-key="excerpts"]')?.click();
		expect(plugin.data.settings.excerpts).toBe(false);
		const open = goTo(tab, "open");
		expect(rowNamed(open, "Double tap window")).not.toBeNull();
		const sel = open.querySelector<HTMLSelectElement>('select[data-key="tapKey"]');
		if (sel) {
			sel.value = "off";
			sel.dispatchEvent(new Event("change"));
		}
		expect(plugin.data.settings.tapKey).toBe("off");
		expect(rowNamed(tab.containerEl, "Double tap window")).toBeNull();
	});

	it("its search box finds a setting on any tab, keeping only the rows that match", async () => {
		const { tab } = await loaded();
		tab.display();
		const box = tab.containerEl.querySelector<HTMLInputElement>("input.jet-set-search");
		if (!box) throw new Error("no search box");
		box.value = "window";
		box.dispatchEvent(new Event("input"));
		const el = tab.containerEl;
		expect(el.querySelector(".jet-set-tab.is-active")).toBeNull();
		expect(textsOf(el, ".jet-set-name")).toContain("Open Jet");
		expect(rowNamed(el, "Double tap window")).not.toBeNull();
		expect(rowNamed(el, "Hotkey")).toBeNull();
		// The Keys card says "search window" in its words; of its keys, only Open in a new window is listed.
		expect(textsOf(el, ".jet-set-name")).toEqual(["Open Jet", "Keys in Jet"]);
		expect(textsOf(el, ".jet-set-keys tr td:first-child")).toEqual(["Open in a new window"]);
		// A word only in descriptions still finds something.
		box.value = "pin dot";
		box.dispatchEvent(new Event("input"));
		expect(textsOf(el, ".jet-set-name")).toEqual(["Keep the last scope and filters"]);
		box.value = "zzqx";
		box.dispatchEvent(new Event("input"));
		expect(el.querySelector(".jet-set-lead")?.textContent).toBe("Nothing matches.");
	});
});

describe("the keys in the window, in settings", () => {
	afterEach(() => document.body.replaceChildren());
	const key = (k: string, code: string, mods: Partial<KeyboardEventInit> = {}) =>
		window.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, ...mods }));

	it("click a key, press another: saved, marked, with ↺ to its default; a taken key is refused, naming why", async () => {
		const { plugin } = make();
		await plugin.onload();
		const tab = tabOf(plugin);
		const cell = () =>
			goTo(tab, "open").querySelector<HTMLElement>('tr[data-action="copyLink"] .jet-set-kbd') as HTMLElement;
		goTo(tab, "open");
		expect(cell().textContent).toBe("⌘C");
		cell().click();
		expect(tab.containerEl.querySelector('tr[data-action="copyLink"] .jet-set-rec')).not.toBeNull();
		key("u", "KeyU", { metaKey: true });
		expect(plugin.data.settings.keys.copyLink).toEqual({ mods: ["Mod"], key: "u" });
		expect(tab.containerEl.querySelector('tr[data-action="copyLink"] .jet-set-kbd.is-changed')?.textContent).toBe(
			"⌘U",
		);
		// Another action's key is refused, and the tab says which.
		tab.containerEl.querySelector<HTMLElement>('tr[data-action="preview"] .jet-set-kbd')?.click();
		key("k", "KeyK", { metaKey: true });
		expect(plugin.data.settings.keys.preview).toBeUndefined();
		expect(tab.containerEl.querySelector(".jet-set-keymsg")?.textContent).toContain("The note's actions");
		// Esc while recording leaves the key as it was.
		tab.containerEl.querySelector<HTMLElement>('tr[data-action="preview"] .jet-set-kbd')?.click();
		key("Escape", "Escape");
		expect(plugin.data.settings.keys.preview).toBeUndefined();
		tab.containerEl.querySelector<HTMLElement>('tr[data-action="copyLink"] .jet-set-reset')?.click();
		expect(plugin.data.settings.keys.copyLink).toBeUndefined();
		expect(tab.getControlValue("key:copyLink")).toBe("⌘C");
		tab.setControlValue("key:sort", { mods: ["Mod"], key: "o" });
		buttonNamed(tab.containerEl, "Reset all")?.click();
		expect(plugin.data.settings.keys).toEqual({});
	});
});

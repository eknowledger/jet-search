import { afterEach, describe, expect, it } from "vitest";
import { App, Platform, TFile } from "obsidian";
import JetSearchPlugin from "../src/main";
import { clashes, comboLabel, keyActions, keyMap, refusal, setDesktop, setMac } from "../src/keys/keymap";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { KITCHEN, Leaf, MANUAL, PHOTO, QUOTE, settle, setup, TILES } from "./host-workspace";
import { goTo, tabOf } from "./settings-ui";

const platform = Platform as { isDesktopApp: boolean };

afterEach(() => {
	setMac(true);
	setDesktop(true);
	platform.isDesktopApp = true;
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

describe("the key for Open in a new window", () => {
	it("is ⌘⌥⇧↵ (Ctrl+Alt+Shift+↵ off macOS), right after Open to the right, and takes no other default", () => {
		const ids = keyActions().map((a) => a.id);
		expect(ids[ids.indexOf("split") + 1]).toBe("window");
		expect(comboLabel(keyMap().window)).toBe("⌘⌥⇧↵");
		expect(clashes(keyMap())).toEqual([]);
		setMac(false);
		expect(comboLabel(keyMap().window)).toBe("Ctrl+Alt+Shift+↵");
		expect(clashes(keyMap())).toEqual([]);
	});

	it("is refused to another action, naming it", () => {
		expect(refusal(keyMap(), "copyLink", { mods: ["Mod", "Alt", "Shift"], key: "Enter" })).toBe(
			"⌘⌥⇧↵ already does: Open in a new window.",
		);
	});

	it("is not offered on a phone or tablet: not listed, its key free for another action, never a clash", () => {
		setDesktop(false);
		expect(keyActions().map((a) => a.id)).not.toContain("window");
		expect(refusal(keyMap(), "copyLink", { mods: ["Mod", "Alt", "Shift"], key: "Enter" })).toBeNull();
		expect(clashes(keyMap({ copyLink: { mods: ["Mod", "Alt", "Shift"], key: "Enter" } }))).toEqual([]);
	});
});

describe("Keys in Jet", () => {
	const loaded = async () => {
		const app = new App();
		(app.vault as unknown as { files: Map<string, TFile> }).files.set("A/One.md", new TFile("A/One.md"));
		const plugin = new JetSearchPlugin(app as never, { id: "jet-search", name: "Jet", version: "0.0.1" } as never);
		await plugin.onload();
		return goTo(tabOf(plugin), "open");
	};

	it("lists Open in a new window with its key on the desktop", async () => {
		const el = await loaded();
		const row = el.querySelector('tr[data-action="window"]');
		expect(row?.querySelector("td")?.textContent).toBe("Open in a new window");
		expect(row?.querySelector(".jet-set-kbd")?.textContent).toBe("⌘⌥⇧↵");
	});

	it("leaves it out on a phone or tablet", async () => {
		platform.isDesktopApp = false;
		const el = await loaded();
		expect(el.querySelector('tr[data-action="window"]')).toBeNull();
		expect(el.querySelector('tr[data-action="split"]')).not.toBeNull();
	});
});

describe("⌘⌥⇧↵ in the window", () => {
	const modal = (entries: Entry[]) => {
		const opened: Array<[string, string, unknown]> = [];
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint) => paint(entries),
			open: (p, how, at) => void opened.push([p, how, at]),
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
		};
		const m = new JetModal(new App() as never, host, "kitchen");
		m.open();
		return { m, opened };
	};

	it("opens the selected result in a new window, at its hit, then Jet closes", () => {
		const { m, opened } = modal([item(TILES, { hit: { terms: ["tiles"], offset: 10 } })]);
		press(m, "Enter", ["Mod", "Alt", "Shift"]);
		expect(opened).toEqual([[TILES, "window", { offset: 10, len: 0 }]]);
		expect(m.isOpen).toBe(false);
	});

	it("is not taken on a phone or tablet: a key you gave another action there runs it", () => {
		platform.isDesktopApp = false;
		setDesktop(false);
		const copied: string[] = [];
		const host: ModalHost = {
			placeholder: "",
			list: (_t, paint) => paint([item(TILES)]),
			open: () => {},
			hints: () => [],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			copyLink: (p) => void copied.push(p),
			keys: () => ({ map: keyMap({ copyLink: { mods: ["Mod", "Alt", "Shift"], key: "Enter" } }), tap: "⇧⇧" }),
		};
		const m = new JetModal(new App() as never, host, "tiles");
		m.open();
		const scope = m.scope as unknown as { keys: Array<{ modifiers: string[]; key: string | null }> };
		const on = scope.keys.filter((k) => k.key === "Enter" && [...k.modifiers].sort().join() === "Alt,Mod,Shift");
		expect(on).toHaveLength(1);
		press(m, "Enter", ["Mod", "Alt", "Shift"]);
		expect(copied).toEqual([TILES]);
	});

	it("does nothing on a phone or tablet: Jet stays open", () => {
		platform.isDesktopApp = false;
		const { m, opened } = modal([item(TILES)]);
		press(m, "Enter", ["Mod", "Alt", "Shift"]);
		expect(opened).toEqual([]);
		expect(m.isOpen).toBe(true);
	});
});

describe("opening a result in a new window", () => {
	it("opens a new window, even for a note already open in a tab with Switch to opened tab on", async () => {
		const tabs = [new Leaf(TILES), new Leaf(KITCHEN)];
		const { host, asked, newLeaf } = setup(tabs, tabs[0] ?? null);
		host.open(KITCHEN, "window");
		await settle();
		expect(asked).toEqual(["getLeaf window"]);
		expect(newLeaf.calls).toEqual([`openFile ${KITCHEN}`]);
		expect(tabs[1]?.calls).toEqual([]);
	});

	it("goes to the hit there: the line, then the match selected", async () => {
		const { host, newLeaf } = setup([], null);
		host.open(TILES, "window", { offset: 10, len: 5 });
		await settle();
		expect(newLeaf.calls).toEqual([
			`openFile ${TILES} {"eState":{"line":1}}`,
			`select ${JSON.stringify([
				{ line: 1, ch: 4 },
				{ line: 1, ch: 9 },
			])}`,
		]);
	});

	it("opens a PDF at its page and a picture in a new window; a document in the system's app", async () => {
		const { host, asked, newLeaf } = setup([], null);
		host.open(MANUAL, "window", { page: 4 });
		host.open(PHOTO, "window");
		host.open(QUOTE, "window");
		await settle();
		expect(asked).toEqual([`openLinkText ${MANUAL}#page=4 window`, "getLeaf window", `system ${QUOTE}`]);
		expect(newLeaf.calls).toEqual([`openFile ${PHOTO}`]);
	});
});

describe("Open in a new window in the ⌘K panel", () => {
	it("follows Open to the right, with its key, for a note and for a file, and runs there", async () => {
		const { host, asked } = setup([], null);
		for (const path of [KITCHEN, MANUAL]) {
			const all = host.actions(path);
			const i = all.findIndex((a) => a.id === "split");
			expect(all[i + 1]).toEqual({
				id: "window",
				label: "Open in a new window",
				icon: "picture-in-picture-2",
				key: "⌘⌥⇧↵",
				group: 0,
			});
		}
		expect(host.act("window", KITCHEN)).toBe(true);
		await settle();
		expect(asked).toEqual(["getLeaf window"]);
	});

	it("shows no key when its key runs a key you saved for another action before", () => {
		const { host } = setup([], null, { keys: { copyPath: { mods: ["Mod", "Alt", "Shift"], key: "Enter" } } });
		for (const path of [KITCHEN, MANUAL]) {
			const row = host.actions(path).find((a) => a.id === "window");
			expect(row?.label).toBe("Open in a new window");
			expect(row?.key).toBeUndefined();
		}
	});

	it("is not offered on a phone or tablet", () => {
		platform.isDesktopApp = false;
		const { host } = setup([], null);
		for (const path of [KITCHEN, MANUAL]) expect(host.actions(path).map((a) => a.id)).not.toContain("window");
	});
});

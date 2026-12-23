import { afterEach, describe, expect, it } from "vitest";
import { App, type Scope } from "obsidian";
import { keyMap } from "../src/keys/keymap";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { edit } from "./box";

const item = (path: string): Entry => ({
	type: "item",
	path,
	title: path.replace(/\.md$/, ""),
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});
const rig = (over: Partial<ModalHost> = {}): ModalHost => ({
	placeholder: "Search notes…",
	list: (_t, paint) => paint([item("Kitchen Renovation.md"), item("Floor tiles.md")]),
	open: () => {},
	hints: () => [["↵", "Open"]],
	closed: () => {},
	previewOn: () => true,
	setPreviewOn: () => {},
	help: { property: () => "status", known: () => false, scopes: () => [], tip: () => true, tab: "words" },
	...over,
});
/** A host whose box lists tags for `#rec` and values for `area:`, as the autocomplete does. */
const listing = (over: Partial<ModalHost> = {}): ModalHost =>
	rig({
		filters: {
			find: () => [],
			values: () => [],
			tags: () => [],
			keys: () => [],
			scopes: () => [],
			complete: (text) =>
				text.endsWith("#rec")
					? { from: 0, to: text.length, title: "tags", items: [{ label: "#recipe", insert: "#recipe " }] }
					: text.endsWith("area:")
						? {
								from: text.length - 5,
								to: text.length,
								title: "area",
								items: [{ label: "Home", insert: "area:Home " }],
							}
						: null,
			fix: () => null,
			preview: () => [],
		},
		...over,
	});
const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string) => {
	edit(m, text);
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const hints = () => $$(".jet-ft .jet-ht").map((h) => h.textContent);
const tab = () => $(".jet-hp [role=tab][aria-selected=true]")?.textContent;
const selectedRow = () => $(".jet-hp-r.is-selected .jet-hp-ex")?.textContent;
const helping = () => $(".jet-modal")?.classList.contains("is-helping") ?? false;
const open = (host: ModalHost): JetModal => {
	const m = new JetModal(new App() as never, host);
	m.open();
	return m;
};

afterEach(() => document.body.replaceChildren());

describe("help and the window's other keys", () => {
	it("← → while help has the keys switch tabs; their keyup does not bring the value list back", () => {
		const m = open(listing());
		type(m, "#rec");
		expect($(".jet-ac")).not.toBeNull();
		m.tapped("Control");
		expect($(".jet-ac")).toBeNull();
		press(m, "ArrowRight");
		// The key was help's: the caret did not move, and the box heard nothing.
		m.box.view.contentDOM.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
		expect($(".jet-ac")).toBeNull();
		expect(tab()).toContain("Filters");
	});

	it("Esc closes the value list first while the box has the keys, then help", () => {
		const m = open(listing());
		m.tapped("Control");
		type(m, "#rec");
		expect($(".jet-ac")).not.toBeNull();
		press(m, "Escape");
		expect($(".jet-ac")).toBeNull();
		expect(helping()).toBe(true);
		press(m, "Escape");
		expect(helping()).toBe(false);
	});

	it("Try on a property of your notes leaves it open: no space, its values listed, the keys the box's", () => {
		const m = open(
			listing({
				help: { property: () => "area", known: () => true, scopes: () => [], tip: () => true, tab: "filters" },
			}),
		);
		m.tapped("Control");
		press(m, "ArrowDown");
		expect(selectedRow()).toBe("area:");
		press(m, "Enter");
		expect(m.box.text).toBe("area:");
		expect(helping()).toBe(true);
		expect($(".jet-ac")).not.toBeNull();
		expect(hints()).not.toContain("1–4Tabs");
	});

	it("the ⌘K panel takes the keys from help while it is open; a tap does nothing then", () => {
		const m = open(rig({ actions: () => [{ id: "copy", label: "Copy a link", icon: "link" }] }));
		type(m, "kitchen");
		m.tapped("Control");
		press(m, "k", ["Mod"]);
		expect($(".jet-act")).not.toBeNull();
		expect(m.tapped("Control")).toBe(false);
		expect(press(m, "3")).toBe(false);
		expect(press(m, "ArrowRight")).toBe(false);
		expect(tab()).toContain("Words");
		press(m, "Escape");
		expect(helping()).toBe(true);
		expect(press(m, "3")).toBe(true);
		expect(tab()).toContain("Dates");
	});

	it("with Open moved off ↵, ↵ still tries a row", () => {
		const m = open(rig({ keys: () => ({ map: keyMap({ open: { mods: ["Mod"], key: "o" } }), tap: "⇧⇧" }) }));
		type(m, "kitchen");
		m.tapped("Control");
		press(m, "Enter");
		expect(m.box.text).toBe("kitchen kitchen tiles ");
	});

	it("Ctrl N and Ctrl P move help's rows while it has the keys", () => {
		const m = open(rig());
		m.tapped("Control");
		press(m, "n", ["Ctrl"]);
		expect(selectedRow()).toBe('"floor tiles"');
		press(m, "p", ["Ctrl"]);
		expect(selectedRow()).toBe("kitchen tiles");
	});

	it("a narrow window: help takes the list's place, and Try goes back to the results", () => {
		const m = open(rig());
		type(m, "kitchen");
		$(".jet-modal")?.classList.add("is-narrow");
		m.tapped("Control");
		press(m, "Enter");
		expect(helping()).toBe(false);
		expect(m.box.text).toBe("kitchen kitchen tiles ");
	});

	it("reads out the tab and the row the keys move to", () => {
		const m = open(rig());
		m.tapped("Control");
		const said = () => $(".jet-hp .jet-sr")?.textContent;
		expect(said()).toBe("Words, 4 examples. kitchen tiles: Every word. The last one counts as you type it.");
		press(m, "ArrowDown");
		press(m, "ArrowDown");
		expect(said()).toBe("-draft: Leaves out notes with the word.");
		press(m, "4");
		expect(said()).toBe("Keys");
	});

	it("a tap of the key whose double tap opens Jet is no help key: the hints offer Help with no key", () => {
		const m = open(rig({ keys: () => ({ map: keyMap(), tap: "⌃⌃" }) }));
		type(m, "kitchen");
		expect(m.tapped("Control")).toBe(false);
		const entry = $$(".jet-ft .jet-ht").find((h) => h.textContent === "Help");
		expect(entry?.querySelector("kbd")).toBeNull();
		entry?.click();
		expect(helping()).toBe(true);
		expect(hints()).toEqual(["1–4Tabs", "↑↓Rows", "↵Try", "EscClose", "Type to search"]);
	});

	it("leaves out the files row while files are not searched, and the meaning key while meaning cannot answer", () => {
		const m = open(rig());
		m.tapped("Control");
		press(m, "2");
		expect($$(".jet-hp-r .jet-hp-ex").some((r) => r.textContent?.startsWith("kind:"))).toBe(false);
		press(m, "4");
		expect($$(".jet-hp-k").some((k) => k.textContent?.includes("Words or meaning"))).toBe(false);
	});
});

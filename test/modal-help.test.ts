import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App, type Scope } from "obsidian";
import type { Explained } from "../src/explain/explainer";
import { keyMap } from "../src/keys/keymap";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { TIP_PAUSE_MS } from "../src/modal/tip-line";
import { fakeIdle } from "./fake-idle";
import { edit, moveCaret } from "./box";
import { undo } from "@codemirror/commands";

const item = (path: string): Entry => ({
	type: "item",
	path,
	title: path.replace(/\.md$/, ""),
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});
const LIST = [item("Kitchen Renovation.md"), item("Floor tiles.md"), item("Budget tracker.md")];

const rig = (over: Partial<ModalHost> = {}) => {
	const asked: string[] = [];
	let preview = true;
	const help = { property: () => "status", known: (k: string) => k === "status", scopes: () => [], tip: () => true };
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (t, paint) => {
			asked.push(t);
			paint(LIST);
		},
		open: () => {},
		hints: () => [
			["↵", "Open"],
			["⌘↵", "New tab"],
		],
		closed: () => {},
		previewOn: () => preview,
		setPreviewOn: (on) => {
			preview = on;
		},
		explain: {
			run: () =>
				Promise.resolve({
					search: { tone: "ok", head: "3 notes", detail: null, tables: [], notes: [], setup: [] },
					note: null,
					lines: () => [],
				} as Explained),
			find: () => [],
			keep: () => {},
		},
		help: { ...help, tab: "words" },
		...over,
	};
	return { host, asked, setPreview: (on: boolean) => (preview = on) };
};
const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string) => {
	edit(m, text);
};
/** A key typed in the box: the keydown the box sees, then the text it makes. */
const typeKey = (m: JetModal, key: string) => {
	m.box.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
	type(m, m.box.text + key);
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const hints = () => $$(".jet-ft .jet-ht").map((h) => h.textContent);
const tab = () => $(".jet-hp [role=tab][aria-selected=true]")?.textContent;
const selectedRow = () => $(".jet-hp-r.is-selected .jet-hp-ex")?.textContent;
const open = (host: ModalHost): JetModal => {
	const m = new JetModal(new App() as never, host);
	m.open();
	return m;
};
const helping = () => $(".jet-modal")?.classList.contains("is-helping") ?? false;

afterEach(() => document.body.replaceChildren());

describe("help for the search syntax", () => {
	it("builds nothing until it first opens: no element, and typing builds none", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "kitchen");
		expect($(".jet-hp")).toBeNull();
		expect($(".jet-tip")).toBeNull();
		expect(m.tapped("Control")).toBe(true);
		expect($(".jet-hp")).not.toBeNull();
	});

	it("adds its own keys (→ and the digits) to the window only when it first opens, and only once", () => {
		const { host } = rig();
		const m = open(host);
		const own = () =>
			(m.scope as unknown as { keys: Array<{ modifiers: string[]; key: string | null }> }).keys.filter(
				(k) => !k.modifiers.length && (k.key === "ArrowRight" || /^\d$/u.test(k.key ?? "")),
			).length;
		type(m, "kitchen");
		expect(own()).toBe(0);
		m.tapped("Control");
		expect(own()).toBe(11);
		m.tapped("Control");
		m.tapped("Control");
		expect(own()).toBe(11);
	});

	it("a tap of ⌃ opens it in the preview's place on Words; the results stay", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "kitchen");
		m.tapped("Control");
		expect(helping()).toBe(true);
		expect(tab()).toContain("Words");
		expect($$(".jet-list .jet-row")).toHaveLength(3);
		expect(hints()).toEqual(["1–4Tabs", "↑↓Rows", "↵Try", "⌃", "EscClose", "Type to search"]);
	});

	it("↓ to -draft and ↵ puts it in the box, runs the search, and help stays open", () => {
		const { host, asked } = rig();
		const m = open(host);
		type(m, "kitchen");
		m.tapped("Control");
		expect(selectedRow()).toBe("kitchen tiles");
		press(m, "ArrowDown");
		press(m, "ArrowDown");
		expect(selectedRow()).toBe("-draft");
		press(m, "Enter");
		expect(m.box.text).toBe("kitchen -draft ");
		expect(asked.at(-1)?.trim()).toBe("kitchen -draft");
		expect(helping()).toBe(true);
		// The keys are still help's: ↑ moves its rows.
		press(m, "ArrowUp");
		expect(selectedRow()).toBe('"floor tiles"');
	});

	it("1–4 and ←→ switch tabs; a digit does not type while help has the keys", () => {
		const { host } = rig();
		const m = open(host);
		m.tapped("Control");
		expect(press(m, "3")).toBe(true);
		expect(tab()).toContain("Dates");
		press(m, "ArrowRight");
		expect(tab()).toContain("Keys");
		// Nothing to try, or move through, on Keys.
		expect(hints()).not.toContain("↵Try");
		expect(hints()).not.toContain("↑↓Rows");
		press(m, "ArrowLeft");
		expect(tab()).toContain("Dates");
		expect(press(m, "7")).toBe(true);
		expect(m.box.text).toBe("");
	});

	it("typing a letter hands the keys back: it goes in the box, ↑↓ move the list, help stays in view", () => {
		const { host } = rig();
		const m = open(host);
		m.tapped("Control");
		press(m, "3");
		typeKey(m, "t");
		expect(m.box.text).toBe("t");
		expect(helping()).toBe(true);
		const before = $(".jet-list .jet-row.is-selected")?.textContent;
		press(m, "ArrowDown");
		expect($(".jet-list .jet-row.is-selected")?.textContent).not.toBe(before);
		// A digit types again.
		expect(press(m, "2")).toBe(false);
		expect(hints()).toContain("↵Open");
		// A click in help gives it the keys again.
		$(".jet-hp")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		expect(hints()).toContain("1–4Tabs");
	});

	it("Backspace or a click in the box hands the keys back too", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "kitchen");
		m.tapped("Control");
		press(m, "Backspace");
		expect(hints()).toContain("↵Open");
		$(".jet-hp")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		m.box.view.contentDOM.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(hints()).toContain("↵Open");
	});

	it("Esc closes only the help: Jet stays open with your search", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "kitchen");
		m.tapped("Control");
		press(m, "Escape");
		expect(helping()).toBe(false);
		expect(m.shown).toBe(true);
		expect(m.box.text).toBe("kitchen");
	});

	it("the same tap closes it, and the hint strip's Help opens it", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "kitchen");
		const entry = $$(".jet-ft .jet-ht").find((h) => h.textContent === "⌃Help");
		expect(entry?.getAttribute("role")).toBe("button");
		entry?.click();
		expect(helping()).toBe(true);
		m.tapped("Control");
		expect(helping()).toBe(false);
	});

	it("the Help hint is one hint from keystroke to keystroke: made again only when its words change", () => {
		const m = open(rig().host);
		const help = (m as unknown as { help: { entry(): unknown } }).help;
		const first = help.entry();
		type(m, "kitchen");
		expect(help.entry()).toBe(first);
		m.tapped("Control");
		const open2 = help.entry();
		expect(open2).not.toBe(first);
		expect((open2 as string[])[1]).toBe("Close help");
		m.tapped("Control");
		expect((help.entry() as string[])[1]).toBe("Help");
	});

	it("preview off: help takes the list's place, ‹ Results goes back, and Try goes back to the results", () => {
		const { host, setPreview } = rig();
		setPreview(false);
		const m = open(host);
		type(m, "kitchen");
		m.tapped("Control");
		expect(helping()).toBe(true);
		expect($(".jet-modal")?.classList.contains("is-preview-off")).toBe(true);
		$(".jet-hp .jet-ex-up")?.click();
		expect(helping()).toBe(false);
		m.tapped("Control");
		press(m, "Enter");
		expect(m.box.text).toBe("kitchen kitchen tiles ");
		expect(helping()).toBe(false);
	});

	it("opens on the tab you last used", () => {
		const { host } = rig();
		const m = open(host);
		m.tapped("Control");
		press(m, "2");
		press(m, "Escape");
		m.close();
		open(host).tapped("Control");
		expect(tab()).toContain("Filters");
	});

	it("Explain replaces help in that place, and the other way round", async () => {
		const { host } = rig();
		const m = open(host);
		type(m, "kitchen");
		m.tapped("Control");
		press(m, "e", ["Mod", "Shift"]);
		expect(helping()).toBe(false);
		expect($(".jet-modal")?.classList.contains("is-explaining")).toBe(true);
		m.tapped("Control");
		expect(helping()).toBe(true);
		expect($(".jet-modal")?.classList.contains("is-explaining")).toBe(false);
	});

	it("your own key: ⌘/ opens it and a tap of ⌃ does nothing", () => {
		const { host } = rig({ keys: () => ({ map: keyMap({ help: { mods: ["Mod"], key: "/" } }), tap: "⇧⇧" }) });
		const m = open(host);
		expect(m.tapped("Control")).toBe(false);
		expect(helping()).toBe(false);
		press(m, "/", ["Mod"]);
		expect(helping()).toBe(true);
		expect(hints()).toContain("⌘/");
	});

	it("the Keys tab shows your keys as you set them", () => {
		const { host } = rig({
			keys: () => ({ map: keyMap({ meaning: { mods: ["Mod"], key: "m" } }), tap: "⇧⇧" }),
			meaning: { available: () => true, questions: () => "both" },
		});
		const m = open(host);
		m.tapped("Control");
		press(m, "4");
		const keys = $$(".jet-hp-k").map((k) => k.textContent);
		expect(keys).toContain("⌘MWords or meaning");
		expect(keys).toContain("⌘⇧EWhy these results");
	});

	it("the Keys tab shows the number keys under Open while they are set", () => {
		const m = open(rig({ keys: () => ({ map: keyMap({}), tap: "⇧⇧", nth: "Ctrl" }) }).host);
		m.tapped("Control");
		press(m, "4");
		const keys = $$(".jet-hp-k");
		expect(keys.slice(0, 2).map((k) => k.textContent)).toEqual(["↵Open", "⌃1–9Open 1–9"]);
		expect(keys[1]?.getAttribute("aria-label")).toBe("⌃1–9: Open 1–9");
	});

	it("the Keys tab leaves the number keys out while they are not set", () => {
		const m = open(rig({ keys: () => ({ map: keyMap({}), tap: "⇧⇧" }) }).host);
		m.tapped("Control");
		press(m, "4");
		expect($$(".jet-hp-k").some((k) => k.textContent?.includes("1–9"))).toBe(false);
	});

	it("filters draw the chip Jet makes, and the property row uses your key", () => {
		const { host } = rig();
		const m = open(host);
		m.tapped("Control");
		press(m, "2");
		const chips = $$(".jet-hp .jet-fchip").map((c) => c.getAttribute("aria-label"));
		// As the box draws them: each chip says what it keeps (the tag beside its icon, without its #).
		expect(chips).toContain("tagged #recipe");
		expect(chips).toContain("status draft");
		expect(chips).toContain("in folder Projects");
		expect($(".jet-hp .jet-fchip .jet-fv")?.textContent).toBe("recipe");
		expect($(".jet-hp-note")?.textContent).toBe("Spaceafter a filter makes it a chip.");
	});

	it("the scope rows draw the chips the box makes, read by the box's reader, the joiner between them", () => {
		const { host } = rig();
		const m = open({
			...host,
			help: { ...(host.help as NonNullable<ModalHost["help"]>), scopes: () => ["Cobalt", "Amber Studio"] },
		});
		m.tapped("Control");
		press(m, "2");
		const rows = [...document.querySelectorAll(".jet-hp-scopes")].map((r) =>
			[...r.children].map((c) => c.getAttribute("aria-label") ?? c.textContent),
		);
		expect(rows).toEqual([["in Cobalt"], ["in Cobalt", "and", "in Amber Studio"]]);
	});

	it("reads out as a tab list, with each tab's rows a list of example and meaning", () => {
		const { host } = rig();
		const m = open(host);
		m.tapped("Control");
		expect($(".jet-hp [role=tablist]")?.querySelectorAll("[role=tab]")).toHaveLength(4);
		const list = $(".jet-hp [role=tabpanel] [role=list]");
		const rows = list?.querySelectorAll("[role=listitem]") ?? [];
		expect(rows.length).toBe(4);
		expect(rows[2]?.getAttribute("aria-label")).toBe("-draft: Leaves out notes with the word.");
	});

	it("a host with no help (search in this note): no key, no hint", () => {
		const { host } = rig({ help: undefined });
		const m = open(host);
		type(m, "kitchen");
		expect(m.tapped("Control")).toBe(false);
		expect(hints().some((h) => h?.endsWith("Help"))).toBe(false);
	});
});

describe("the tip for the syntax at the caret", () => {
	let w: ReturnType<typeof fakeIdle>;
	beforeEach(() => {
		w = fakeIdle();
		w.install(window, { timers: true });
	});
	afterEach(() => w.restore());
	/** The window's frames drawn and its idle time run, while anything waits (the tip, its status line's first saying). */
	const drawn = () => {
		w.advance(TIP_PAUSE_MS);
		w.settle();
	};
	/** The tip as it shows: its piece, then what it does. */
	const shownTip = () => `${$(".jet-tip-p")?.textContent} · ${$(".jet-tip-s")?.textContent}`;
	/** What the tip's status line holds: read out politely when it changes. */
	const said = () => $(".jet-tip-say[aria-live=polite]")?.textContent;
	/** Typed, then the tip drawn. */
	const typed = (m: JetModal, text: string) => {
		type(m, text);
		drawn();
	};
	/** The caret put at `at` by a click, then the tip drawn. */
	const clickAt = (m: JetModal, at: number) => {
		m.box.view.dispatch({ selection: { anchor: at }, userEvent: "select.pointer" });
		m.box.view.contentDOM.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		drawn();
	};
	it("says what the piece at the caret does, above the hint strip, and ends with ⌃ Help", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "kitchen -draft");
		const tip = $(".jet-tip");
		// The tip is read out politely, without its Help button.
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		expect(shownTip()).toBe("-draft · leaves out notes with the word draft");
		expect(tip?.querySelector(".jet-tip-end")?.textContent).toBe("⌃Help");
		expect(tip?.nextElementSibling?.classList.contains("jet-ft")).toBe(true);
	});

	it("is drawn once typing pauses and the results are on screen, for the box as the last keystroke left it", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "#");
		type(m, "#r");
		type(m, "#re");
		// The keystrokes drew their results; the tip waits for a pause in typing, then for the list to be on screen.
		expect($$(".jet-list .jet-row")).toHaveLength(3);
		expect($(".jet-tip")).toBeNull();
		w.settle();
		expect($(".jet-tip")).toBeNull();
		drawn();
		expect(shownTip()).toBe("#re · notes with the tag #re, and the tags under it");
		expect(said()).toBe("#re · notes with the tag #re, and the tags under it");
	});

	it("a search's later answer, drawn while the tip waits: the tip comes after it is on screen", () => {
		let later: ((e: Entry[]) => void) | null = null;
		const { host } = rig({
			list: (_t, paint) => {
				paint(LIST.slice(0, 1));
				later = paint;
			},
		});
		const m = open(host);
		type(m, "k");
		drawn();
		type(m, "k -draft");
		w.advance(TIP_PAUSE_MS);
		w.frame();
		// The worker's answer comes before the idle moment.
		later?.(LIST);
		w.idle();
		expect($(".jet-tip")).toBeNull();
		w.frame();
		w.idle();
		expect(shownTip()).toBe("-draft · leaves out notes with the word draft");
	});

	it("never a tip the box no longer has: a plain word typed before it is drawn, and none shows", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "-draft");
		type(m, "-draft kitchen");
		drawn();
		expect($(".jet-tip")).toBeNull();
	});

	it("the box cleared before it is drawn: no tip is drawn", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "-draft");
		type(m, "");
		drawn();
		expect($(".jet-tip")).toBeNull();
	});

	it("the window closed before it is drawn: no tip is drawn", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "-draft");
		m.close();
		// The window's content is emptied as it closes: a tip drawn after would put it back into it.
		drawn();
		expect(m.contentEl.querySelector(".jet-tip, .jet-tip-say")).toBeNull();
	});

	it("goes on a plain word and comes back in a piece of syntax", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "kitchen -draft");
		clickAt(m, 3);
		expect($(".jet-tip")?.classList.contains("is-hidden")).toBe(true);
		moveCaret(m, 10);
		drawn();
		expect($(".jet-tip")?.classList.contains("is-hidden")).toBe(false);
	});

	/** Every change made to the tip line (or an element in it) from now on: `.count()` takes them. */
	const watch = (el: Element | null = $(".jet-tip")) => {
		const mo = new MutationObserver(() => {});
		if (el) mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true });
		return { count: () => mo.takeRecords().length };
	};

	it("the same tip on the next keystroke: nothing is drawn again, and nothing is read out again", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, '-draft "floor tiles"');
		clickAt(m, 3);
		const changes = watch();
		// The phrase is edited; the caret stays in -draft.
		edit(m, '-draft "floor tile"', 3);
		drawn();
		moveCaret(m, 5);
		drawn();
		expect(changes.count()).toBe(0);
		expect(said()).toBe("-draft · leaves out notes with the word draft");
	});

	it("typing on in a piece changes only the words that changed, in place, and reads nothing out again", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "#rec");
		const bold = $(".jet-tip-x b");
		const piece = $(".jet-tip-p");
		expect(said()).toBe("#rec · notes with the tag #rec, and the tags under it");
		typed(m, "#reci");
		expect(shownTip()).toBe("#reci · notes with the tag #reci, and the tags under it");
		// The same elements, with new words in them.
		expect($(".jet-tip-x b")).toBe(bold);
		expect($(".jet-tip-p")).toBe(piece);
		// Only the typed value changed: what the tip is about is not read out again.
		expect(said()).toBe("#rec · notes with the tag #rec, and the tags under it");
	});

	it("another piece, or other words, update the tip and are read out", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "#recipe -draft");
		expect(said()).toBe("-draft · leaves out notes with the word draft");
		clickAt(m, 3);
		expect(shownTip()).toBe("#recipe · notes with the tag #recipe, and the tags under it");
		expect(said()).toBe("#recipe · notes with the tag #recipe, and the tags under it");
		// New words, not only a new value: read out.
		typed(m, "edited:");
		expect(said()).toBe("edited: · notes edited lately: d day, w week, m month, y year");
		typed(m, "edited:3d");
		expect(shownTip()).toBe("edited:3d · notes edited in the past 3 days");
		expect(said()).toBe("edited:3d · notes edited in the past 3 days");
	});

	it("a plain word after a tip hides it once; more plain words change nothing", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "-draft");
		typed(m, "-draft k");
		expect($(".jet-tip")?.classList.contains("is-hidden")).toBe(true);
		const changes = watch();
		typed(m, "-draft ki");
		typed(m, "-draft kit");
		expect(changes.count()).toBe(0);
	});

	it("back in a piece after a plain word: the tip is read out again", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "-draft");
		typed(m, "-draft kitchen");
		const changes = watch($(".jet-tip-say"));
		clickAt(m, 2);
		expect($(".jet-tip")?.classList.contains("is-hidden")).toBe(false);
		expect(changes.count()).toBeGreaterThan(0);
		expect(said()).toBe("-draft · leaves out notes with the word draft");
	});

	it("opening Jet makes nothing for the tip, nor do plain words; its status line is made with the first tip", () => {
		const { host } = rig();
		const m = open(host);
		drawn();
		expect($(".jet-tip-say")).toBeNull();
		expect($(".jet-tip")).toBeNull();
		// Not even the object that will draw it: the box is still empty.
		expect((m as unknown as { help: { tip: unknown } }).help.tip).toBeNull();
		type(m, "kitchen");
		drawn();
		expect($(".jet-tip-say")).toBeNull();
		expect($(".jet-tip")).toBeNull();
		typed(m, "kitchen #");
		expect($(".jet-tip")).not.toBeNull();
		expect($(".jet-tip-say")).not.toBeNull();
	});

	it("other kinds of words in the same piece: drawn again, and right", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "#");
		expect(shownTip()).toBe("# · a tag, and the tags under it");
		typed(m, "#r");
		expect(shownTip()).toBe("#r · notes with the tag #r, and the tags under it");
		expect(said()).toBe("#r · notes with the tag #r, and the tags under it");
		typed(m, "#");
		expect(shownTip()).toBe("# · a tag, and the tags under it");
	});

	it("or between words: the key it names is yours", () => {
		const { host } = rig();
		const m = open(host);
		typed(m, "invoice or");
		expect(shownTip()).toBe("or · either side; between words alone, ⇥ writes the brackets");
		expect($(".jet-tip-s kbd")?.textContent).toBe("⇥");
	});

	it("turned off and on again: the tip comes back, and is read out", () => {
		let on = true;
		const { host } = rig();
		host.help = { ...(host.help as NonNullable<ModalHost["help"]>), tip: () => on };
		const m = open(host);
		typed(m, "-draft");
		on = false;
		typed(m, "-draft");
		expect($(".jet-tip")?.classList.contains("is-hidden")).toBe(true);
		expect(said()).toBe("");
		on = true;
		typed(m, "-draft");
		expect($(".jet-tip")?.classList.contains("is-hidden")).toBe(false);
		expect(said()).toBe("-draft · leaves out notes with the word draft");
	});

	it("turned off: no tip, and nothing is looked up", () => {
		let looked = 0;
		const { host } = rig();
		host.help = {
			...(host.help as NonNullable<ModalHost["help"]>),
			known: () => {
				looked++;
				return false;
			},
			tip: () => false,
		};
		const m = open(host);
		typed(m, "status:dr");
		expect($(".jet-tip")).toBeNull();
		expect(looked).toBe(0);
	});
});

describe("help and the tip, in the editor box", () => {
	let w: ReturnType<typeof fakeIdle>;
	beforeEach(() => {
		w = fakeIdle();
		w.install(window, { timers: true });
	});
	afterEach(() => w.restore());
	const shownTip = () => `${$(".jet-tip-p")?.textContent} · ${$(".jet-tip-s")?.textContent}`;

	it("Try writes the example at the caret, the caret after it, as the window writes the box (undo cannot take it back)", () => {
		const { host, asked } = rig();
		const m = open(host);
		type(m, "kitchen tiles");
		m.box.select(8);
		m.tapped("Control");
		press(m, "ArrowDown");
		press(m, "ArrowDown");
		expect(selectedRow()).toBe("-draft");
		press(m, "Enter");
		expect(m.box.text).toBe("kitchen -draft tiles");
		expect([m.box.from, m.box.to]).toEqual([15, 15]);
		expect(asked.at(-1)).toBe("kitchen -draft tiles");
		expect(undo(m.box.view)).toBe(false);
	});

	it("the tip follows text the box reads from the page, as typing reaches it", async () => {
		const { host } = rig();
		const m = open(host);
		const line = m.box.view.contentDOM.querySelector(".cm-line");
		if (!line) throw new Error("no line");
		line.textContent = "kitchen -draft";
		// The page's caret after what was typed, as typing leaves it.
		const text = line.firstChild;
		if (text) document.getSelection()?.collapse(text, 14);
		// The editor reads the page's change a moment later, as a browser tells it.
		await Promise.resolve();
		await Promise.resolve();
		expect([m.box.text, m.box.from]).toEqual(["kitchen -draft", 14]);
		w.advance(TIP_PAUSE_MS);
		w.settle();
		expect(shownTip()).toBe("-draft · leaves out notes with the word draft");
	});

	it("each key typed in the box puts the tip off again; it shows a pause after the last one", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "#r");
		w.advance(TIP_PAUSE_MS - 50);
		type(m, "#re");
		w.advance(100);
		w.settle();
		expect($(".jet-tip")).toBeNull();
		w.advance(TIP_PAUSE_MS);
		w.settle();
		expect(shownTip()).toBe("#re · notes with the tag #re, and the tags under it");
	});

	it("a caret moved by keys into a piece shows its tip; a click hands the keys back to the box", () => {
		const { host } = rig();
		const m = open(host);
		type(m, "kitchen -draft");
		moveCaret(m, 2);
		w.advance(TIP_PAUSE_MS);
		w.settle();
		expect($(".jet-tip")?.classList.contains("is-hidden") ?? true).toBe(true);
		moveCaret(m, 10);
		w.advance(TIP_PAUSE_MS);
		w.settle();
		expect(shownTip()).toBe("-draft · leaves out notes with the word draft");
		m.tapped("Control");
		expect(helping()).toBe(true);
		m.box.view.contentDOM.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		expect(hints()).toContain("↵Open");
	});
});

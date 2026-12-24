import { afterEach, describe, expect, it } from "vitest";
import { App, type Scope } from "obsidian";
import { type Entry, JetModal, type ModalHost, type ScopeView } from "../src/modal/jet-modal";
import { readerContext } from "../src/query/read";
import { edit } from "./box";

// Each place the window asks whether anything is typed, with the box empty, holding only spaces, and holding
// words. The box is an editor now; each still reads the box's text as it did the input's value.

const COBALT: ScopeView = { id: "cobalt", name: "Cobalt", kind: "Projects", members: 3 };
const BRIDGE: ScopeView = { id: "bridge", name: "Moonbridge", kind: "Projects", members: 4 };

/** Moonbridge is on Auto: its name and a space make it the scope. */
const READER = readerContext({
	known: () => false,
	scopes: [
		{ id: COBALT.id, name: COBALT.name, aliases: [], kind: COBALT.kind, mode: "suggest" },
		{ id: BRIDGE.id, name: BRIDGE.name, aliases: [], kind: BRIDGE.kind, mode: "auto" },
	],
	scopeJoin: "any",
});

const item = (path: string): Entry => ({
	type: "item",
	path,
	title: path,
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});

const setup = () => {
	const lists: Array<{ text: string; scope: unknown; meaning: unknown }> = [];
	const closed: string[] = [];
	const created: string[] = [];
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (text, paint, scope, _f, meaning) => {
			lists.push({ text, scope, meaning });
			// Nothing typed: the empty state, the open note's scope first (⇥ takes it).
			paint(
				text.trim()
					? [{ type: "header", label: "Results", count: 1 }, item(`${text.trim()}.md`)]
					: [{ type: "scopes", label: "Scopes", chips: [{ scope: COBALT, here: true }], more: 0 }],
			);
		},
		open: () => {},
		hints: () => [["↵", "Open"]],
		closed: (t) => closed.push(t),
		previewOn: () => false,
		setPreviewOn: () => {},
		create: (t) => created.push(t),
		meaning: { available: () => true, questions: () => "both" },
		explain: {
			run: () =>
				Promise.resolve({
					search: { tone: "ok", head: "", detail: null, tables: [], notes: [], setup: [] },
					note: null,
					lines: () => [],
				}),
			find: () => [],
			keep: () => {},
		},
		scopes: {
			card: () => ({ name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] }),
			edit: () => {},
		},
		filters: {
			find: () => [],
			values: () => [],
			tags: () => [],
			keys: () => [],
			scopes: () => [COBALT, BRIDGE],
			complete: () => null,
			fix: () => null,
			preview: () => [],
			reader: () => READER,
		},
	};
	const m = new JetModal(new App() as never, host);
	m.open();
	return { m, lists, closed, created };
};

const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
/** The first scope chip in the box: its scope's name. */
const chip = (m: JetModal): string | null => {
	const c = m.modalEl.querySelector('.jet-in .jet-ichip[data-kind="scope"]');
	return c ? (c.getAttribute("aria-label") ?? "").replace(/^in /u, "") : null;
};

describe("nothing typed, read from the box's text", () => {
	afterEach(() => document.body.replaceChildren());

	it("Esc: any text, spaces too, is cleared first; an empty box closes", () => {
		const { m, closed } = setup();
		edit(m, "   ");
		press(m, "Escape");
		expect(m.box.text).toBe("");
		expect(closed).toEqual([]);
		press(m, "Escape");
		expect(closed).toEqual([""]);
	});

	it("×: shown while the box holds any text, spaces too", () => {
		const { m } = setup();
		const shown = () => !document.querySelector(".jet-clear")?.hasClass("is-hidden");
		expect(shown()).toBe(false);
		edit(m, " ");
		expect(shown()).toBe(true);
		edit(m, "");
		expect(shown()).toBe(false);
	});

	it("⇥: with no word, spaces only too, takes the open note's scope; with a word it does not", () => {
		const { m } = setup();
		edit(m, "  ");
		press(m, "Tab");
		expect(chip(m)).toBe("Cobalt");
		const b = setup();
		edit(b.m, "plan");
		press(b.m, "Tab");
		expect(chip(b.m)).toBe(null);
	});

	it("⇧↵: creates nothing from no word, spaces only too; a word names the note", () => {
		const { m, created } = setup();
		edit(m, "   ");
		press(m, "Enter", ["Shift"]);
		expect(created).toEqual([]);
		edit(m, " garden plan ");
		press(m, "Enter", ["Shift"]);
		expect(created).toEqual(["garden plan"]);
	});

	it("⌘J: does nothing with no word, spaces only too; with words, the next kind of results", () => {
		const { m, lists } = setup();
		edit(m, "  ");
		const before = lists.length;
		press(m, "j", ["Mod"]);
		expect(lists.length).toBe(before);
		edit(m, "budget");
		press(m, "j", ["Mod"]);
		expect(lists.at(-1)?.meaning).toMatchObject({ on: true });
	});

	it("⌘⇧E: spaces only are nothing to explain, as the list has them; words are", () => {
		const { m, lists } = setup();
		const explaining = () => m.modalEl.hasClass("is-explaining");
		edit(m, "   ");
		// The list is asked with the words (none), and lists the empty state.
		expect(lists.at(-1)?.text).toBe("");
		press(m, "e", ["Mod", "Shift"]);
		expect(explaining()).toBe(false);
		edit(m, "budget");
		press(m, "e", ["Mod", "Shift"]);
		expect(explaining()).toBe(true);
	});

	it("an Auto scope's name kept as a word is quoted, and stays a word; typed bare it is the scope", () => {
		const { m, lists } = setup();
		edit(m, "Moonbridge ");
		expect(chip(m)).toBe("Moonbridge");
		press(m, "Backspace");
		press(m, "Backspace");
		expect(m.box.text).toBe('"Moonbridge" ');
		expect(chip(m)).toBe(null);
		expect(lists.at(-1)?.scope).toBeUndefined();
		// The text is the search: the same name typed bare is the scope, whatever was kept before.
		edit(m, "  ");
		edit(m, "Moonbridge ");
		expect(chip(m)).toBe("Moonbridge");
	});
});

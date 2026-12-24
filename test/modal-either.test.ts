import { afterEach, describe, expect, it } from "vitest";
import { App, type Scope } from "obsidian";
import { type Filter, findFilters } from "../src/filters/filter";
import { type Entry, JetModal, type ModalHost, type ScopeView, type Typed } from "../src/modal/jet-modal";
import { edit } from "./box";

const PROJECTS: ScopeView = { id: "projects", name: "Projects", kind: "", members: 34 };
/** "Projects" anywhere in the text is a scope's name. */
const typed = (text: string): Typed => {
	const at = text.search(/\bprojects\b/i);
	if (at < 0) return {};
	const rest = `${text.slice(0, at)} ${text.slice(at + 8)}`.replace(/\s+/g, " ").trim();
	return rest
		? { suggest: { scope: PROJECTS, others: [], name: text.slice(at, at + 8), rest, at } }
		: { hint: PROJECTS };
};
const known = (k: string): boolean => ["status", "type"].includes(k.toLowerCase());

const fakeHost = (over: Partial<ModalHost> = {}) => {
	const lists: Array<{ text: string; filters: Filter[] }> = [];
	const closed: string[] = [];
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (text, paint, _scope, filters = []) => {
			lists.push({ text, filters: [...filters] });
			paint([
				{ type: "header", label: "Results", count: 1 },
				{
					type: "item",
					path: "a.md",
					title: "a",
					titleRanges: [],
					crumb: "",
					meta: "",
					icon: "file-text",
				} as Entry,
			]);
		},
		open: () => {},
		hints: () => [["↵", "Open"]],
		// What the box held: its filters are in its text.
		closed: (t) => closed.push(t),
		previewOn: () => false,
		setPreviewOn: () => {},
		scopes: {
			typed,
			card: () => ({ name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] }),
			edit: () => {},
		},
		filters: {
			find: (t) => findFilters(t, known),
			values: () => [],
			tags: () => [["#garden", 3]],
			keys: () => [],
			scopes: () => [PROJECTS],
			complete: () => null,
			fix: () => null,
			preview: () => [],
			known,
		},
		...over,
	};
	return { host, lists, closed };
};

const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string) => {
	edit(m, text);
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
/** The chips in the box's text, as read out. */
const chips = (): string[] =>
	[...document.querySelectorAll(".jet-q .jet-ichip")].map((c) => c.getAttribute("aria-label") ?? "");
/** The marks in the box: joiners that join, dotted ones, brackets. */
const marks = (cls: string): string[] =>
	[...document.querySelectorAll(`.jet-q .${cls}`)].map((c) => c.textContent ?? "");
/** Each character typed at the caret, as keys come. */
const keys = (m: JetModal, text: string) => {
	for (const ch of text) m.box.view.dispatch(m.box.view.state.replaceSelection(ch), { userEvent: "input.type" });
};
const pasted = (m: JetModal, text: string) =>
	m.box.view.dispatch(m.box.view.state.replaceSelection(text), { userEvent: "input.paste" });
const open = (over: Partial<ModalHost> = {}) => {
	const h = fakeHost(over);
	const m = new JetModal(new App() as never, h.host);
	m.open();
	return { m, ...h };
};

describe("or, and and brackets in the box", () => {
	afterEach(() => document.body.replaceChildren());
	const tag = (t: string): Filter => ({ kind: "tag", tag: t });

	it("between plain words, or is dotted and searched as a word; ⇥ writes brackets and it joins", () => {
		const { m, lists } = open();
		type(m, "kitchen invoice or receipt");
		expect(marks("jet-q-offer")).toEqual(["or"]);
		expect(lists.at(-1)).toEqual({ text: "kitchen invoice or receipt", filters: [] });
		press(m, "Tab");
		expect(m.box.text).toBe("(kitchen invoice or receipt)");
		expect(marks("jet-q-join")).toEqual(["or"]);
		expect(marks("jet-q-br")).toEqual(["(", ")"]);
		expect(lists.at(-1)).toEqual({
			text: "",
			filters: [{ kind: "either", choices: [{ text: "kitchen invoice" }, { text: "receipt" }] }],
		});
	});

	it("beside a filter, or joins at once: and binds closer than or", () => {
		const { m, lists } = open();
		type(m, "#garden or invoice status:draft ");
		expect(marks("jet-q-join")).toEqual(["or"]);
		expect(chips()).toEqual(["tagged #garden", "status draft"]);
		expect(lists.at(-1)).toEqual({
			text: "",
			filters: [
				{
					kind: "either",
					choices: [
						{ filter: tag("#garden") },
						{ all: [{ kind: "prop", key: "status", value: "draft" }], words: "invoice" },
					],
				},
			],
		});
	});

	it("brackets group: words beside them rank, the choices inside must be there", () => {
		const { m, lists } = open();
		type(m, "kitchen (invoice or receipt)");
		expect(lists.at(-1)).toEqual({
			text: "kitchen ",
			filters: [{ kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] }],
		});
	});

	it("a joiner with nothing on one side is still being typed, and the search leaves it out", () => {
		const { m, lists } = open();
		type(m, "#garden or ");
		expect(lists.at(-1)).toEqual({ text: "", filters: [tag("#garden")] });
		expect(marks("jet-q-join")).toEqual([]);
	});

	it("⌫ right after a chip selects it, a second turns it back into its text; moving on makes it a chip again", () => {
		const { m } = open();
		type(m, "#garden tiles");
		m.box.select(7);
		press(m, "Backspace");
		expect($(".jet-q .jet-ichip.is-selected")).not.toBeNull();
		press(m, "Backspace");
		expect(chips()).toEqual([]);
		expect([m.box.text, m.box.from]).toEqual(["#garden tiles", 7]);
		m.box.view.dispatch({ selection: { anchor: 13 }, userEvent: "select" });
		expect(chips()).toEqual(["tagged #garden"]);
	});

	it("⌫ one space past a chip selects it too; ⌘⌫ on a selected chip takes it out with its joiner", () => {
		const { m, lists } = open();
		type(m, "tiles or #garden ");
		press(m, "Backspace");
		expect($(".jet-q .jet-ichip.is-selected")).not.toBeNull();
		press(m, "Backspace", ["Mod"]);
		expect(m.box.text).toBe("tiles ");
		expect(lists.at(-1)).toEqual({ text: "tiles ", filters: [] });
	});

	it("Esc lets a selected chip go first", () => {
		const { m, closed } = open();
		type(m, "#garden ");
		press(m, "Backspace");
		press(m, "Escape");
		expect($(".jet-q .jet-ichip.is-selected")).toBeNull();
		expect(m.box.text).toBe("#garden ");
		expect(closed).toEqual([]);
	});

	it("is remembered as written, and a recent search gets the same chips back", () => {
		const { m, closed } = open();
		type(m, "kitchen (invoice or receipt) #garden ");
		m.close();
		expect(closed).toEqual(["kitchen (invoice or receipt) #garden "]);
		document.body.replaceChildren();
		const h = fakeHost();
		const again = new JetModal(new App() as never, h.host, "kitchen (invoice or receipt) #garden ");
		again.open();
		expect(chips()).toEqual(["tagged #garden"]);
		expect(h.lists.at(-1)?.filters).toEqual([
			tag("#garden"),
			{ kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] },
		]);
	});

	it("typed key by key, pasted, or written whole: the same chips and the same search", () => {
		const searches = [
			"kitchen #garden or invoice ",
			"(#garden or tiles) and status:draft grout ",
			"status:draft or (invoice receipt) ",
			"bread or butter ",
			"#garden (a or b) c ",
		];
		for (const text of searches) {
			const ways = [
				(m: JetModal) => keys(m, text),
				(m: JetModal) => pasted(m, text),
				(m: JetModal) => type(m, text),
			];
			const seen = ways.map((enter) => {
				const o = open();
				enter(o.m);
				// Moving on finishes the last piece, as typing does once you leave it.
				o.m.box.view.dispatch({ selection: { anchor: 0 }, userEvent: "select" });
				o.m.box.view.dispatch({ selection: { anchor: text.length }, userEvent: "select" });
				const got = JSON.stringify({ chips: chips(), search: o.lists.at(-1) });
				document.body.replaceChildren();
				return got;
			});
			expect(new Set(seen).size, text).toBe(1);
		}
	});
});

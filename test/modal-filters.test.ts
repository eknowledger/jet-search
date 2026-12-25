import { undo } from "@codemirror/commands";
import { afterEach, describe, expect, it } from "vitest";
import { App, Menu, type Scope } from "obsidian";
import { type Filter, findFilters } from "../src/filters/filter";
import { type Entry, JetModal, type ModalHost, type ScopeView } from "../src/modal/jet-modal";
import { readerContext } from "../src/query/read";
import { edit, moveCaret } from "./box";

const COBALT: ScopeView = { id: "cobalt", name: "Cobalt", kind: "Projects", members: 34 };
const known = (k: string) => ["status", "type"].includes(k.toLowerCase());
const reader = readerContext({
	known,
	scopes: [{ id: "cobalt", name: "Cobalt", aliases: [], kind: "Projects", mode: "suggest" }],
	scopeJoin: "any",
});

const fakeHost = () => {
	const lists: Array<[string, string | undefined, string[]]> = [];
	const closed: Array<[string, string | undefined, string]> = [];
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (text, paint, scope, filters = []) => {
			lists.push([text, scope, filters.map((f) => f.kind)]);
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
		closed: (t, _o, f = "", ids = []) => closed.push([t, ids[0], f]),
		previewOn: () => false,
		setPreviewOn: () => {},
		copyLink: () => {},
		insertLink: () => {},
		create: () => {},
		scopes: {
			card: () => ({ name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] }),
			edit: () => {},
		},
		filters: {
			find: (t) => findFilters(t, known),
			known,
			reader: () => reader,
			values: () => [
				["status-report", 12],
				["meeting", 30],
			],
			tags: () => [["#cobalt", 34]],
			keys: () => [
				["status", 96],
				["type", 530],
			],
			scopes: () => [COBALT],
			complete: () => null,
			fix: () => null,
			preview: () => [],
		},
	};
	return { host, lists, closed };
};

const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string) => {
	edit(m, text);
};
/** The chips in the box's text: their words as drawn. */
const chips = () => [...document.querySelectorAll(".jet-q .jet-ichip")].map((c) => c.textContent);
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const pick = (title: string) => {
	const i = (
		Menu as unknown as { last: { items: Array<{ title: string; click: (() => void) | null }> } }
	).last.items.find((x) => x.title.startsWith(title));
	if (!i?.click) throw new Error(`no menu item ${title}`);
	i.click();
};

describe("filters as chips", () => {
	afterEach(() => document.body.replaceChildren());

	it("a finished filter becomes a chip where it was typed; an unfinished one is left out of the search", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "status:dra");
		expect(chips()).toEqual([]);
		expect(lists.at(-1)).toEqual(["", undefined, []]);
		type(m, "status:draft ");
		expect(chips()).toEqual(["statusdraft"]);
		// Nothing moves: the text stays as typed.
		expect(m.box.text).toBe("status:draft ");
		expect(lists.at(-1)).toEqual(["", undefined, ["prop"]]);
		type(m, "status:draft world #cobalt ");
		expect(chips()).toEqual(["statusdraft", "cobalt"]);
		expect(m.box.text).toBe("status:draft world #cobalt ");
		expect(lists.at(-1)).toEqual(["world ", undefined, ["prop", "tag"]]);
		expect($(".jet-hscope")?.textContent).toBe("· 2 filters");
	});

	it("⌫ right after a chip selects it, again turns it back into its text, being typed", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "in:Cobalt status:draft world");
		expect(chips()).toEqual(["Cobalt", "statusdraft"]);
		m.box.select(22);
		press(m, "Backspace");
		expect($(".jet-q .jet-ichip.is-selected")?.textContent).toBe("statusdraft");
		press(m, "Backspace");
		expect(chips()).toEqual(["Cobalt"]);
		expect([m.box.text, m.box.from]).toEqual(["in:Cobalt status:draft world", 22]);
		// Being typed, it is not searched.
		expect(lists.at(-1)).toEqual(["world", "cobalt", []]);
	});

	it("a quoted filter is a chip too; ⌘⌫ on a selected chip takes it out", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, 'status:draft type:"ai note" ');
		expect(chips()).toEqual(["statusdraft", "typeai note"]);
		press(m, "Backspace");
		press(m, "Backspace", ["Mod"]);
		expect(chips()).toEqual(["statusdraft"]);
		expect(m.box.text).toBe("status:draft ");
		press(m, "Backspace");
		press(m, "Backspace", ["Mod"]);
		expect(chips()).toEqual([]);
		expect(m.box.text).toBe("");
	});

	it("× on a chip takes it out with its joiner, an undo step", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "status:draft or type:note world ");
		const x = document.querySelector(".jet-q .jet-ichip .jet-chx");
		expect(x).not.toBeNull();
		x?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
		expect(m.box.text).toBe("type:note world ");
		expect(chips()).toEqual(["typenote"]);
		expect(undo(m.box.view)).toBe(true);
		expect(m.box.text).toBe("status:draft or type:note world ");
	});

	it("⇥ on a date that does not read writes the form that does, an undo step", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen created:past 2024 tiles");
		expect(lists.at(-1)?.[0]).not.toBe("kitchen tiles");
		press(m, "Tab");
		expect(m.box.text).toBe("kitchen created:after 2024 tiles");
		expect(m.box.from).toBe(m.box.text.length);
		expect(chips()).toEqual(["createdafter 2024"]);
		expect(undo(m.box.view)).toBe(true);
		expect(m.box.text).toBe("kitchen created:past 2024 tiles");
	});

	it("typing a piece asks for no new search while only it changes; the list stays as it was", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		for (const t of ["w", "wo", "world", "world ", "world s", "world st", "world status:", "world status:dr"])
			type(m, t);
		const asked = lists.length;
		// "status:" onwards is a piece being typed: the search for "world" is the one shown.
		for (const t of ["world status:dra", "world status:draf", "world status:draft"]) type(m, t);
		expect(lists.length).toBe(asked);
		expect(document.querySelectorAll(".jet-row").length).toBe(1);
		type(m, "world status:draft ");
		expect(lists.at(-1)).toEqual(["world ", undefined, ["prop"]]);
		// A filter typed first: the empty state is asked once, then kept while the filter is typed.
		type(m, "");
		const empty = lists.length;
		for (const t of ["s", "st", "status:", "status:d", "status:dr"]) type(m, t);
		expect(lists.slice(empty).map((l) => l[0])).toEqual(["s", "st", "status:", ""]);
	});

	it("moving the caret off the piece being typed finishes it, and the search with it is asked", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "world status:draft");
		expect(lists.at(-1)?.[2]).toEqual([]);
		moveCaret(m, 0);
		expect(chips()).toEqual(["statusdraft"]);
		expect(lists.at(-1)?.[2]).toEqual(["prop"]);
		expect(document.querySelector(".jet-rl-say")?.textContent).toContain("status draft");
	});

	it("a date that does not read is searched as its words, and the line says it", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen created:lunch ");
		expect(lists.at(-1)).toEqual(["kitchen created:lunch ", undefined, []]);
		expect(document.querySelector(".jet-rl-miss")?.textContent).toContain("isn't a date Jet reads");
		expect(document.querySelector(".jet-notice")).toBeNull();
	});

	it("a ) that closes no ( is said on the line, and the rest is searched", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, ") health");
		expect(lists.at(-1)).toEqual(["health", undefined, []]);
		expect(document.querySelector(".jet-rl-miss")?.textContent).toContain("closes no “(”");
		expect(document.querySelector(".jet-notice")).toBeNull();
	});

	it("a bracket of Obsidian's own operators is theirs: no miss, and the search keeps it as typed (#133)", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "line:(tomatoes compost)");
		expect(lists.at(-1)?.[0]).toBe("line:(tomatoes compost)");
		expect(document.querySelector(".jet-rl-miss")).toBeNull();
	});

	it("with a date that does not read, the bar still lights the filters the chips hold", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "title:only created:lunch ");
		press(m, "f", ["Mod"]);
		const title = [...document.querySelectorAll<HTMLElement>(".jet-fbar .jet-fb")].find((b) =>
			b.textContent?.startsWith("Title only"),
		);
		expect(title?.hasClass("is-on")).toBe(true);
	});

	it("↵ on a piece whose search finds nothing opens nothing later", async () => {
		const { host } = fakeHost();
		const opened: string[] = [];
		host.open = (p) => void opened.push(p);
		const list = host.list;
		let late: (() => void) | null = null;
		host.list = (text, paint, ...rest) => {
			paint([{ type: "header", label: "Results", count: 0 }]);
			late = () => list(text, paint, ...rest);
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "world status:draft");
		press(m, "Enter");
		// ↑ (a key after ↵): the open is let go; the rows that come later open nothing.
		m.box.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
		(late as (() => void) | null)?.();
		await new Promise((r) => setTimeout(r, 0));
		expect(opened).toEqual([]);
	});

	it("a filter typed alone after a search: nothing is asked, the host lets the search go, the list waits for it", () => {
		const { host, lists } = fakeHost();
		let idle = 0;
		host.idle = () => void idle++;
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen");
		const asked = lists.length;
		for (const t of ["kitchen:", "status:", "status:d", "status:dr"]) type(m, t);
		// `kitchen:` and `status:` are words; `status:d` is a filter being typed, alone: nothing to search yet.
		expect(lists.length).toBe(asked + 2);
		expect(idle).toBe(1);
		// No row of the search let go stays: the list says it waits, in one calm row, and the line says why.
		expect(document.querySelectorAll(".jet-row")).toHaveLength(0);
		expect(document.querySelector(".jet-notice")?.textContent).toContain("Searched once the filter is finished");
		expect(document.querySelector(".jet-rl-say")?.textContent).toBe("Typing a filter…");
		type(m, "status:draft ");
		expect(lists.at(-1)).toEqual(["", undefined, ["prop"]]);
	});

	it("a filter typed alone into an empty box: the list shown stays, and nothing is asked again", () => {
		const { host, lists } = fakeHost();
		let idle = 0;
		host.idle = () => void idle++;
		const m = new JetModal(new App() as never, host);
		m.open();
		const asked = lists.length;
		const rows = [...document.querySelectorAll(".jet-list > *")];
		for (const t of ["#h", "#ho", "#hom"]) type(m, t);
		expect(lists.length).toBe(asked);
		expect(idle).toBe(0);
		expect([...document.querySelectorAll(".jet-list > *")]).toEqual(rows);
		expect(document.querySelector(".jet-notice")).toBeNull();
	});

	it("↵ finishes the piece being typed, then opens from the search that holds it", () => {
		const { host, lists } = fakeHost();
		const opened: string[] = [];
		host.open = (p) => void opened.push(`${p}:${lists.at(-1)?.[2].join(",")}`);
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "world status:draft");
		expect(lists.at(-1)?.[2]).toEqual([]);
		press(m, "Enter");
		expect(opened).toEqual(["a.md:prop"]);
	});

	it("↵ on a piece being typed waits for the rows: a first paint with none opens nothing", async () => {
		const { host } = fakeHost();
		const opened: string[] = [];
		host.open = (p) => void opened.push(p);
		const list = host.list;
		host.list = (text, paint, ...rest) => {
			// The rows come later, after a paint with only the header.
			paint([{ type: "header", label: "Results", count: 0 }]);
			setTimeout(() => list(text, paint, ...rest), 0);
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "world status:draft");
		await new Promise((r) => setTimeout(r, 5));
		press(m, "Enter");
		expect(opened).toEqual([]);
		await new Promise((r) => setTimeout(r, 5));
		expect(opened).toEqual(["a.md"]);
	});

	it("↵ opens as before when nothing is being typed", () => {
		const { host } = fakeHost();
		const opened: string[] = [];
		host.open = (p) => void opened.push(p);
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "status:draft world");
		press(m, "Enter");
		expect(opened).toEqual(["a.md"]);
	});

	it("the window losing focus finishes the piece being typed", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "world status:draft");
		expect(chips()).toEqual([]);
		window.dispatchEvent(new Event("blur"));
		expect(chips()).toEqual(["statusdraft"]);
		expect(lists.at(-1)?.[2]).toEqual(["prop"]);
		m.close();
		// Closed, it no longer listens.
		window.dispatchEvent(new Event("blur"));
	});

	it("a search with more words and choices than the engine holds is said, and never run", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen ");
		const asked = lists.length;
		const many = Array.from({ length: 33 }, (_, i) => `w${i}x`).join(" or ");
		type(m, `(${many}) `);
		expect(lists.length).toBe(asked);
		expect($(".jet-notice .jet-nt")?.textContent).toBe("Too many choices to search at once");
		expect(document.querySelectorAll(".jet-row")).toHaveLength(0);
		// Fewer choices run.
		type(m, `(${Array.from({ length: 30 }, (_, i) => `w${i}x`).join(" or ")}) `);
		expect(lists.length).toBe(asked + 1);
		expect($(".jet-notice")).toBeNull();
	});

	it("the value list, ⌘K and the explain pane leave the piece being typed as it is", async () => {
		const { host, lists } = fakeHost();
		host.actions = () => [{ id: "open", label: "Open", icon: "file" }];
		host.act = () => true;
		host.explain = {
			run: () => Promise.resolve({ search: { head: "", notes: [] }, note: null, lines: () => [] }) as never,
			find: () => [],
			keep: () => {},
		};
		const fl = host.filters;
		if (!fl) throw new Error("no filters");
		fl.complete = (text, caret) => {
			const at = text.lastIndexOf("status:");
			return at < 0
				? null
				: { from: at + 7, to: caret, title: "status", items: [{ label: "draft", insert: "draft " }] };
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "world status:dr");
		expect(document.querySelector(".jet-ac")).not.toBeNull();
		const asked = lists.length;
		const typing = () => m.box.read?.tokens.some((t) => t.t === "piece" && !t.finished);
		expect(typing()).toBe(true);
		press(m, "k", ["Mod"]);
		expect(document.querySelector(".jet-act")).not.toBeNull();
		expect(typing()).toBe(true);
		press(m, "Escape");
		press(m, "e", ["Mod", "Shift"]);
		await new Promise((r) => setTimeout(r, 0));
		expect(document.querySelector(".jet-modal")?.classList.contains("is-explaining")).toBe(true);
		expect(typing()).toBe(true);
		expect(chips()).toEqual([]);
		expect(lists.length).toBe(asked);
	});

	it("the line under the box says how the search reads, in the style the setting picks", () => {
		const { host } = fakeHost();
		let style: "icons" | "text" | "none" = "icons";
		(host.filters as NonNullable<ModalHost["filters"]>).readout = () => style;
		const said = () => document.querySelector(".jet-rl-say")?.textContent;
		let m = new JetModal(new App() as never, host);
		m.open();
		expect(document.querySelector(".jet-in + .jet-rl")).not.toBeNull();
		type(m, "(status:draft or type:note) tiles");
		expect(said()).toBe("Only(status draftortype note)· ranked bytiles");
		m.close();
		style = "text";
		m = new JetModal(new App() as never, host);
		m.open();
		type(m, "(status:draft or type:note) tiles");
		expect(said()).toBe("Only (status draft or type note) · ranked by tiles");
		// The chips say it in words too.
		expect(document.querySelector(".jet-q .jet-ichip .jet-fh")?.textContent).toBe("status");
		m.close();
		style = "none";
		m = new JetModal(new App() as never, host);
		m.open();
		type(m, "status:draft tiles");
		expect(said()).toBe("");
		expect(document.querySelector(".jet-rl")).not.toBeNull();
	});

	it("the line says what ⇥ would do: a date's fix, the brackets a dotted joiner gets", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen created:past 2024 tiles");
		expect(document.querySelector(".jet-rl-miss")?.textContent).toBe("“created:past 2024” isn't a date Jet reads");
		expect(document.querySelector(".jet-rl-keys")?.textContent).toBe("⇥after 2024");
		type(m, "kitchen invoice or receipt");
		expect(document.querySelector(".jet-rl-keys")?.textContent).toBe("⇥join:(kitchenandinvoice)orreceipt");
		press(m, "Tab");
		expect(m.box.text).toBe("(kitchen invoice or receipt)");
		expect(document.querySelector(".jet-rl-keys")?.textContent).toBe("");
	});

	it("a near miss still being typed waits, and the line offers its fix: ⇥ writes it", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "created:past 2024 ");
		expect(document.querySelector(".jet-rl-miss")).toBeNull();
		expect(document.querySelector(".jet-rl-say")?.textContent).toBe("Typing a filter…");
		expect(document.querySelector(".jet-rl-keys")?.textContent).toBe("⇥after 2024");
		press(m, "Tab");
		expect(m.box.text).toBe("created:after 2024 ");
		expect(chips()).toEqual(["createdafter 2024"]);
	});

	it("no line where the box reads no filters", () => {
		const { host } = fakeHost();
		delete host.filters;
		const m = new JetModal(new App() as never, host);
		m.open();
		expect(document.querySelector(".jet-rl")).toBeNull();
	});

	it("a note made from the search (⇧↵) is named by its words, not its filters", () => {
		const { host } = fakeHost();
		const made: string[] = [];
		host.create = (name) => void made.push(name);
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "#cobalt kitchen (status:draft or type:note) plan");
		expect(host.hints).toBeDefined();
		press(m, "Enter", ["Shift"]);
		expect(made).toEqual(["kitchen plan"]);
	});

	it("a key draws the key hints once when the list is painted at once", () => {
		const { host } = fakeHost();
		let asked = 0;
		const hints = host.hints;
		host.hints = (...a) => {
			asked++;
			return hints(...a);
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "kitchen");
		asked = 0;
		type(m, "kitchen t");
		expect(asked).toBe(1);
		expect(document.querySelector(".jet-ft")?.textContent).toContain("Open");
	});

	it("⌘F shows the bar: Edited, Type, Tags, In, Title only and Clear", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		expect($(".jet-fbar")?.hasClass("is-hidden")).toBe(true);
		press(m, "f", ["Mod"]);
		expect($(".jet-fbar")?.hasClass("is-hidden")).toBe(false);
		const button = (t: string) =>
			[...document.querySelectorAll<HTMLElement>(".jet-fbar .jet-fb")].find((b) => b.textContent?.startsWith(t));
		button("Edited")?.click();
		pick("Past 7 days");
		button("Type")?.click();
		pick("status-report");
		button("Tags")?.click();
		pick("#cobalt");
		expect(chips()).toEqual(["editedpast 7 days", "typestatus-report", "cobalt"]);
		// The bar writes each into the text, as you would type it.
		expect(m.box.text).toBe("edited:7d type:status-report #cobalt ");
		button("Title only")?.click();
		expect(lists.at(-1)?.[2]).toEqual(["edited", "prop", "tag", "title"]);
		button("In")?.click();
		pick("Cobalt");
		expect(lists.at(-1)?.[1]).toBe("cobalt");
		button("Clear")?.click();
		expect(chips()).toEqual([]);
		expect(lists.at(-1)).toEqual(["", undefined, []]);
	});

	it("+ Filter writes the key at the end of the box, after a space when the box holds any text", () => {
		const { host } = fakeHost();
		const filterButton = () =>
			[...document.querySelectorAll<HTMLElement>(".jet-fbar .jet-fb")].find((b) => b.textContent === "Filter");
		for (const [before, after] of [
			["", "status:"],
			["  ", "  status:"],
			["kitchen", "kitchen status:"],
		] as const) {
			const m = new JetModal(new App() as never, host);
			m.open();
			type(m, before);
			press(m, "f", ["Mod"]);
			filterButton()?.click();
			pick("status");
			expect(m.box.text).toBe(after);
			expect(m.box.from).toBe(after.length);
			m.close();
			document.body.replaceChildren();
		}
	});

	it("closing tells the host the text as written and its filters, the words left out", () => {
		const { host, closed } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		type(m, "status:draft world");
		m.close();
		expect(closed.at(-1)).toEqual(["status:draft world", undefined, "status:draft"]);
	});
});

export type { Filter };

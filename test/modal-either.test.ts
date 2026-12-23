import { afterEach, describe, expect, it } from "vitest";
import { App, type Scope } from "obsidian";
import { type Filter, filterText, findFilters } from "../src/filters/filter";
import { type Entry, JetModal, type ModalHost, type ScopeView, type Typed } from "../src/modal/jet-modal";
import { edit, layOut } from "./box";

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
		closed: (t, _o, _s, f = []) => closed.push([...f.map(filterText), t].join(" ")),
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
const chips = (): string[] => [...document.querySelectorAll(".jet-fchip")].map((c) => c.textContent ?? "");
const hint = (): string => ($(".jet-ihint")?.hasClass("is-hidden") ? "" : ($(".jet-ihint")?.textContent ?? ""));
const tints = (): number => document.querySelectorAll(".jet-tint:not(.is-hidden)").length;
const open = (over: Partial<ModalHost> = {}) => {
	const h = fakeHost(over);
	const m = new JetModal(new App() as never, h.host);
	m.open();
	return { m, ...h };
};

describe("either-or chips in the box", () => {
	afterEach(() => document.body.replaceChildren());

	it("tints or and offers the choices once the next word starts; nothing changes without ⇥", () => {
		const { m, lists } = open();
		type(m, "kitchen invoice or");
		expect(hint()).toBe("");
		expect(tints()).toBe(0);
		type(m, "kitchen invoice or rec");
		expect(hint()).toBe("⇥Either invoice or rec");
		expect(tints()).toBe(1);
		// Over the `or` where it is drawn (16 characters in), 3 px wider each side.
		layOut(m);
		const tint = document.querySelector<HTMLElement>(".jet-tint:not(.is-hidden)");
		expect([tint?.style.left, tint?.style.width]).toEqual([`${20 + 9 * 16 - 3}px`, `${9 * 2 + 6}px`]);
		expect(lists.at(-1)).toEqual({ text: "kitchen invoice or rec", filters: [] });
	});

	it("⇥ makes the choices one chip; the rest stays text and still means and", () => {
		const { m, lists } = open();
		type(m, "kitchen invoice or receipt");
		press(m, "Tab");
		expect(chips()).toEqual(["invoiceorreceipt"]);
		expect(m.box.text).toBe("kitchen");
		expect(lists.at(-1)?.filters).toEqual([
			{ kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] },
		]);
		expect(hint()).toBe("");
		// A chip of words is not a filter: the header does not count it.
		expect($(".jet-list")?.textContent).not.toContain("filter");
	});

	it("counts a chip with a filter among its choices as a filter in the header", () => {
		const { m } = open();
		type(m, "#home or budget");
		press(m, "Tab");
		expect($(".jet-list")?.textContent).toContain("1 filter");
	});

	it("makes every chip of the text with one ⇥, the hint naming the last and the count of the others", () => {
		const { m } = open();
		type(m, "invoice or receipt kitchen or bathroom");
		expect(hint()).toBe("⇥Either kitchen or bathroom (+1)");
		expect(tints()).toBe(2);
		press(m, "Tab");
		expect(chips()).toEqual(["invoiceorreceipt", "kitchenorbathroom"]);
		expect(m.box.text).toBe("");
	});

	it("adds the words after a leading or to the chip before them", () => {
		const { m } = open();
		type(m, "invoice or receipt");
		press(m, "Tab");
		type(m, "or tax");
		expect(hint()).toBe("⇥Add tax as another choice");
		press(m, "Tab");
		expect(chips()).toEqual(["invoiceorreceiptortax"]);
	});

	it("keeps finished filters around or as text until ⇥, searched as filters meanwhile", () => {
		const { m, lists } = open();
		type(m, "#garden or #home budget");
		expect(chips()).toEqual([]);
		expect(lists.at(-1)).toEqual({
			text: "or budget",
			filters: [
				{ kind: "tag", tag: "#garden" },
				{ kind: "tag", tag: "#home" },
			],
		});
		press(m, "Tab");
		expect(chips()).toEqual(["tag#gardenortag#home"]);
		expect(m.box.text).toBe("budget");
	});

	it("an or typed after a filter chip offers the chip and the new term as choices", () => {
		const { m } = open();
		type(m, "#garden ");
		expect(chips()).toEqual(["tag#garden"]);
		type(m, "or #home");
		expect(hint()).toBe("⇥Either tag #garden or #home");
		press(m, "Tab");
		expect(chips()).toEqual(["tag#gardenortag#home"]);
	});

	it("wins over a scope's name in the text; without the or, the scope is offered again", () => {
		const { m } = open();
		type(m, "invoice or Projects");
		expect(hint()).toBe("⇥Either invoice or Projects");
		expect($(".jet-ban")?.isConnected ?? false).toBe(false);
		type(m, "invoice Projects");
		expect($(".jet-ban")?.textContent).toContain("Search in Projects");
	});

	it("makes no offer while searching by meaning", () => {
		const { m } = open({
			meaning: { available: () => true, questions: () => "meaning" },
		});
		type(m, "how do I file an invoice or a receipt?");
		expect(hint()).toBe("");
	});

	it("⌫ at the start selects the chip, a second removes it; its × removes it too", () => {
		const { m } = open();
		type(m, "invoice or receipt");
		press(m, "Tab");
		m.box.select(0);
		press(m, "Backspace");
		expect($(".jet-fchip")?.hasClass("is-selected")).toBe(true);
		press(m, "Backspace");
		expect(chips()).toEqual([]);
		type(m, "a or b");
		press(m, "Tab");
		$(".jet-fchip .jet-chx")?.click();
		expect(chips()).toEqual([]);
	});

	it("is remembered as typed in parentheses, and a recent search gets its chip back", () => {
		const { m, closed } = open();
		type(m, "kitchen invoice or receipt");
		press(m, "Tab");
		m.close();
		expect(closed).toEqual(["(invoice or receipt) kitchen"]);
		document.body.replaceChildren();
		const again = new JetModal(new App() as never, fakeHost().host, "(invoice or receipt) kitchen");
		again.open();
		expect(chips()).toEqual(["invoiceorreceipt"]);
		expect(again.box.text).toBe("kitchen");
	});
});

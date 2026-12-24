import { undo } from "@codemirror/commands";
import { afterEach, describe, expect, it } from "vitest";
import { App, Menu, type Scope } from "obsidian";
import { type Entry, JetModal, type ModalHost, type ScopeView } from "../src/modal/jet-modal";
import { readerContext } from "../src/query/read";
import { edit } from "./box";

const COBALT: ScopeView = { id: "cobalt", name: "Cobalt", kind: "Projects", members: 34 };
const OKR: ScopeView = { id: "okr", name: "OKR", kind: "Areas", members: 92 };
const READER = readerContext({
	known: () => false,
	scopes: [COBALT, OKR].map((v) => ({ id: v.id, name: v.name, aliases: [], kind: v.kind, mode: "suggest" as const })),
	scopeJoin: "any",
});

const fakeHost = (restore: ReturnType<NonNullable<ModalHost["restore"]>> = null) => {
	const lists: Array<[string, string | undefined, number]> = [];
	const host: ModalHost = {
		placeholder: "Search notes…",
		list: (text, paint, scope, filters = []) => {
			lists.push([text, scope, filters.length]);
			paint(
				text || scope || filters.length
					? [{ type: "header", label: "Results", count: 0 }]
					: [
							{
								type: "scopes",
								label: "Search in",
								chips: [{ scope: COBALT, here: true }, { scope: OKR }],
								more: 3,
							},
							{ type: "header", label: "Recent searches" },
							{
								type: "search",
								query: "in:Cobalt status:draft world",
								parts: [{ chip: ["", "Cobalt"] }, { chip: ["status", "draft"] }, { text: "world" }],
							},
						],
			);
		},
		open: () => {},
		hints: () => [],
		closed: () => {},
		previewOn: () => false,
		setPreviewOn: () => {},
		copyLink: () => {},
		insertLink: () => {},
		create: () => {},
		restore: () => restore,
		filters: {
			find: () => [],
			values: () => [],
			tags: () => [],
			keys: () => [],
			scopes: () => [COBALT, OKR],
			complete: () => null,
			fix: () => null,
			preview: () => [],
			reader: () => READER,
		},
		scopes: {
			card: () => ({ name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] }),
			edit: () => {},
		},
	};
	return { host, lists };
};
const press = (m: JetModal, key: string, mods: Parameters<Scope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);

describe("the empty state with scopes; persisted filters", () => {
	afterEach(() => document.body.replaceChildren());

	it("All N lists every scope as Name · [Kind] (notes); one applies it", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		$(".jet-schip.is-all")?.click();
		const items = (Menu as unknown as { last: { items: Array<{ title: string; click: (() => void) | null }> } })
			.last.items;
		expect(items.map((i) => i.title)).toEqual(["Cobalt · [Projects] (34)", "OKR · [Areas] (92)"]);
		items[1]?.click?.();
		// Written into the box, a chip.
		expect(m.box.text).toBe("in:OKR ");
		expect(lists.at(-1)).toEqual(["", "okr", 0]);
	});

	it("lists scopes as chips, the open note's first with ⇥; Tab or a click applies one", () => {
		const { host, lists } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		expect([...document.querySelectorAll(".jet-schip")].map((c) => c.textContent)).toEqual([
			"Cobalt34⇥",
			"OKR92",
			"All 5 ▾",
		]);
		expect(press(m, "Tab")).toBe(true);
		expect(lists.at(-1)).toEqual(["", "cobalt", 0]);
		m.close();
		const n = new JetModal(new App() as never, host);
		n.open();
		[...document.querySelectorAll<HTMLElement>(".jet-schip")]
			.find((c) => c.textContent?.startsWith("OKR"))
			?.click();
		expect(lists.at(-1)).toEqual(["", "okr", 0]);
	});

	it("a recent search shows its scope and filters as chips", () => {
		const { host } = fakeHost();
		const m = new JetModal(new App() as never, host);
		m.open();
		const row = document.querySelector(".jet-row-search");
		expect([...(row?.querySelectorAll(".jet-mchip") ?? [])].map((c) => c.textContent)).toEqual([
			"Cobalt",
			"statusdraft",
		]);
		expect(row?.textContent).toContain("world");
	});

	it("restores the last scope and filters, pinned, until you change them", () => {
		const { host, lists } = fakeHost({ scope: COBALT, filters: "edited:7d" });
		const m = new JetModal(new App() as never, host);
		m.open();
		expect(lists.at(-1)).toEqual(["", "cobalt", 1]);
		// The kept scope and filter are written into the box, each a chip drawn pinned.
		expect(m.box.text).toBe("in:Cobalt edited:7d ");
		const pins = [...document.querySelectorAll(".jet-q .jet-ichip")].map((c) => c.hasClass("is-pinned"));
		expect(pins).toEqual([true, true]);
		press(m, "Escape");
		expect($(".jet-q .jet-ichip")).toBeNull();
	});

	it("a recent search chosen and Clear are undo steps: ⌘Z brings back the text before", () => {
		const { host } = fakeHost();
		// A recent search with no scope (a scope's name is still taken out of the text as it was).
		const list = host.list;
		host.list = (text, paint, ...rest) =>
			list(
				text,
				(e) => paint(e.map((x) => (x.type === "search" ? { ...x, query: "status:draft world" } : x))),
				...rest,
			);
		const m = new JetModal(new App() as never, host);
		m.open();
		edit(m, "kitchen");
		press(m, "Escape");
		expect(m.box.text).toBe("");
		expect(undo(m.box.view)).toBe(true);
		expect(m.box.text).toBe("kitchen");
		press(m, "Escape");
		document.querySelector<HTMLElement>(".jet-row-search")?.click();
		expect(m.box.text).toBe("status:draft world");
		expect(undo(m.box.view)).toBe(true);
		expect(m.box.text).toBe("");
	});

	it("keeps the filters as written when it closes, the words left out", () => {
		const { host } = fakeHost();
		const kept: Array<string | undefined> = [];
		host.closed = (_t, _o, _s, filters) => kept.push(filters);
		const m = new JetModal(new App() as never, host);
		m.open();
		m.box.setText("kitchen (#home or #cobalt) edited:7d tiles");
		m.close();
		expect(kept).toEqual(["(#home or #cobalt) edited:7d"]);
	});
});

export type { Entry };

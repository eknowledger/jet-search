import { afterEach, describe, expect, it, vi } from "vitest";
import { App, type Scope as KeyScope, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import { type Entry, JetModal } from "../src/modal/jet-modal";
import type { Scope } from "../src/scopes/model";
import type { Where } from "../src/scopes/where";
import type { Search } from "../src/search";

const scope = (id: string, name: string): Scope => ({
	id,
	name,
	aliases: [],
	kind: "",
	rules: [{ kind: "folder", path: name }],
	combine: "any",
	mode: "suggest",
	source: "manual",
});
const SCOPES = [
	scope("health", "Health"),
	scope("hm", "Half Marathon"),
	scope("home", "Home"),
	scope("cook", "Cooking"),
	scope("fin", "Finances"),
	scope("term", "Half Term"),
	scope("office", "Home Office"),
];
const MEMBERS: Record<string, string[]> = {
	health: ["a.md", "b.md", "c.md", "d.md"],
	hm: ["c.md", "d.md", "e.md"],
	home: ["h.md"],
	cook: ["k.md"],
	fin: ["f.md"],
	term: ["t.md"],
	office: ["o.md"],
};

/** The real host over scopes held in memory; the search records what it is asked. */
const setup = (join: "any" | "all" = "any", auto: string[] = []) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	for (const p of Object.values(MEMBERS).flat()) files.set(p, new TFile(p));
	const data = normalizeData(null);
	data.scopes = SCOPES.map((x) => (auto.includes(x.id) ? { ...x, mode: "auto" as const } : x));
	data.settings.scopeJoin = join;
	const asked: Array<{ text: string; scope?: Where }> = [];
	const access: HostScopes = {
		all: () => data.scopes,
		ensure: () => {},
		count: (id) => MEMBERS[id]?.length ?? 0,
		membersOf: (id) => new Set(MEMBERS[id] ?? []),
		ruleCount: () => 1,
		edit: () => {},
		ambiguity: () => null,
		measure: () => {},
	};
	const search = {
		list: (text: string, paint: (e: Entry[]) => void, scope?: Where) => {
			asked.push({ text, scope });
			paint([
				{ type: "header", label: "Results", count: 1 },
				{ type: "item", path: "c.md", title: "c", titleRanges: [], crumb: "", meta: "", icon: "file-text" },
			]);
		},
		warm: () => {},
		idle: () => {},
	} as unknown as Search;
	const host = new JetHost(
		app as never,
		() => data,
		() => {},
		() => false,
		() => search,
		undefined,
		access,
		new FilterSets(app as never),
	);
	const m = new JetModal(app as never, host);
	m.open();
	return { m, host, data, asked };
};

const press = (m: JetModal, key: string, mods: Parameters<KeyScope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string) => {
	m.inputEl.value = text;
	m.inputEl.setSelectionRange(text.length, text.length);
	m.inputEl.dispatchEvent(new Event("input"));
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const banner = (): string => ($(".jet-ban")?.isConnected ? ($(".jet-ban .jet-bt")?.textContent ?? "") : "");
/** The chips and the joining words between them, in order. */
const row = (): string[] =>
	[...document.querySelectorAll(".jet-in .jet-chip:not(.is-hidden) .jet-chl, .jet-in .jet-join")].map(
		(e) => e.textContent ?? "",
	);
/** Typed key by key: each key goes after what the box holds then (a chip made on the way takes its words). */
const typeKeys = (m: JetModal, text: string) => {
	for (const key of text) type(m, m.inputEl.value + key);
};
const header = (): string => $(".jet-list .jet-hn")?.textContent ?? $(".jet-list")?.textContent ?? "";
const addScope = (m: JetModal, name: string) => {
	type(m, name);
	press(m, "Tab");
};

describe("several scopes: any of them, or all of them", () => {
	afterEach(() => document.body.replaceChildren());

	it("the quick way: side by side, said with or", () => {
		const { m, asked } = setup();
		addScope(m, "Home");
		addScope(m, "Cooking");
		expect(row()).toEqual(["Home", "Cooking"]);
		expect(m.inputEl.placeholder).toBe("Search in Home or Cooking…");
		expect(header()).toContain("in Home or Cooking");
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual(["home", "cook"]);
	});

	it("a typed and offers the notes in both, with their count; ⇥ adds it and shows the word", () => {
		const { m, asked } = setup();
		addScope(m, "Health");
		type(m, "and Half Marathon");
		expect(banner()).toBe("Notes in both Health and Half Marathon · 2 notes");
		expect($(".jet-ban .jet-bk")?.textContent).toBe("⇥Add⇧⇥Only Half Marathon");
		expect(document.querySelectorAll(".jet-tint:not(.is-hidden)").length).toBe(1);
		press(m, "Tab");
		expect(row()).toEqual(["Health", "and", "Half Marathon"]);
		expect(m.inputEl.value).toBe("");
		expect(m.inputEl.placeholder).toBe("Search in Health and Half Marathon…");
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual({ all: ["health", "hm"] });
	});

	it("⇧⇥ on that offer searches the new scope alone", () => {
		const { m } = setup();
		addScope(m, "Health");
		type(m, "and Half Marathon");
		press(m, "Tab", ["Shift"]);
		expect(row()).toEqual(["Half Marathon"]);
	});

	it("a typed or adds it as notes in either", () => {
		const { m, asked } = setup("all");
		addScope(m, "Health");
		type(m, "or Half Marathon");
		expect(banner()).toBe("Add Half Marathon (notes in either)");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual(["health", "hm"]);
	});

	it("your setting decides the quick way: notes in all of them, with no word between", () => {
		const { m, asked } = setup("all");
		addScope(m, "Health");
		addScope(m, "Half Marathon");
		expect(row()).toEqual(["Health", "Half Marathon"]);
		expect(m.inputEl.placeholder).toBe("Search in Health and Half Marathon…");
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual({ all: ["health", "hm"] });
	});

	it("the other word for a third scope moves every scope to it, and the offer says so", () => {
		const { m } = setup();
		addScope(m, "Health");
		type(m, "and Half Marathon");
		press(m, "Tab");
		type(m, "or Finances");
		expect(banner()).toBe("Notes in any of Health, Half Marathon or Finances");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon", "or", "Finances"]);
	});

	it("two names with and before either is a chip make both chips at once", () => {
		const { m } = setup();
		type(m, "Health and Half Marathon");
		expect(banner()).toBe("Notes in both Health and Half Marathon · 2 notes");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "and", "Half Marathon"]);
	});

	it("two names with and stay an offer when the second is on Auto", () => {
		const { m } = setup("any", ["hm"]);
		type(m, "Health and Half Marathon ");
		expect(row()).toEqual([]);
		expect(banner()).toBe("Notes in both Health and Half Marathon · 2 notes");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "and", "Half Marathon"]);
	});

	it("with a filter chip on too, or before a scope's name joins the scopes", () => {
		const { m } = setup();
		addScope(m, "Health");
		type(m, "#run ");
		type(m, "or Half Marathon");
		expect(banner()).toBe("Add Half Marathon (notes in either)");
		expect($(".jet-ihint")?.hasClass("is-hidden")).toBe(true);
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
	});

	it("a joining word and a name with no chip yet are searched as words", () => {
		const { m, asked } = setup();
		type(m, "and Half Marathon");
		expect(banner()).toBe("");
		expect(row()).toEqual([]);
		expect(asked.at(-1)).toEqual({ text: "and Half Marathon", scope: undefined });
	});

	it("⌫ removes the last scope and the word before it", () => {
		const { m } = setup();
		addScope(m, "Health");
		type(m, "and Half Marathon");
		press(m, "Tab");
		m.inputEl.setSelectionRange(0, 0);
		press(m, "Backspace");
		press(m, "Backspace");
		expect(row()).toEqual(["Health"]);
		expect(m.inputEl.value).toBe("Half Marathon ");
	});

	it("no note in both: says so, and ⌫ makes it notes in either", () => {
		const { m } = setup();
		addScope(m, "Home");
		type(m, "and Cooking");
		press(m, "Tab");
		expect($(".jet-list")?.textContent).toContain("No note is in both Home and Cooking");
		expect($(".jet-list")?.textContent).toContain("Notes in either");
		m.inputEl.setSelectionRange(0, 0);
		press(m, "Backspace");
		expect(row()).toEqual(["Home", "or", "Cooking"]);
		expect($(".jet-list")?.textContent).not.toContain("No note is in both");
	});

	it("⌘K changes the join afterwards", () => {
		const { m, asked } = setup();
		addScope(m, "Health");
		addScope(m, "Half Marathon");
		press(m, "k", ["Mod"]);
		const action = [...document.querySelectorAll(".jet-actr")].find((r) =>
			r.textContent?.includes("Notes in all scopes"),
		) as HTMLElement | undefined;
		expect(action).toBeDefined();
		action?.click();
		expect(row()).toEqual(["Health", "and", "Half Marathon"]);
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual({ all: ["health", "hm"] });
		press(m, "k", ["Mod"]);
		expect(document.querySelector(".jet-act")?.textContent).toContain("Notes in any scope");
	});

	it("a recent search keeps the join", () => {
		const { host, data } = setup();
		const view = (id: string, name: string) => ({ id, name, kind: "", members: MEMBERS[id]?.length ?? 0 });
		host.closed("pace", true, view("health", "Health"), [], [view("hm", "Half Marathon")], "and");
		expect(data.searches[0]).toBe('in:Health and in:"Half Marathon" pace');
		host.closed("pace", true, view("health", "Health"), [], [view("hm", "Half Marathon")]);
		expect(data.searches[0]).toBe('in:Health in:"Half Marathon" pace');
		document.body.replaceChildren();
		const again = new JetModal(new App() as never, host, 'in:Health and in:"Half Marathon" pace');
		again.open();
		expect(row()).toEqual(["Health", "and", "Half Marathon"]);
		expect(again.inputEl.value).toBe("pace");
	});

	it("the chip's card says the join", () => {
		const { m } = setup();
		addScope(m, "Home");
		addScope(m, "Cooking");
		$(".jet-chip:not(.is-kept) .jet-chl")?.click();
		expect($(".jet-card")?.textContent).toContain("This search: notes in Home or Cooking");
	});
});

describe("two scope names joined by or, chosen with ⇥", () => {
	afterEach(() => document.body.replaceChildren());
	const hint = (): string => ($(".jet-ihint")?.hasClass("is-hidden") ? "" : ($(".jet-ihint")?.textContent ?? ""));

	it("typed key by key, both names become scope chips joined by or, and the list keeps notes in either", () => {
		const { m, asked } = setup("all");
		typeKeys(m, "Health or Half");
		expect(hint()).toBe("⇥Either Health or Half");
		typeKeys(m, " Marathon");
		// The scopes offer both names; no either-or offer is left, so the one tint is the scopes' joining word.
		expect(banner()).toBe("Notes in Health or Half Marathon");
		expect(hint()).toBe("");
		expect(document.querySelectorAll(".jet-tint:not(.is-hidden)").length).toBe(1);
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
		expect(m.inputEl.value).toBe("");
		// Nothing typed: the notes in either scope, with the setting on all of them.
		expect(header()).toContain("in Health or Half Marathon");
		expect([...document.querySelectorAll(".jet-list .jet-rt")].map((r) => r.textContent)).toEqual([
			"a",
			"b",
			"c",
			"d",
			"e",
		]);
		typeKeys(m, "pace");
		expect(asked.at(-1)).toEqual({ text: "pace", scope: ["health", "hm"] });
	});

	it("pasted, the same chips and the same list", () => {
		const { m, asked } = setup();
		type(m, "Health or Half Marathon");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
		expect(m.inputEl.value).toBe("");
		type(m, "pace");
		expect(asked.at(-1)).toEqual({ text: "pace", scope: ["health", "hm"] });
	});

	it("the same as making the two chips one at a time", () => {
		const one = setup();
		addScope(one.m, "Health");
		type(one.m, "or Half Marathon");
		press(one.m, "Tab");
		type(one.m, "pace");
		const before = { row: row(), asked: one.asked.at(-1) };
		document.body.replaceChildren();
		const both = setup();
		type(both.m, "Health or Half Marathon");
		press(both.m, "Tab");
		type(both.m, "pace");
		expect({ row: row(), asked: both.asked.at(-1) }).toEqual(before);
	});

	it.each([
		["Half Marathon or Health", ["Half Marathon", "or", "Health"], ["hm", "health"]],
		["Home or Cooking", ["Home", "or", "Cooking"], ["home", "cook"]],
		["Half Term or Half Marathon", ["Half Term", "or", "Half Marathon"], ["term", "hm"]],
		["Health or Home Office", ["Health", "or", "Home Office"], ["health", "office"]],
		["Home Office or Home", ["Home Office", "or", "Home"], ["office", "home"]],
		["health OR half marathon", ["Health", "or", "Half Marathon"], ["health", "hm"]],
		["HOME oR half term", ["Home", "or", "Half Term"], ["home", "term"]],
	])("%s: one word or several, in any case, in either place", (text, chips, ids) => {
		for (const enter of [typeKeys, type]) {
			const { m, asked } = setup();
			enter(m, text);
			press(m, "Tab");
			expect(row()).toEqual(chips);
			expect(m.inputEl.value).toBe("");
			type(m, "pace");
			expect(asked.at(-1)).toEqual({ text: "pace", scope: ids });
			document.body.replaceChildren();
		}
	});

	it.each([
		["pace Health or Half Marathon", "pace"],
		["Health or Half Marathon pace", "pace "],
		["easy pace Health or Half Marathon long run", "easy pace long run "],
	])("%s: the words before or after stay words", (text, rest) => {
		for (const enter of [typeKeys, type]) {
			const { m, asked } = setup();
			enter(m, text);
			press(m, "Tab");
			expect(row()).toEqual(["Health", "or", "Half Marathon"]);
			expect(m.inputEl.value.trim()).toBe(rest.trim());
			expect(asked.at(-1)).toEqual({ text: rest.trim(), scope: ["health", "hm"] });
			document.body.replaceChildren();
		}
	});

	it("after a filter that became a chip, the same chips", () => {
		for (const enter of [typeKeys, type]) {
			const { m, asked } = setup();
			enter(m, "#run Health or Half Marathon");
			press(m, "Tab");
			expect(row()).toEqual(["Health", "or", "Half Marathon"]);
			expect(m.inputEl.value).toBe("");
			type(m, "pace");
			expect(asked.at(-1)).toEqual({ text: "pace", scope: ["health", "hm"] });
			expect($(".jet-fchip")?.textContent).toContain("run");
			document.body.replaceChildren();
		}
	});

	it("with both scopes on Auto, the same chips", () => {
		for (const enter of [typeKeys, type]) {
			const { m, asked } = setup("any", ["health", "hm"]);
			enter(m, "Health or Half Marathon");
			press(m, "Tab");
			expect(row()).toEqual(["Health", "or", "Half Marathon"]);
			type(m, "pace");
			expect(asked.at(-1)).toEqual({ text: "pace", scope: ["health", "hm"] });
			document.body.replaceChildren();
		}
	});

	it("reads the box's scopes once a key, as it does without an or", () => {
		const { m, host } = setup();
		const read = vi.spyOn(host as unknown as { typed: (...a: unknown[]) => unknown }, "typed");
		type(m, "Health or Half Marathon");
		expect(read).toHaveBeenCalledTimes(1);
		read.mockClear();
		type(m, "Health Half Marathon");
		expect(read).toHaveBeenCalledTimes(1);
	});

	it("recalled from Recent searches, the same chips and the same list", () => {
		const { m, host, data, asked } = setup();
		type(m, "Health or Half Marathon");
		press(m, "Tab");
		type(m, "pace");
		const typed = { row: row(), asked: asked.at(-1) };
		const view = (id: string, name: string) => ({ id, name, kind: "", members: MEMBERS[id]?.length ?? 0 });
		host.closed("pace", true, view("health", "Health"), [], [view("hm", "Half Marathon")], "or");
		expect(data.searches[0]).toBe('in:Health or in:"Half Marathon" pace');
		document.body.replaceChildren();
		const again = new JetModal(new App() as never, host, data.searches[0]);
		again.open();
		expect({ row: row(), asked: asked.at(-1) }).toEqual(typed);
		expect(again.inputEl.value).toBe("pace");
	});
});

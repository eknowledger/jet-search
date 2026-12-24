import { afterEach, describe, expect, it, vi } from "vitest";
import { App, type Scope as KeyScope, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import { type Entry, JetModal } from "../src/modal/jet-modal";
import type { Scope } from "../src/scopes/model";
import type { Where } from "../src/scopes/where";
import type { Search } from "../src/search";
import { edit } from "./box";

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
	scope("rd", "Research and Development"),
	scope("research", "Research"),
];
const MEMBERS: Record<string, string[]> = {
	health: ["a.md", "b.md", "c.md", "d.md"],
	hm: ["c.md", "d.md", "e.md"],
	home: ["h.md"],
	cook: ["k.md"],
	fin: ["f.md"],
	term: ["t.md", "c.md"],
	office: ["o.md"],
	rd: ["r.md"],
	research: ["s.md"],
	htag: ["g.md"],
};

/** The real host over scopes held in memory; the search records what it is asked. */
const setup = (
	join: "any" | "all" = "any",
	auto: string[] = [],
	another: "add" | "switch" = "add",
	extra: Scope[] = [],
) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	for (const p of Object.values(MEMBERS).flat()) files.set(p, new TFile(p));
	const data = normalizeData(null);
	data.scopes = [...SCOPES, ...extra].map((x) => (auto.includes(x.id) ? { ...x, mode: "auto" as const } : x));
	data.settings.scopeJoin = join;
	data.settings.scopeAnother = another;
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
	edit(m, text);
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
	for (const key of text) type(m, m.box.text + key);
};
const header = (): string => $(".jet-list .jet-hn")?.textContent ?? $(".jet-list")?.textContent ?? "";
/** Where the search runs: no note in all the scopes lists nothing, so the search is not asked. */
const where = (m: JetModal): Where | undefined => (m as unknown as { whereArg(): Where | undefined }).whereArg();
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
		expect(m.box.placeholder).toBe("Search in Home or Cooking…");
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
		expect(m.box.text).toBe("");
		expect(m.box.placeholder).toBe("Search in Health and Half Marathon…");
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
		expect(m.box.placeholder).toBe("Search in Health and Half Marathon…");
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
		expect(asked.at(-1)).toEqual({ text: "Half Marathon", scope: undefined });
	});

	it("⌫ removes the last scope and the word before it", () => {
		const { m } = setup();
		addScope(m, "Health");
		type(m, "and Half Marathon");
		press(m, "Tab");
		m.box.select(0);
		press(m, "Backspace");
		press(m, "Backspace");
		expect(row()).toEqual(["Health"]);
		expect(m.box.text).toBe("Half Marathon ");
	});

	it("no note in both: says so, and ⌫ makes it notes in either", () => {
		const { m } = setup();
		addScope(m, "Home");
		type(m, "and Cooking");
		press(m, "Tab");
		expect($(".jet-list")?.textContent).toContain("No note is in both Home and Cooking");
		expect($(".jet-list")?.textContent).toContain("Notes in either");
		m.box.select(0);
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
		expect(again.box.text).toBe("pace");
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
		// Between plain words, or is dotted: searched as a word until ⇥ joins with it.
		expect(m.box.view.contentDOM.querySelector(".jet-q-offer")?.textContent).toBe("or");
		typeKeys(m, " Marathon");
		// The scopes offer both names; no either-or offer is left, so the one tint is the scopes' joining word.
		expect(banner()).toBe("Notes in Health or Half Marathon");
		expect(hint()).toBe("");
		expect(document.querySelectorAll(".jet-tint:not(.is-hidden)").length).toBe(1);
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
		expect(m.box.text).toBe("");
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
		expect(m.box.text).toBe("");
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
			expect(m.box.text).toBe("");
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
			expect(m.box.text.trim()).toBe(rest.trim());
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
			// The filter stays where it was typed, a chip in the text.
			expect(m.box.text).toBe("#run ");
			type(m, "#run pace");
			expect(asked.at(-1)).toEqual({ text: "pace", scope: ["health", "hm"] });
			expect($(".jet-q .jet-ichip")?.getAttribute("aria-label")).toBe("tagged #run");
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
		expect(again.box.text).toBe("pace");
	});
});

describe("two scope names joined by a word, chosen with ⇥ while a scope is on", () => {
	afterEach(() => document.body.replaceChildren());
	const hint = (): string => ($(".jet-ihint")?.hasClass("is-hidden") ? "" : ($(".jet-ihint")?.textContent ?? ""));
	/** Each way of putting text in the box: key by key, and pasted whole. */
	const ENTER = [typeKeys, type];

	it("or: both are added, every scope joined by or, and the list keeps the notes in any", () => {
		for (const enter of ENTER) {
			const { m, asked } = setup("all");
			addScope(m, "Home");
			enter(m, "Health or Half Marathon");
			expect(banner()).toBe("Notes in any of Home, Health or Half Marathon");
			expect(hint()).toBe("");
			expect(document.querySelectorAll(".jet-tint:not(.is-hidden)").length).toBe(1);
			press(m, "Tab");
			expect(row()).toEqual(["Home", "or", "Health", "or", "Half Marathon"]);
			expect(m.box.text).toBe("");
			expect(header()).toContain("in Home, Health or Half Marathon");
			type(m, "pace");
			expect(asked.at(-1)).toEqual({ text: "pace", scope: ["home", "health", "hm"] });
			document.body.replaceChildren();
		}
	});

	it("and: both are added, every scope joined by and, with how many notes are in all of them", () => {
		for (const enter of ENTER) {
			const { m, asked } = setup();
			addScope(m, "Half Term");
			enter(m, "Health and Half Marathon");
			expect(banner()).toBe("Notes in all of Half Term, Health and Half Marathon · 1 note");
			press(m, "Tab");
			expect(row()).toEqual(["Half Term", "and", "Health", "and", "Half Marathon"]);
			expect(m.box.text).toBe("");
			type(m, "pace");
			expect(asked.at(-1)).toEqual({ text: "pace", scope: { all: ["term", "health", "hm"] } });
			document.body.replaceChildren();
		}
	});

	it.each([
		["Half Marathon or Health", ["Cooking", "or", "Half Marathon", "or", "Health"], ["cook", "hm", "health"]],
		["health OR half marathon", ["Cooking", "or", "Health", "or", "Half Marathon"], ["cook", "health", "hm"]],
		["HOME aNd half term", ["Cooking", "and", "Home", "and", "Half Term"], { all: ["cook", "home", "term"] }],
		["Home or Home Office", ["Cooking", "or", "Home", "or", "Home Office"], ["cook", "home", "office"]],
		["Home Office and Home", ["Cooking", "and", "Home Office", "and", "Home"], { all: ["cook", "office", "home"] }],
		[
			"Health and Research and Development",
			["Cooking", "and", "Health", "and", "Research and Development"],
			{ all: ["cook", "health", "rd"] },
		],
		[
			"Research and Development or Home",
			["Cooking", "or", "Research and Development", "or", "Home"],
			["cook", "rd", "home"],
		],
	])("%s: one word or several, any case, either order, names sharing words", (text, chips, scope) => {
		for (const enter of ENTER) {
			const { m } = setup();
			addScope(m, "Cooking");
			enter(m, text);
			press(m, "Tab");
			expect(row()).toEqual(chips);
			expect(m.box.text).toBe("");
			expect(where(m)).toEqual(scope);
			document.body.replaceChildren();
		}
	});

	it("a name that holds the word stays whole: one scope added", () => {
		for (const enter of ENTER) {
			const { m, asked } = setup();
			addScope(m, "Cooking");
			enter(m, "Research and Development");
			expect(document.querySelectorAll(".jet-tint:not(.is-hidden)").length).toBe(0);
			press(m, "Tab");
			expect(row()).toEqual(["Cooking", "Research and Development"]);
			type(m, "pace");
			expect(asked.at(-1)).toEqual({ text: "pace", scope: ["cook", "rd"] });
			document.body.replaceChildren();
		}
	});

	it.each([
		["pace Health or Half Marathon", "pace"],
		["Health or Half Marathon pace", "pace"],
		["easy pace Health and Half Marathon long run", "easy pace long run"],
	])("%s: the words before or after stay words", (text, rest) => {
		for (const enter of ENTER) {
			const { m, asked } = setup();
			addScope(m, "Home");
			enter(m, text);
			press(m, "Tab");
			expect(row()).toEqual(
				["Home", text.includes(" and ") ? "and" : "or", "Health"].concat(
					text.includes(" and ") ? ["and", "Half Marathon"] : ["or", "Half Marathon"],
				),
			);
			expect(m.box.text.trim()).toBe(rest);
			if (!text.includes(" and ")) expect(asked.at(-1)?.text).toBe(rest);
			document.body.replaceChildren();
		}
	});

	it("the same word as the join on: every scope keeps it", () => {
		const { m } = setup();
		addScope(m, "Health");
		type(m, "and Half Marathon");
		press(m, "Tab");
		type(m, "Home and Cooking");
		expect(banner()).toBe("Notes in all of Health, Half Marathon, Home and Cooking · 0 notes");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "and", "Half Marathon", "and", "Home", "and", "Cooking"]);
		expect(where(m)).toEqual({ all: ["health", "hm", "home", "cook"] });
		expect($(".jet-list")?.textContent).toContain("No note is in all of");
	});

	it("the other word: the last word typed moves every scope to it", () => {
		const { m, asked } = setup();
		addScope(m, "Health");
		type(m, "and Half Marathon");
		press(m, "Tab");
		type(m, "Home or Cooking");
		expect(banner()).toBe("Notes in any of Health, Half Marathon, Home or Cooking");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon", "or", "Home", "or", "Cooking"]);
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual(["health", "hm", "home", "cook"]);
	});

	it("scopes added with no word, on your setting: the word typed now joins them all", () => {
		const { m, asked } = setup("all");
		addScope(m, "Health");
		addScope(m, "Half Marathon");
		type(m, "Home or Cooking");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon", "or", "Home", "or", "Cooking"]);
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual(["health", "hm", "home", "cook"]);
	});

	it("a name already on stays where it is; only the other is added", () => {
		for (const [on, text, chips, scope] of [
			["Health", "Health or Half Marathon", ["Health", "or", "Half Marathon"], ["health", "hm"]],
			[
				"Half Marathon",
				"Health and Half Marathon",
				["Half Marathon", "and", "Health"],
				{ all: ["hm", "health"] },
			],
		] as const) {
			const { m, asked } = setup();
			addScope(m, on);
			type(m, text);
			press(m, "Tab");
			expect(row()).toEqual(chips);
			type(m, "pace");
			expect(asked.at(-1)?.scope).toEqual(scope);
			document.body.replaceChildren();
		}
	});

	it("added, not switched to, when your setting switches to another scope", () => {
		const { m, asked } = setup("any", [], "switch");
		addScope(m, "Home");
		type(m, "Health or Half Marathon");
		press(m, "Tab");
		expect(row()).toEqual(["Home", "or", "Health", "or", "Half Marathon"]);
		type(m, "pace");
		expect(asked.at(-1)?.scope).toEqual(["home", "health", "hm"]);
	});

	it("a name on Auto waits for ⇥, as it does with no scope on", () => {
		const { m } = setup("any", ["hm"]);
		addScope(m, "Home");
		type(m, "Health and Half Marathon ");
		expect(row()).toEqual(["Home"]);
		press(m, "Tab");
		expect(row()).toEqual(["Home", "and", "Health", "and", "Half Marathon"]);
	});

	it("a joining word before the two names, with a scope on, is used up: the word between them decides", () => {
		for (const enter of ENTER) {
			const { m, host } = setup();
			addScope(m, "Home");
			// The word between the names is the one tinted, whichever name is the longer.
			expect(host.scopes?.typed("or Health and Half Marathon").op).toEqual([10, 13]);
			expect(host.scopes?.typed("or Half Marathon and Health").op).toEqual([17, 20]);
			enter(m, "or Health and Half Marathon");
			expect(banner()).toBe("Notes in all of Home, Health and Half Marathon · 0 notes");
			press(m, "Tab");
			expect(row()).toEqual(["Home", "and", "Health", "and", "Half Marathon"]);
			expect(m.box.text).toBe("");
			document.body.replaceChildren();
		}
	});

	it("⇧⇥ leaves the two names as they are: ⇥ is their one choice", () => {
		const { m } = setup();
		addScope(m, "Home");
		type(m, "Health or Half Marathon");
		expect($(".jet-ban .jet-bk")?.textContent).toBe("⇥Add both");
		press(m, "Tab", ["Shift"]);
		expect(row()).toEqual(["Home"]);
		expect(m.box.text).toBe("Health or Half Marathon");
	});

	it("a name on through one of two scopes that share it counts as on: no second chip of that name", () => {
		const tag: Scope = { ...scope("htag", "Health"), rules: [{ kind: "tag", tag: "#health" }] };
		const { m } = setup("any", [], "add", [tag]);
		type(m, "Health");
		press(m, "Tab");
		// The other Health: the one with the tag.
		press(m, "Tab");
		expect((m as unknown as { chip: { id: string } }).chip.id).toBe("htag");
		type(m, "Health or Half Marathon");
		expect(banner()).toBe("Notes in Health or Half Marathon");
		expect($(".jet-ban .jet-bk")?.textContent).toBe("⇥Add");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
		expect(where(m)).toEqual(["htag", "hm"]);
	});

	it("both names already on: ⇥ only joins them by the word", () => {
		const { m } = setup();
		addScope(m, "Health");
		addScope(m, "Half Marathon");
		type(m, "Health and Half Marathon");
		expect($(".jet-ban .jet-bk")?.textContent).toBe("⇥Join");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "and", "Half Marathon"]);
		expect(m.box.text).toBe("");
	});

	it("reads the box's scopes once a key", () => {
		const { m, host } = setup();
		addScope(m, "Home");
		const read = vi.spyOn(host as unknown as { typed: (...a: unknown[]) => unknown }, "typed");
		type(m, "Health or Half Marathon");
		expect(read).toHaveBeenCalledTimes(1);
	});

	it.each([
		["Health or Half Marathon", ["Home", "or", "Health", "or", "Half Marathon"]],
		["Health and Half Marathon", ["Home", "and", "Health", "and", "Half Marathon"]],
		["or Health and Half Marathon", ["Home", "and", "Health", "and", "Half Marathon"]],
	])("%s, recalled from Recent searches: the same chips and the same list", (text, chips) => {
		{
			const { m, host, data, asked } = setup();
			addScope(m, "Home");
			type(m, text);
			press(m, "Tab");
			type(m, "pace");
			const typed = { row: row(), asked: asked.at(-1) };
			expect(typed.row).toEqual(chips);
			(m as unknown as { opened: boolean }).opened = true;
			m.close();
			document.body.replaceChildren();
			const again = new JetModal(new App() as never, host, data.searches[0]);
			again.open();
			expect({ row: row(), asked: asked.at(-1) }).toEqual(typed);
			expect(again.box.text).toBe("pace");
			document.body.replaceChildren();
		}
	});
});

describe("⇥ never takes words out of brackets, and takes them beside brackets", () => {
	afterEach(() => document.body.replaceChildren());

	it("(health or half marathon, unclosed, then ⇥: no scope chips, the text as typed", () => {
		const { m } = setup();
		typeKeys(m, "(health or half marathon");
		press(m, "Tab");
		expect(row()).toEqual([]);
		expect(m.box.text).toBe("(health or half marathon");
	});

	it("(health or half marathon) then ⇥: no scope chips, the text as typed", () => {
		const { m } = setup();
		typeKeys(m, "(health or half marathon)");
		press(m, "Tab");
		expect(row()).toEqual([]);
		expect(m.box.text).toBe("(health or half marathon)");
	});

	it(") health or half marathon ) then ⇥: the brackets close nothing and are left out, so the pair is offered", () => {
		const { m, asked } = setup();
		typeKeys(m, ") health or half marathon )");
		// Said on the line, and the words searched meanwhile.
		expect($(".jet-rl-miss")?.textContent).toContain("closes no “(”");
		expect(asked.at(-1)).toEqual({ text: "health or half marathon ", scope: undefined });
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
		expect(m.box.text).toBe(") )");
		expect($(".jet-rl-miss")?.textContent).toContain("closes no “(”");
	});

	it("() health then ⇥: the name beside the brackets is a scope, the brackets stay", () => {
		const { m } = setup();
		typeKeys(m, "() health");
		press(m, "Tab");
		expect(row()).toEqual(["Health"]);
		expect(m.box.text).toBe("()");
	});

	it("health (kitchen or tiles) then ⇥: the name before the brackets is a scope, their words stay", () => {
		const { m } = setup();
		typeKeys(m, "health (kitchen or tiles)");
		press(m, "Tab");
		expect(row()).toEqual(["Health"]);
		expect(m.box.text).toBe("(kitchen or tiles)");
	});

	it("(kitchen) health or half marathon then ⇥: the pair beside the brackets is offered", () => {
		const { m } = setup();
		typeKeys(m, "(kitchen) health or half marathon");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
		expect(m.box.text).toBe("(kitchen)");
	});

	it("a name on one side of an or that joins stays a word: ⇥ and Auto leave the or whole", () => {
		const { m } = setup("any", ["health"]);
		typeKeys(m, "(kitchen or tiles) or health ");
		expect(row()).toEqual([]);
		expect(m.box.text).toBe("(kitchen or tiles) or health ");
		m.close();
		document.body.replaceChildren();
		const b = setup();
		typeKeys(b.m, "#home or health");
		press(b.m, "Tab");
		expect(row()).toEqual([]);
		expect(b.m.box.text).toBe("#home or health");
	});

	it("an Auto name beside brackets applies once a space follows it; inside them it stays a word", () => {
		const { m } = setup("any", ["health"]);
		typeKeys(m, "() health ");
		expect(row()).toEqual(["Health"]);
		m.close();
		document.body.replaceChildren();
		const again = setup("any", ["health"]).m;
		typeKeys(again, "(health ");
		expect(row()).toEqual([]);
		expect(again.box.text).toBe("(health ");
	});

	it("health or half marathon without brackets still offers the pair on ⇥", () => {
		const { m } = setup();
		typeKeys(m, "health or half marathon");
		press(m, "Tab");
		expect(row()).toEqual(["Health", "or", "Half Marathon"]);
	});
});

/**
 * QA (scopes and typing them in the box): each test reproduces one bug found by reading the code and
 * trying user sequences. They fail until the bug is fixed. The real host and parser are used where the
 * bug is in how they meet the modal; a stand-in host only where a piece of the real one is not needed.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, type Scope as KeyScope } from "obsidian";
import { normalizeData } from "../src/data";
import { findFix } from "../src/filters/complete";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import { JetModal, type ModalHost, type ScopeView } from "../src/modal/jet-modal";
import { type Scope, withModes } from "../src/scopes/model";
import { stripName } from "../src/scopes/names";
import { scopeText } from "../src/query/edit";
import { readerContext, readSearch } from "../src/query/read";
import type { Search } from "../src/search";
import { addScope, type ScopesHost } from "../src/settings/scopes-page";
import { edit } from "./box";
import { notesSearched } from "./searched-notes";

const sc = (id: string, name: string, extra: Partial<Scope> = {}): Scope => ({
	id,
	name,
	aliases: [],
	kind: "Projects",
	rules: [{ kind: "folder", path: id }],
	combine: "any",
	mode: "suggest",
	source: "manual",
	...extra,
});

/** The real host and parser over these scopes (members per id from `counts`), with the modal open. */
const real = (scopes: Scope[], counts: Record<string, number> = {}) => {
	const app = new App();
	const data = normalizeData(null);
	const searched: Array<[string, string | undefined]> = [];
	const access: HostScopes = {
		all: () => scopes,
		ensure: () => {},
		count: (id) => counts[id] ?? 1,
		membersOf: () => new Set(),
		ruleCount: () => 0,
		edit: () => {},
		ambiguity: () => null,
		measure: () => {},
	};
	const search = {
		list: (t: string, _p: unknown, s?: string) => searched.push([t, s]),
		warm: () => {},
		idle: () => {},
		refresh: () => {},
	} as unknown as Search;
	const host = new JetHost(
		app as never,
		notesSearched(app as never),
		() => data,
		() => {},
		() => false,
		() => search,
		undefined,
		access,
		new FilterSets(app as never, notesSearched(app as never)),
	);
	const open = () => {
		const m = new JetModal(app as never, host);
		m.open();
		return m;
	};
	return { m: open(), open, host, data, searched };
};

const press = (m: JetModal, key: string, mods: Parameters<KeyScope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const type = (m: JetModal, text: string) => {
	edit(m, text);
};
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
/** The scope chips in the box, as a screen reader hears them. */
const chips = () =>
	[...document.querySelectorAll('.jet-q .jet-ichip[data-kind="scope"]')].map((c) => c.getAttribute("aria-label"));
/** The scope pieces the host's reader finds in a text: each one's scope ids, and the words left. */
const readWith = (host: JetHost, text: string) => {
	const ctx = host.filters?.reader?.();
	if (!ctx) throw new Error("no reader");
	const r = readSearch(text, ctx);
	return {
		scopes: r.tokens.flatMap((t) =>
			t.t === "piece" && t.read.t === "scope" ? [t.read.scopes.map((x) => x.id).join("|")] : [],
		),
		words: r.tokens.flatMap((t) => (t.t === "word" ? [t.text] : [])).join(" "),
		offered: r.suggest.map((x) => x.scopes.map((y) => y.id).join("|")),
	};
};

describe("QA: scopes typed in the search box", () => {
	afterEach(() => document.body.replaceChildren());

	it("a scope renamed on its settings page (edited in place) is read by its new name", () => {
		const scopes = [sc("c", "Cobalt", { mode: "default" })];
		const { host, data } = real(scopes);
		data.settings.scopeMode = "suggest";
		expect(readWith(host, "cobalt").offered).toEqual(["c"]);
		// What the Name and Aliases fields do (scopes-page.ts: `s.name = name`, `s.aliases = aliases`).
		const s = scopes[0] as Scope;
		s.name = "Roe";
		s.aliases = ["sturgeon"];
		expect(withModes(scopes, "suggest")[0]?.name).toBe("Roe");
		expect(readWith(host, "roe").offered).toEqual(["c"]);
		expect(readWith(host, "cobalt").offered).toEqual([]);
	});

	it("`meeting @cobalt ` then `notes`: the words stay apart", () => {
		const { m, searched } = real([sc("cobalt", "Cobalt")]);
		type(m, "meeting @cobalt ");
		expect(chips()).toEqual(["in Cobalt"]);
		type(m, `${m.box.text}notes`);
		expect(searched.at(-1)).toEqual(["meeting notes", "cobalt"]);
	});

	it("Auto, `roe cobalt ` then `prices`: the words stay apart", () => {
		const { m, searched } = real([sc("cobalt", "Cobalt", { mode: "auto" })]);
		type(m, "roe cobalt ");
		expect(chips()).toEqual(["in Cobalt"]);
		type(m, `${m.box.text}prices`);
		expect(searched.at(-1)).toEqual(["roe prices", "cobalt"]);
	});

	it("a name two scopes share, typed alone and a space (Auto): the chip searches both, never the biggest", () => {
		const { m, searched } = real(
			[sc("g1", "Garden", { mode: "auto" }), sc("g2", "Garden", { kind: "Areas", mode: "auto" })],
			{ g1: 2, g2: 9 },
		);
		type(m, "garden roses");
		expect(chips()).toEqual(["in Garden"]);
		expect(searched.at(-1)).toEqual(["roses", ["g1", "g2"]]);
	});

	it("a name two scopes share, typed then ⇥: in:Garden, both; ⇥ again picks each in turn", () => {
		const { m, searched } = real([sc("g1", "Garden"), sc("g2", "Garden", { kind: "Areas" })], { g1: 2, g2: 9 });
		type(m, "garden roses ");
		expect(press(m, "Tab")).toBe(true);
		expect(m.box.text).toBe("in:Garden roses ");
		expect(searched.at(-1)).toEqual(["roses ", ["g1", "g2"]]);
		press(m, "Tab");
		expect(m.box.text).toBe('in:"Garden Projects" roses ');
		expect(searched.at(-1)).toEqual(["roses ", "g1"]);
	});

	it("the @ list's first row (Garden · Areas, the biggest) applies that scope, not the other Garden", () => {
		const { m, searched } = real([sc("g1", "Garden"), sc("g2", "Garden", { kind: "Areas" })], { g1: 2, g2: 9 });
		type(m, "@gar");
		const rows = [...document.querySelectorAll(".jet-ac .jet-acr")].map((r) => r.textContent ?? "");
		expect(rows[0]).toContain("Areas");
		expect(press(m, "Tab")).toBe(true);
		type(m, `${m.box.text}roses`);
		expect(searched.at(-1)).toEqual(["roses", "g2"]);
	});

	it("a recent search made in the second “Garden” searches that one again", () => {
		const { m, open, host, searched } = real([sc("g1", "Garden"), sc("g2", "Garden", { kind: "Areas" })]);
		m.close();
		host.closed('in:"Garden Areas" roses', true);
		const again = open();
		// Nothing typed: the first selectable row is the recent search.
		expect(press(again, "Enter")).toBe(true);
		expect(searched.at(-1)).toEqual(["roses", "g2"]);
	});

	it("with a scope chip on, ⇥ applies the fix the line offers", () => {
		const COB: ScopeView = { id: "cobalt", name: "Cobalt", kind: "Projects", members: 3 };
		const known = (k: string) => k.toLowerCase() === "status";
		const reader = readerContext({
			known,
			scopes: [{ id: "cobalt", name: "Cobalt", aliases: [], kind: "Projects", mode: "suggest" }],
			scopeJoin: "any",
		});
		const host: ModalHost = {
			placeholder: "Search notes…",
			list: (_t, paint) => paint([]),
			open: () => {},
			hints: () => [["↵", "Open"]],
			closed: () => {},
			previewOn: () => false,
			setPreviewOn: () => {},
			copyLink: () => {},
			insertLink: () => {},
			create: () => {},
			restore: () => ({ filters: "in:Cobalt" }),
			scopes: {
				card: () => ({ name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] }),
				edit: () => {},
			},
			filters: {
				values: () => [],
				tags: () => [],
				keys: () => [["status", 9]],
				scopes: () => [COB],
				complete: () => null,
				fix: (t) => {
					const f = findFix(t, [["status", 9]], known);
					return f ? { ...f, notes: 9 } : null;
				},
				preview: () => [],
				reader: () => reader,
			},
		};
		const m = new JetModal(new App() as never, host);
		m.open();
		expect(chips()).toEqual(["in Cobalt"]);
		type(m, `${m.box.text}stauts:draft`);
		expect($(".jet-rl-keys")?.textContent).toContain("Fix to status:");
		expect(press(m, "Tab")).toBe(true);
		expect([...document.querySelectorAll(".jet-fchip")].map((c) => c.getAttribute("aria-label"))).toEqual([
			"in Cobalt",
			"status draft",
		]);
	});

	it("after ⇧⇧ widen, Esc clears to a new search, and ⇧⇧ does not bring the scope back", () => {
		const { m } = real([sc("cobalt", "Cobalt")]);
		type(m, "@cobalt world");
		expect(m.widen()).toBe(true);
		expect($(".jet-rl-keys")?.textContent).toContain("Back to Cobalt");
		press(m, "Escape");
		expect(m.box.text).toBe("");
		expect($(".jet-rl-keys")?.textContent ?? "").not.toContain("Back to Cobalt");
		expect(m.widen()).toBe(false);
		expect(chips()).toEqual([]);
	});

	it("`@Amber Studio plugin` is Amber Studio and the word “plugin”", () => {
		const { host } = real([sc("amb", "Amber Studio")]);
		expect(readWith(host, "@Amber Studio plugin")).toMatchObject({ scopes: ["amb"], words: "plugin" });
	});

	it("`@ann @cobalt notes`: an @word that names no scope does not hide the scope after it", () => {
		const { host } = real([sc("cobalt", "Cobalt")]);
		expect(readWith(host, "@ann @cobalt notes")).toMatchObject({ scopes: ["cobalt"], words: "notes" });
	});

	it("the alias “2” of “2.Projects” does not turn “week 2 review” into a scope's name", () => {
		const s = stripName("2.Projects", true);
		expect(s).toEqual({ name: "Projects", alias: "2" });
		const { host } = real([sc("p", s.name, { aliases: [s.alias as string] })]);
		expect(readWith(host, "week 2 review")).toEqual({ scopes: [], words: "week 2 review", offered: [] });
		expect(readWith(host, "@2 review").scopes).toEqual(["p"]);
	});

	it("every scope on Auto: typing “top 2 ideas” is not scoped to Projects", () => {
		const { m, searched } = real([sc("p", "Projects", { aliases: ["2"], mode: "auto" })]);
		type(m, "top 2 ideas");
		expect(chips()).toEqual([]);
		expect(searched.at(-1)).toEqual(["top 2 ideas", undefined]);
	});

	it("in Cobalt (Auto), “cobalt” typed again is the same scope, not a word", () => {
		const { m, searched } = real([sc("cobalt", "Cobalt", { mode: "auto" })]);
		type(m, "@cobalt cobalt grading");
		expect(chips()).toEqual(["in Cobalt", "in Cobalt"]);
		expect(searched.at(-1)).toEqual(["grading", "cobalt"]);
	});

	it("a chip of a shared name, and another scope's name typed: ⇥ adds it (the default), or switches to it", () => {
		const scopes = [sc("a1", "Amber Studio"), sc("a2", "Amber Studio", { kind: "Areas" }), sc("cobalt", "Cobalt")];
		const { m, searched } = real(scopes, { a1: 9, a2: 2 });
		type(m, 'in:"Amber Studio Projects" plugin cobalt');
		expect(m.modalEl.querySelector(".jet-rl-keys")?.textContent).toContain("in Amber Studio or Cobalt");
		press(m, "Tab");
		expect(m.box.text).toBe('in:"Amber Studio Projects" plugin in:Cobalt ');
		expect(searched.at(-1)).toEqual(["plugin ", ["a1", "cobalt"]]);
		m.close();
		const sw = real(scopes, { a1: 9, a2: 2 });
		sw.data.settings.scopeAnother = "switch";
		type(sw.m, 'in:"Amber Studio Projects" plugin cobalt');
		expect(sw.m.modalEl.querySelector(".jet-rl-keys")?.textContent).toContain("in Cobalt");
		press(sw.m, "Tab");
		expect(sw.m.box.text).toBe("plugin in:Cobalt ");
		expect(sw.searched.at(-1)).toEqual(["plugin ", "cobalt"]);
	});

	it("Cobalt on Auto, “Cobalt Research” on Suggest: “cobalt research notes” offers Cobalt Research", () => {
		const { m, host } = real([sc("c", "Cobalt", { mode: "auto" }), sc("cr", "Cobalt Research")]);
		type(m, "cobalt");
		type(m, "cobalt ");
		// No Cobalt chip while a longer name may follow.
		expect(chips()).toEqual([]);
		type(m, `${m.box.text}research notes`);
		expect(chips()).toEqual([]);
		expect(readWith(host, "cobalt research notes").offered).toEqual(["cr"]);
	});

	it("a scope named with a double quote reads back from the form Jet writes", () => {
		const { host } = real([sc("q", 'The "Big" Plan')]);
		expect(readWith(host, `${scopeText({ name: 'The "Big" Plan', kind: "" })} budget`)).toMatchObject({
			scopes: ["q"],
			words: "budget",
		});
	});

	it("`@amberst` lists Amber Studio, and reads as it", () => {
		const { m, host } = real([sc("amb", "Amber Studio"), sc("cobalt", "Cobalt")]);
		expect(readWith(host, "@amberst plugin").scopes).toEqual(["amb"]);
		type(m, "@amberst");
		const rows = [...document.querySelectorAll(".jet-ac .jet-acr")].map((r) => r.textContent ?? "");
		expect(rows.join(" | ")).toContain("Amber Studio");
	});
});

// the settings page's + Add scope reuses the id of a scope that was renamed from "New scope".
describe("QA: the Scopes settings page", () => {
	it("Add scope, rename it, Add scope again: two scopes with two ids", () => {
		const all: Scope[] = [];
		const h = { scopes: () => all, save: () => {}, changed: () => {} } as unknown as ScopesHost;
		addScope(h);
		// What the Name field does (scope-editor.ts: `s.name = name`).
		(all[0] as Scope).name = "Cobalt";
		addScope(h);
		expect(all.map((s) => s.name)).toEqual(["Cobalt", "New scope"]);
		expect(new Set(all.map((s) => s.id)).size).toBe(2);
	});
});

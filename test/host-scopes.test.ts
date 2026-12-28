import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { FilterSets } from "../src/filters/sets";
import { filterText } from "../src/filters/filter";
import { type HostScopes, JetHost } from "../src/host";
import type { Entry } from "../src/modal/jet-modal";
import type { Rule, Scope } from "../src/scopes/model";
import type { Search } from "../src/search";
import type { Explainer, ExplainRequest } from "../src/explain/explainer";
import { planOf } from "../src/query/plan";
import { type ReaderContext, readSearch } from "../src/query/read";
import { notesSearched } from "./searched-notes";

/** The tokens the box reads, short: a scope piece as `in Name`, a word as typed. */
const tokensOf = (text: string, ctx: ReaderContext): string[] =>
	readSearch(text, ctx).tokens.map((t) =>
		t.t === "piece" && t.read.t === "scope" ? `in ${t.read.scopes[0]?.name ?? ""}` : text.slice(t.from, t.to),
	);

const COBALT: Scope = {
	id: "cobalt",
	name: "Cobalt",
	aliases: ["cob"],
	kind: "Projects",
	rules: [
		{ kind: "folder", path: "2.Projects/Cobalt" },
		{ kind: "property", key: "project", target: "2.Projects/Cobalt/Cobalt.md" },
		{ kind: "tag", tag: "#cobalt" },
	],
	combine: "any",
	mode: "suggest",
	source: "generated",
};
const STUDIO: Scope = { ...COBALT, id: "amb", name: "Amber Studio", aliases: [], kind: "Areas" };

const setup = (scopes: Scope[] = [COBALT, STUDIO], explainer?: Explainer) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	const paths = ["2.Projects/Cobalt/Plan.md", "2.Projects/Cobalt/Notes.md", "2.Projects/Cobalt/Old.md"];
	paths.forEach((p, i) => {
		const f = new TFile(p);
		f.stat.mtime = 1000 * (i + 1);
		files.set(p, f);
	});
	const data = normalizeData(null);
	data.opened["2.Projects/Cobalt/Old.md"] = [1, 5000];
	const searched: Array<[string, unknown]> = [];
	const edited: string[] = [];
	const measured: string[] = [];
	const amb = new Map<string, number>();
	let ensured = 0;
	const access: HostScopes = {
		all: () => scopes,
		ensure: () => {
			ensured++;
		},
		count: (id) => (id === "cobalt" ? 3 : 0),
		membersOf: (id) => new Set(id === "cobalt" ? paths : []),
		ruleCount: (r: Rule) => (r.kind === "folder" ? 3 : r.kind === "tag" ? 2 : 1),
		edit: (id) => edited.push(id),
		ambiguity: (id) => amb.get(id) ?? null,
		measure: (id) => measured.push(id),
	};
	const search = {
		list: (t: string, _p: unknown, s?: unknown) => searched.push([t, s]),
		warm: () => {},
		idle: () => {},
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
		explainer,
	);
	return { host, app, data, searched, edited, measured, amb, ensured: () => ensured };
};

describe("the host's scopes", () => {
	it("no scopes, no scope typing", () => {
		expect(setup([]).host.scopes).toBeUndefined();
	});

	it("gives the box a reader with the scopes in their modes, kept while they and the join stay", () => {
		const { host, data, ensured } = setup();
		const ctx = host.filters?.reader?.();
		if (!ctx) throw new Error("no reader");
		const r = readSearch("  Cobalt world", ctx);
		expect(r.suggest.map((x) => [x.from, x.to, x.scopes.map((s) => s.id)])).toEqual([[2, 8, ["cobalt"]]]);
		expect(tokensOf("@cob world", ctx)).toEqual(["in Cobalt", "world"]);
		expect(tokensOf("garden", ctx)).toEqual(["garden"]);
		// Nothing is counted to read the text.
		expect(ensured()).toBe(0);
		// The same context at the next opening; another once the join setting or a scope changes.
		expect(host.filters?.reader?.()).toBe(ctx);
		data.settings.scopeJoin = "all";
		const all = host.filters?.reader?.();
		expect(all).not.toBe(ctx);
		expect(all?.scopeJoin).toBe("all");
	});

	it("where a search runs never depends on how many notes a scope holds", () => {
		const small: Scope = { ...COBALT, id: "c2", kind: "Areas" };
		const where = (counts: Record<string, number>): string => {
			const { host } = setup([small, COBALT, STUDIO]);
			const access = (host as unknown as { scopeAccess: HostScopes }).scopeAccess;
			access.count = (id) => counts[id] ?? 0;
			const ctx = host.filters?.reader?.();
			if (!ctx) throw new Error("no reader");
			const p = planOf(readSearch("in:Cobalt and in:amber tiles ", ctx), (f) => f);
			return JSON.stringify(p.t === "query" ? [p.where, p.filters] : p.t);
		};
		expect(where({ cobalt: 3, c2: 900, amb: 1 })).toBe(where({ cobalt: 900, c2: 3, amb: 50 }));
		expect(where({})).toContain("c2");
	});

	it("the card: each rule in words with its count, the total and the aliases", () => {
		const c = setup().host.scopes?.card("cobalt");
		expect(c).toEqual({
			name: "Cobalt",
			kind: "Projects",
			mode: "Suggest",
			all: false,
			rules: [
				{ icon: "folder", text: "2.Projects/Cobalt/ and below", count: 3 },
				{ icon: "link", text: "project → [[Cobalt]]", count: 1 },
				{ icon: "hash", text: "#cobalt and nested tags", count: 2 },
			],
			total: 3,
			aliases: ["cob"],
		});
	});

	it("searches inside the chip's scope; no text lists its notes, opened first, then by change", () => {
		const { host, searched } = setup();
		host.list("world", () => {}, "cobalt");
		expect(searched).toEqual([["world", "cobalt"]]);
		let shown: Entry[] = [];
		host.list("", (e) => (shown = e), "cobalt");
		expect(shown[0]).toMatchObject({ type: "header", label: "Recent" });
		expect(shown.filter((e) => e.type === "item").map((e) => (e as { path: string }).path)).toEqual([
			"2.Projects/Cobalt/Old.md",
			"2.Projects/Cobalt/Notes.md",
			"2.Projects/Cobalt/Plan.md",
		]);
	});

	it("hints follow the scope state", () => {
		const { host } = setup();
		expect(host.hints("Cobalt world", { suggest: "Cobalt" })[0]).toEqual(["⇥", "Search in Cobalt"]);
		// The chip is in the text: ⌫ after the words takes a letter, not the scope.
		expect(host.hints("world", { chip: "Cobalt" }).map((h) => h[0])).not.toContain("⌫");
		expect(host.hints("world", { chip: "Cobalt" })).toContainEqual(["⇧↵", "Create in Cobalt"]);
		expect(host.hints("", { chip: "Cobalt" })).toContainEqual(["Esc", "Clear"]);
		// What Esc does, as the window tells it: a result opened in the background makes it close.
		expect(host.hints("", { chip: "Cobalt", esc: "Close" })).toContainEqual(["Esc", "Close"]);
		expect(host.hints("", { esc: "Clear" })).toContainEqual(["Esc", "Clear"]);
		expect(host.hints("", { esc: "Close" })).toContainEqual(["Esc", "Close"]);
		expect(host.hints("world", { chip: "Cobalt", selected: true })[0]).toEqual([
			"⌫",
			"Remove Cobalt (it returns as text)",
		]);
		expect(host.hints("", { chip: "Cobalt", selected: true, auto: true })).toEqual([
			["⌫", "Keep as a word"],
			["↵", "Open"],
		]);
	});

	it("remembers a search as written in the box, its scopes where they were typed", () => {
		const { host, data } = setup();
		host.closed("garden plan in:Cobalt", true, "in:Cobalt", ["cobalt"]);
		host.closed('in:"Amber Studio" plugin', true, 'in:"Amber Studio"', ["amb"]);
		host.closed("cobalt ", true, "cobalt", ["cobalt"]);
		expect(data.searches).toEqual(["cobalt", 'in:"Amber Studio" plugin', "garden plan in:Cobalt"]);
		// Each scope it names counts once a note was opened from it.
		expect([data.scopeUses.cobalt, data.scopeUses.amb]).toEqual([2, 1]);
		host.closed("in:Cobalt in:Cobalt x", false, "in:Cobalt in:Cobalt", ["cobalt", "cobalt"]);
		expect(data.scopeUses.cobalt).toBe(2);
	});

	it("Edit scope opens the scope's settings", () => {
		const { host, edited } = setup();
		host.scopes?.edit("cobalt");
		expect(edited).toEqual(["cobalt"]);
	});

	it("Auto reads the name or an alias in any casing as the scope, measured or not, common or not", () => {
		const bridge: Scope = { ...COBALT, id: "bridge", name: "Moonbridge", aliases: ["mb"], mode: "auto" };
		const { host, amb } = setup([bridge, STUDIO]);
		const ctx = host.filters?.reader?.();
		if (!ctx) throw new Error("no reader");
		expect(tokensOf("moonbridge invoices", ctx)).toEqual(["in Moonbridge", "invoices"]);
		expect(tokensOf("Moonbridge invoices", ctx)).toEqual(["in Moonbridge", "invoices"]);
		expect(tokensOf("MB invoices", ctx)).toEqual(["in Moonbridge", "invoices"]);
		amb.set("bridge", 9);
		expect(tokensOf("mb invoices", ctx)).toEqual(["in Moonbridge", "invoices"]);
		expect(tokensOf("Amber Studio invoices", ctx)).toEqual(["Amber", "Studio", "invoices"]);
	});

	it("scopes of one name: the name is any of them, never the biggest", () => {
		const small: Scope = { ...COBALT, id: "c2", kind: "Areas", mode: "auto" };
		const { host } = setup([small, { ...COBALT, mode: "auto" }]);
		const ctx = host.filters?.reader?.();
		if (!ctx) throw new Error("no reader");
		const t = readSearch("Cobalt world", ctx).tokens[0];
		expect(t?.t === "piece" && t.read.t === "scope" ? t.read.scopes.map((s) => s.id) : null).toEqual([
			"c2",
			"cobalt",
		]);
	});

	it("creates a note in the chip's scope: its folder, its property filled in", async () => {
		const { host, app } = setup();
		(app.vault as unknown as { folders: Set<string> }).folders.add("2.Projects/Cobalt");
		host.create("New idea", "cobalt");
		await new Promise((r) => setTimeout(r, 0));
		await new Promise((r) => setTimeout(r, 0));
		const fm = (app as unknown as { frontmatter: Map<string, Record<string, unknown>> }).frontmatter;
		expect(fm.get("2.Projects/Cobalt/New idea.md")).toEqual({ project: "[[Cobalt]]" });
		host.create("Loose", undefined);
		await new Promise((r) => setTimeout(r, 0));
		expect(app.vault.getFileByPath("Inbox/Loose.md")).not.toBeNull();
	});
});

describe("the host's filters", () => {
	it("remembers a search as written in the box, with its scope, so it applies again", () => {
		const app = new App();
		const data = normalizeData(null);
		const search = { list: () => {}, warm: () => {}, idle: () => {} } as unknown as Search;
		const host = new JetHost(
			app as never,
			notesSearched(app as never),
			() => data,
			() => {},
			() => false,
			() => search,
		);
		host.closed(
			"in:Cobalt status:draft edited:7d title:only world",
			true,
			"in:Cobalt status:draft edited:7d title:only",
			["c"],
		);
		// Title only has a typed form too, so it comes back.
		expect(data.searches[0]).toBe("in:Cobalt status:draft edited:7d title:only world");
	});
});

describe("the empty state and persisted filters", () => {
	it("lists the open note's scope first, then the most used; remembers and restores scope and filters", () => {
		const { host, app, data } = setup();
		(app.workspace as unknown as { getActiveFile: () => TFile }).getActiveFile = () =>
			new TFile("2.Projects/Cobalt/Plan.md");
		data.scopeUses.amb = 5;
		data.searches = ["in:Cobalt edited:7d world"];
		const rec = host.recents();
		const row = rec[0];
		expect(row?.type).toBe("scopes");
		expect(row?.type === "scopes" && row.chips.map((c) => [c.scope.id, !!c.here])).toEqual([
			["cobalt", true],
			["amb", false],
		]);
		const search = rec.find((e) => e.type === "search");
		expect(search?.type === "search" && search.parts).toEqual([
			{ chip: ["", "Cobalt"] },
			{ chip: ["edited", "past 7 days"] },
			{ text: "world" },
		]);
		host.closed("in:Cobalt edited:7d x", true, "in:Cobalt edited:7d", ["cobalt"]);
		expect(data.scopeUses.cobalt).toBe(1);
		expect(host.restore()).toBeNull();
		data.settings.persistFilters = true;
		host.closed("in:Cobalt edited:7d x", false, "in:Cobalt edited:7d", ["cobalt"]);
		expect(host.restore()).toEqual({ filters: "in:Cobalt edited:7d" });
	});

	it("or between filters: remembered as written, drawn with its chips in place, kept between sessions", () => {
		const { host, data } = setup();
		const chip = {
			kind: "either" as const,
			choices: [{ text: "invoice" }, { filter: { kind: "tag" as const, tag: "#home" } }],
		};
		data.settings.persistFilters = true;
		host.closed("kitchen (invoice or #home)", true, "(invoice or #home)");
		expect(data.searches[0]).toBe("kitchen (invoice or #home)");
		const search = host.recents().find((e) => e.type === "search");
		expect(search?.type === "search" && search.parts).toEqual([
			{ text: "kitchen (invoice or" },
			{ chip: ["tag", "#home"] },
			{ text: ")" },
		]);
		expect(normalizeData(JSON.parse(JSON.stringify(data))).last?.filters).toBe(filterText(chip));
	});

	it("several scopes: remembered in order, shown as chips, restored, used counted, listed together", () => {
		const { host, data, searched } = setup();
		data.settings.persistFilters = true;
		host.closed('in:Cobalt in:"Amber Studio" world', true, 'in:Cobalt in:"Amber Studio"', ["cobalt", "amb"]);
		expect(data.searches[0]).toBe('in:Cobalt in:"Amber Studio" world');
		expect([data.scopeUses.cobalt, data.scopeUses.amb]).toEqual([1, 1]);
		expect(data.last).toEqual({ filters: 'in:Cobalt in:"Amber Studio"' });
		expect(host.restore()).toEqual({ filters: 'in:Cobalt in:"Amber Studio"' });
		const search = host.recents().find((e) => e.type === "search");
		expect(search?.type === "search" && search.parts).toEqual([
			{ chip: ["", "Cobalt"] },
			{ chip: ["", "Amber Studio"] },
			{ text: "world" },
		]);
		// Nothing typed: the notes of either scope; text: the search asked with both.
		const painted: Entry[][] = [];
		host.list("", (e) => painted.push(e), ["cobalt", "amb"]);
		expect(painted[0]?.filter((e) => e.type === "item").length).toBe(3);
		host.list("plan", () => {}, ["cobalt", "amb"]);
		expect(searched.at(-1)).toEqual(["plan", ["cobalt", "amb"]]);
		// The same recent with the scopes in another place: its chips in their places.
		data.searches = ['plan in:"Amber Studio" or #cobalt'];
		const other = host.recents().find((e) => e.type === "search");
		expect(other?.type === "search" && other.parts).toEqual([
			{ text: "plan" },
			{ chip: ["", "Amber Studio"] },
			{ text: "or" },
			{ chip: ["tag", "#cobalt"] },
		]);
	});
});

describe("a recent search with one scope of a shared name", () => {
	it("its row's chip says the scope's kind, as the box's does; both of them, or a name no other scope has, just the name", () => {
		const area = { ...STUDIO, id: "photo-area", name: "Photography", kind: "Areas" };
		const res = { ...STUDIO, id: "photo-res", name: "Photography", kind: "Resources" };
		const { host, data } = setup([COBALT, area, res]);
		data.searches = ['in:"Photography Resources" in:Cobalt prints', "in:Photography prints"];
		const rows = host.recents().flatMap((e) => (e.type === "search" && e.parts ? [e.parts] : []));
		expect(rows).toEqual([
			[{ chip: ["", "Photography", "Resources"] }, { chip: ["", "Cobalt"] }, { text: "prints" }],
			[{ chip: ["", "Photography"] }, { text: "prints" }],
		]);
	});
});

describe("explaining a scope's recent note", () => {
	const rig = () => {
		const asked: ExplainRequest[] = [];
		const explainer = {
			run: (r: ExplainRequest) => {
				asked.push(r);
				return Promise.resolve({ search: null, note: null, lines: () => [] });
			},
		} as unknown as Explainer;
		return { ...setup([COBALT, STUDIO], explainer), asked };
	};
	const ask = (host: JetHost, over: { text?: string; path: string; shown: string | null; filters?: [] | ["tag"] }) =>
		host.explain?.run({
			text: over.text ?? "",
			mode: "words",
			scope: "cobalt",
			filters: over.filters ? [{ kind: "tag", tag: "#cobalt" }] : [],
			sort: "title",
			path: over.path,
			name: "",
			shown: over.shown,
		});

	it("says it is listed as a recent note: one you opened, or one edited lately, as the list orders them", async () => {
		const { host, asked } = rig();
		await ask(host, { path: "2.Projects/Cobalt/Old.md", shown: "Recent" });
		expect(asked.at(-1)?.recent).toBe("opened");
		await ask(host, { path: "2.Projects/Cobalt/Plan.md", shown: "Recent" });
		expect(asked.at(-1)?.recent).toBe("edited");
		// An unfinished filter is left out of the text, so nothing is searched for: the recents, as listed.
		await ask(host, { text: "  ", path: "2.Projects/Cobalt/Old.md", shown: "Recent" });
		expect(asked.at(-1)?.recent).toBe("opened");
	});

	it("says of each row what the list did: the one you opened first, then the others by their last edit", async () => {
		const { host, asked } = rig();
		let rows: string[] = [];
		host.list("", (e) => (rows = e.flatMap((x) => (x.type === "item" ? [x.path] : []))), "cobalt");
		const said: Array<string | undefined> = [];
		for (const path of rows) {
			await ask(host, { path, shown: "Recent" });
			said.push(asked.at(-1)?.recent);
		}
		expect(rows[0]).toBe("2.Projects/Cobalt/Old.md");
		expect(said).toEqual(["opened", "edited", "edited"]);
	});

	it("is no recent note with a word or a filter, or when it is not listed", async () => {
		const { host, asked } = rig();
		await ask(host, { text: "plan", path: "2.Projects/Cobalt/Plan.md", shown: "Titles" });
		expect(asked.at(-1)?.recent).toBeUndefined();
		await ask(host, { path: "2.Projects/Cobalt/Plan.md", shown: "Results", filters: ["tag"] });
		expect(asked.at(-1)?.recent).toBeUndefined();
		await ask(host, { path: "2.Projects/Cobalt/Plan.md", shown: null });
		expect(asked.at(-1)?.recent).toBeUndefined();
	});
});

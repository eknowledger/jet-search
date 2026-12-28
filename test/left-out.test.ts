import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import JetSearchPlugin from "../src/main";
import type { Feeder } from "../src/index/feeder";
import { excluder, folderRule } from "../src/index/gather";
import { SearchedNotes } from "../src/index/searched";
import type { Entry } from "../src/modal/jet-modal";
import { ScopeKeeper } from "../src/scopes/keeper";
import type { Scope } from "../src/scopes/model";
import { Search } from "../src/search";
import type { JetClient } from "../src/worker/jet-client";
import { tabOf } from "./settings-ui";

type Item = Extract<Entry, { type: "item" }>;

// A folder name with commas and spaces, as a Windows user has it.
const DIR = "Inbox/Clips, Links, Feeds/drafts";
const NOTE = `${DIR}/drafts Bookmarks - empty.md`;
const PLAN = "Inbox/drafts plan.md";
const LIST = "Notes/drafts list.md";

const vault = (): App => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	const caches = (app.metadataCache as unknown as { caches: Map<string, unknown> }).caches;
	for (const p of [NOTE, PLAN, LIST]) files.set(p, new TFile(p));
	caches.set(NOTE, { headings: [{ level: 2, heading: "Reading queue" }], tags: [{ tag: "#reading" }] });
	caches.set(LIST, { headings: [{ level: 2, heading: "Reading later" }], tags: [{ tag: "#reading" }] });
	return app;
};

const scope = (id: string, rules: Scope["rules"]): Scope => ({
	id,
	name: id,
	aliases: [],
	kind: "",
	rules,
	combine: "any",
	mode: "suggest",
	source: "manual",
});

const SCOPES: Scope[] = [
	scope("reading", [{ kind: "tag", tag: "#reading" }]),
	scope("clips", [{ kind: "folder", path: DIR }]),
];

/** Jet as the plugin wires it: one notes searched for the scopes, the filters, the search and the host. */
const setup = (building = false) => {
	const app = vault();
	const data = normalizeData(null);
	data.indexedAt = building ? null : 1;
	data.settings.exclude = [DIR];
	data.scopes = SCOPES;
	const searched = new SearchedNotes(app, () => data.settings.exclude);
	const feeder = {
		progress: building ? { done: 1, total: 3 } : null,
		ensure: () => Promise.resolve(),
	} as unknown as Feeder;
	// The index finds no note for any word, and none for a spelling.
	const client = {
		query: () => Promise.resolve({ seq: 1, terms: [], hits: [] }),
		call: () => Promise.resolve({ text: "", notes: 0 }),
		count: () => Promise.resolve({ hits: [] }),
	} as unknown as JetClient;
	const keeper = new ScopeKeeper(
		app,
		searched,
		{ running: false, call: async () => ({}) } as never,
		() => data.scopes,
	);
	const sets = new FilterSets(app as never, searched, undefined, keeper);
	const search = new Search(app, searched, client, feeder, () => data, keeper, sets);
	const scopes: HostScopes = {
		all: () => data.scopes,
		ensure: () => keeper.ensure(),
		count: (id) => keeper.count(id),
		membersOf: (id) => keeper.membersOf(id),
		ruleCount: (r) => keeper.ruleCount(r),
		edit: () => {},
		ambiguity: () => null,
		measure: () => {},
	};
	const host = new JetHost(
		app as never,
		searched,
		() => data,
		() => {},
		() => false,
		() => search,
		undefined,
		scopes,
		sets,
	);
	return { app, data, search, keeper, host };
};

/** What the window shows first for a search through the host, as Jet's window asks it. */
const shown = (host: JetHost, text: string, where?: string): Entry[] => {
	let out: Entry[] = [];
	host.list(
		text,
		(entries) => {
			if (!out.length) out = entries;
		},
		where,
	);
	return out;
};

const first = (s: Search, text: string, scope?: string): string[] => {
	let shown: Entry[] = [];
	s.list(
		text,
		(entries) => {
			if (!shown.length) shown = entries;
		},
		scope,
	);
	return shown.filter((e): e is Item => e.type === "item").map((e) => e.path);
};

describe("a rule for a folder to leave out", () => {
	it("reads a folder as Obsidian writes paths, whatever slashes were typed", () => {
		expect(folderRule("Inbox\\Clips, Links, Feeds\\drafts\\")).toBe(DIR);
		expect(folderRule(" /Archive/ ")).toBe("Archive");
		expect(folderRule("Templates//Daily")).toBe("Templates/Daily");
		expect(folderRule("/")).toBe("");
	});

	it("leaves out the folder's notes and nothing else, a rule that names no folder leaving out nothing", () => {
		const out = excluder(new App(), ["Inbox\\Clips, Links, Feeds\\drafts", "/"]);
		expect(out(NOTE)).toBe(true);
		expect(out("Inbox/Clips, Links, Feeds/drafts notes.md")).toBe(false);
		expect(out(PLAN)).toBe(false);
	});
});

describe("the notes searched", () => {
	it("are the vault's notes less the folders left out, the rules read again when they change", () => {
		const app = vault();
		let rules: string[] = [DIR];
		const notes = new SearchedNotes(app, () => rules);
		expect(notes.notes().map((f) => f.path)).toEqual([PLAN, LIST]);
		expect(notes.leftOut(NOTE)).toBe(true);
		const before = notes.rules;
		rules = [];
		expect(notes.rules).not.toBe(before);
		expect(notes.leftOut(NOTE)).toBe(false);
		expect(notes.notes().map((f) => f.path)).toEqual([NOTE, PLAN, LIST]);
	});

	it("leave out Obsidian's excluded files too", () => {
		const app = vault();
		(app.vault as unknown as { getConfig: (k: string) => unknown }).getConfig = (k) =>
			k === "userIgnoreFilters" ? ["Notes/"] : null;
		expect(new SearchedNotes(app, () => []).notes().map((f) => f.path)).toEqual([NOTE, PLAN]);
	});
});

describe("search with a folder left out", () => {
	it("never lists a note of the folder by its name", () => {
		const { search } = setup();
		expect(first(search, "drafts").sort()).toEqual([PLAN, LIST].sort());
		expect(first(search, "bookmarks")).toEqual([]);
	});

	it("lists the folder's notes again once the rule is gone, and leaves them out once it is back", () => {
		const { search, data } = setup();
		expect(first(search, "bookmarks")).toEqual([]);
		data.settings.exclude = [];
		expect(first(search, "bookmarks")).toEqual([NOTE]);
		data.settings.exclude = [DIR];
		expect(first(search, "bookmarks")).toEqual([]);
	});

	it("leaves out a note made in the folder or moved into it, and lists one moved out of it", () => {
		const { search, app } = setup();
		expect(first(search, "plan")).toEqual([PLAN]);
		const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
		const made = new TFile(`${DIR}/drafts ideas.md`);
		files.set(made.path, made);
		search.nameChanged(made);
		expect(first(search, "ideas")).toEqual([]);
		const moved = new TFile(`${DIR}/drafts plan.md`);
		files.delete(PLAN);
		files.set(moved.path, moved);
		search.nameRenamed(moved, PLAN);
		expect(first(search, "plan")).toEqual([]);
		const out = new TFile("Notes/drafts Bookmarks - empty.md");
		files.delete(NOTE);
		files.set(out.path, out);
		search.nameRenamed(out, NOTE);
		expect(first(search, "bookmarks")).toEqual([out.path]);
	});

	it("finds no heading or tag of the folder's notes while the index is being built", () => {
		const { search } = setup(true);
		expect(first(search, "reading")).toEqual([LIST]);
	});

	it("lists none of the folder's notes for a scope that holds them", () => {
		const { search } = setup();
		expect(first(search, "", "reading")).toEqual([LIST]);
	});
});

describe("filters with a folder left out", () => {
	it("keep none of the folder's notes, the rules read again when they change", () => {
		const app = vault();
		let rules: string[] = [DIR];
		const sets = new FilterSets(app as never, new SearchedNotes(app, () => rules));
		const tag = { kind: "tag", tag: "#reading" } as const;
		expect([...sets.notes(tag)]).toEqual([LIST]);
		rules = [];
		expect([...sets.notes(tag)].sort()).toEqual([LIST, NOTE].sort());
	});

	it("count none of the folder's notes in the tags menu", () => {
		const { host } = setup();
		const menu = host.filters?.complete("#rea", 4);
		expect(menu?.items.map((i) => [i.label, i.count])).toEqual([["#reading", 1]]);
	});
});

describe("scopes with a folder left out", () => {
	it("hold and count none of the folder's notes, a rule's count too", () => {
		const { keeper } = setup();
		keeper.ensure();
		expect([...keeper.membersOf("reading")]).toEqual([LIST]);
		expect(keeper.count("reading")).toBe(1);
		expect(keeper.count("clips")).toBe(0);
		expect(keeper.ruleCount({ kind: "tag", tag: "#reading" })).toBe(1);
		expect(keeper.ruleCount({ kind: "folder", path: DIR })).toBe(0);
	});

	it("take in no note made in the folder, and hold its notes again once the rule is gone", () => {
		const { keeper, app, data } = setup();
		keeper.ensure();
		const made = new TFile(`${DIR}/drafts ideas.md`);
		(app.vault as unknown as { files: Map<string, TFile> }).files.set(made.path, made);
		(app.metadataCache as unknown as { caches: Map<string, unknown> }).caches.set(made.path, {
			tags: [{ tag: "#reading" }],
		});
		keeper.changed(made);
		expect([...keeper.membersOf("reading")]).toEqual([LIST]);
		data.settings.exclude = [];
		keeper.ensure();
		expect([...keeper.membersOf("reading")].sort()).toEqual([LIST, NOTE, made.path].sort());
	});

	it("list none of the folder's notes in a scope with nothing typed, in Jet's window", () => {
		const { host } = setup();
		const rows = shown(host, "", "reading").filter((e): e is Item => e.type === "item");
		expect(rows.map((e) => e.path)).toEqual([LIST]);
	});

	it("say a scope whose notes are all in the folder holds no note, typed or not", async () => {
		const { host, search } = setup();
		expect(shown(host, "", "clips")).toEqual([
			expect.objectContaining({ type: "notice", title: "clips holds no note" }),
		]);
		const paints: Entry[][] = [];
		search.list("drafts", (e) => paints.push(e), "clips");
		for (let k = 0; k < 6; k++) await new Promise((r) => setTimeout(r, 0));
		const typed = paints.at(-1) ?? [];
		expect(typed.find((e) => e.type === "notice")).toEqual(
			// The keeper has no names to give (the plugin's does): the notice says the scope chosen.
			expect.objectContaining({ type: "notice", title: "The chosen scope holds no note" }),
		);
		expect(typed.some((e) => e.type === "item")).toBe(false);
	});
});

describe("Folders to leave out, in Jet's settings", () => {
	it("keeps a folder typed with Windows slashes as Obsidian writes it, and the notes searched leave it out", async () => {
		const app = vault();
		const plugin = new JetSearchPlugin(app as never, { id: "jet-search", name: "Jet", version: "0.0.1" } as never);
		await plugin.onload();
		const tab = tabOf(plugin);
		tab.display();
		tab.setControlValue("exclude", "Inbox\\Clips, Links, Feeds\\drafts\\\n /Archive/ \n\n");
		expect(plugin.data.settings.exclude).toEqual([DIR, "Archive"]);
		expect(plugin.searched.notes().map((f) => f.path)).toEqual([PLAN, LIST]);
		plugin.onunload();
	});
});

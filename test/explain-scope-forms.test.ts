import { afterEach, describe, expect, it } from "vitest";
import { App, type Scope as KeyScope, TFile } from "obsidian";
import { normalizeData } from "../src/data";
import { Explainer } from "../src/explain/explainer";
import { fieldsFromMarkdown } from "../src/engine/fields";
import { JetEngine } from "../src/engine/jet-engine";
import { parseQuery } from "../src/engine/query";
import { FilterSets } from "../src/filters/sets";
import { type HostScopes, JetHost } from "../src/host";
import { type Entry, JetModal } from "../src/modal/jet-modal";
import type { Scope } from "../src/scopes/model";
import { notesIn } from "../src/scopes/where";
import type { Search } from "../src/search";
import type { JetClient } from "../src/worker/jet-client";
import { edit } from "./box";
import { notesSearched } from "./searched-notes";

/**
 * Explain from the window, over the real host and explainer: the scopes joined as the list takes them, and a scope
 * with no note, the same whether the search was typed key by key, pasted at once, or recalled from the recents.
 */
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
	scope("runs", "Runs"),
	scope("plans", "Plans"),
	scope("home", "Home"),
	scope("cook", "Cooking"),
	scope("walnut", "Walnut"),
	scope("hazel", "Hazel"),
];
const MEMBERS: Record<string, string[]> = {
	health: ["Health/Sleep.md", "Health/Pace plan.md"],
	hm: ["Health/Pace plan.md", "Runs/Long run.md"],
	runs: ["Health/Pace plan.md", "Runs/Long run.md"],
	plans: ["Health/Pace plan.md"],
	home: ["Home/Boiler.md"],
	cook: ["Cooking/Bread.md"],
	walnut: [],
	hazel: [],
};
const NOW = Date.now();

const setup = (join: "any" | "all" = "any", initial = "", recent?: (host: JetHost) => void) => {
	const app = new App();
	const files = (app.vault as unknown as { files: Map<string, TFile> }).files;
	const paths = [...new Set(Object.values(MEMBERS).flat())];
	for (const p of paths) files.set(p, new TFile(p));
	const engine = new JetEngine();
	engine.build(paths.map((p) => ({ path: p, mtime: NOW, ...fieldsFromMarkdown(p, "pace and sleep notes") })));
	// The worker's side: the paths sent, else the scopes' notes (all of them with scopeAll), else every note.
	const client = {
		explain: (o: {
			text: string;
			path: string | null;
			limit: number;
			allow?: string[];
			scope?: string | string[];
			scopeAll?: true;
		}) => {
			const ids = o.scope === undefined ? [] : typeof o.scope === "string" ? [o.scope] : o.scope;
			const keep = o.allow
				? new Set(o.allow)
				: ids.length
					? notesIn(o.scopeAll ? { all: ids } : ids, (id) => new Set(MEMBERS[id] ?? []))
					: null;
			return Promise.resolve(
				engine.explain(parseQuery(o.text), o.path, {
					limit: o.limit,
					now: NOW,
					...(keep ? { allow: (p: string) => keep.has(p) } : {}),
				}),
			);
		},
	} as unknown as JetClient;
	const explainer = new Explainer({
		app: app as never,
		client,
		ensure: () => Promise.resolve(),
		progress: () => null,
		excluded: () => [],
	});
	const said: Array<{ head: string; tone: string; where: string | undefined }> = [];
	const watched = {
		run: async (r: Parameters<Explainer["run"]>[0]) => {
			const x = await explainer.run(r);
			said.push({
				head: x.search.head,
				tone: x.search.tone,
				where: Object.fromEntries(x.search.setup).Where,
			});
			return x;
		},
	} as unknown as Explainer;
	const data = normalizeData(null);
	data.scopes = SCOPES;
	data.settings.scopeJoin = join;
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
		list: (_t: string, paint: (e: Entry[]) => void) => paint([]),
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
		watched,
	);
	recent?.(host);
	const m = new JetModal(app as never, host, initial);
	m.open();
	return { m, said, host, data };
};

const press = (m: JetModal, key: string, mods: Parameters<KeyScope["register"]>[0] = []) =>
	(m.scope as unknown as { press(k: string, m: unknown[]): boolean }).press(key, mods);
const put = (m: JetModal, text: string) => {
	edit(m, text);
};
/** Key by key: each character after what the box holds now (a chip takes its name out of it). */
const typeKeys = (m: JetModal, text: string) => {
	for (const ch of text) put(m, m.box.text + ch);
};
const wait = (): Promise<void> => new Promise((r) => setTimeout(r, 30));
/** ⌘⇧E: what the search tab says. */
const explain = async (m: JetModal, said: ReturnType<typeof setup>["said"]) => {
	press(m, "e", ["Mod", "Shift"]);
	await wait();
	return said.at(-1);
};

/**
 * A search of scopes, joined by the word typed between them (none: side by side), then the words. Scopes joined by
 * or beside words are in brackets: one choice, the words in any of them.
 */
type Form = { scopes: string[]; join?: "and" | "or"; words?: string };
const text = (f: Form): string => {
	const scopes = f.scopes
		.map((id) => `in:${SCOPES.find((s) => s.id === id)?.name ?? id}`)
		.join(f.join ? ` ${f.join} ` : " ");
	return `${f.join === "or" && f.words ? `(${scopes})` : scopes} ${f.words ? `${f.words} ` : ""}`;
};

/**
 * The search, three ways: typed key by key, pasted at once, and recalled: written to the recents as the window
 * writes it when a note is opened from it, then chosen from the recent searches.
 */
const threeWays = async (join: "any" | "all", f: Form) => {
	const out = [];
	for (const how of ["typed", "pasted", "recalled"] as const) {
		const { m, said, data } = setup(join, "", (host) => {
			// As the window remembers it: the box's text as written.
			if (how === "recalled") host.closed(text(f).trim(), true);
		});
		if (how === "typed") typeKeys(m, text(f));
		if (how === "pasted") put(m, text(f));
		if (how === "recalled") {
			// Written as typed, and listed first under Recent searches: ↵ chooses it.
			expect(data.searches[0]).toBe(text(f).trim());
			press(m, "Enter");
		}
		// What the list itself says: its header names the scopes, or its line says no note is in all of them.
		const list = document.querySelector(".jet-list")?.textContent ?? "";
		out.push({ how, list, ...(await explain(m, said)) });
		document.body.replaceChildren();
	}
	return out;
};
/**
 * The three ways say `want`, and the list says `listSays`: by default, its header names the scopes as the Where
 * line does ("" when it lists nothing).
 */
const agree = async (join: "any" | "all", f: Form, want: { where: string }, listSays = want.where) => {
	for (const { list, ...said } of await threeWays(join, f)) {
		expect(said).toEqual({ how: said.how, ...want });
		expect(list).toContain(listSays);
	}
};

afterEach(() => document.body.replaceChildren());

describe("Explain from the window: several scopes, joined as the list takes them", () => {
	const or = {
		tone: "ok",
		head: "No word typed: the notes in Health or Runs are listed.",
		where: "in Health or Runs",
	};
	const and = {
		tone: "ok",
		head: "No word typed: the notes in Health and Runs are listed.",
		where: "in Health and Runs",
	};

	it("joined by or, or side by side with the setting at any: Health or Runs", async () => {
		await agree("all", { scopes: ["health", "runs"], join: "or" }, or);
		await agree("any", { scopes: ["health", "runs"], join: "or" }, or);
		await agree("any", { scopes: ["health", "runs"] }, or);
	});

	it("joined by and, or side by side with the setting at all: Health and Runs", async () => {
		await agree("any", { scopes: ["health", "runs"], join: "and" }, and);
		await agree("all", { scopes: ["health", "runs"], join: "and" }, and);
		await agree("all", { scopes: ["health", "runs"] }, and);
	});

	it("three scopes: each name, the join before the last", async () => {
		await agree(
			"any",
			{ scopes: ["health", "runs", "home"], join: "or" },
			{
				tone: "ok",
				head: "No word typed: the notes in Health, Runs or Home are listed.",
				where: "in Health, Runs or Home",
			},
		);
	});

	it("three scopes joined by and: each name, and before the last", async () => {
		await agree(
			"any",
			{ scopes: ["health", "runs", "plans"], join: "and" },
			{
				tone: "ok",
				head: "No word typed: the notes in Health, Runs and Plans are listed.",
				where: "in Health, Runs and Plans",
			},
		);
	});

	it("with words typed too: the Where line joins them the same way", async () => {
		for (const said of await threeWays("any", { scopes: ["health", "runs"], join: "or", words: "pace" }))
			expect(said.where).toBe("in Health or Runs");
		for (const said of await threeWays("any", { scopes: ["health", "runs"], join: "and", words: "pace" }))
			expect(said.where).toBe("in Health and Runs");
	});

	it("chips made with ⇥, a name of two words: the same", async () => {
		const { m, said } = setup();
		put(m, "Health or Half Marathon");
		press(m, "Tab");
		expect((await explain(m, said))?.head).toBe("No word typed: the notes in Health or Half Marathon are listed.");
		document.body.replaceChildren();
		const two = setup();
		put(two.m, "Health and Half Marathon");
		press(two.m, "Tab");
		expect((await explain(two.m, two.said))?.head).toBe(
			"No word typed: the notes in Health and Half Marathon are listed.",
		);
	});
});

describe("Explain from the window: a scope that holds no note", () => {
	it("one scope: says it holds no note, as a search that is fine", async () => {
		await agree(
			"any",
			{ scopes: ["walnut"] },
			{ tone: "ok", head: "No word typed: Walnut holds no note, so nothing is listed.", where: "in Walnut" },
			"",
		);
	});

	it("two scopes with no note in either, joined by or", async () => {
		await agree(
			"any",
			{ scopes: ["walnut", "hazel"], join: "or" },
			{
				tone: "ok",
				head: "No word typed: no note is in Walnut or Hazel, so nothing is listed.",
				where: "in Walnut or Hazel",
			},
			"",
		);
	});

	it("two scopes joined by and with no note in both: as the list says it", async () => {
		await agree(
			"any",
			{ scopes: ["home", "cook"], join: "and" },
			{
				tone: "ok",
				head: "No word typed: no note is in both Home and Cooking, so nothing is listed.",
				where: "in Home and Cooking",
			},
			"No note is in both Home and Cooking",
		);
	});

	it("two empty scopes side by side, the setting at all: no note is in both, as the list says it", async () => {
		await agree(
			"all",
			{ scopes: ["walnut", "hazel"] },
			{
				tone: "ok",
				head: "No word typed: no note is in both Walnut and Hazel, so nothing is listed.",
				where: "in Walnut and Hazel",
			},
			"No note is in both Walnut and Hazel",
		);
	});

	it("three scopes joined by and with no note in all of them", async () => {
		await agree(
			"any",
			{ scopes: ["health", "runs", "home"], join: "and" },
			{
				tone: "ok",
				head: "No word typed: no note is in all of Health, Runs and Home, so nothing is listed.",
				where: "in Health, Runs and Home",
			},
			"No note is in all of Health, Runs and Home",
		);
	});

	it("an empty scope beside one with notes, joined by or: the other's notes are listed", async () => {
		for (const said of await threeWays("any", { scopes: ["walnut", "health"], join: "or" }))
			expect(said.head).toBe("No word typed: the notes in Walnut or Health are listed.");
	});

	it("one empty scope with words typed: says it holds no note, not that no note holds the words", async () => {
		await agree(
			"any",
			{ scopes: ["walnut"], words: "pace" },
			{ tone: "ok", head: "Walnut holds no note, so no note is listed.", where: "in Walnut" },
			"",
		);
	});

	it("scopes joined by and with no note in all of them, words typed: as the list says it", async () => {
		await agree(
			"any",
			{ scopes: ["home", "cook"], join: "and", words: "pace" },
			{
				tone: "ok",
				head: "No note is in both Home and Cooking, so nothing is listed.",
				where: "in Home and Cooking",
			},
			"No note is in both Home and Cooking",
		);
		await agree(
			"all",
			{ scopes: ["walnut", "hazel"], words: "pace sleep" },
			{
				tone: "ok",
				head: "No note is in both Walnut and Hazel, so nothing is listed.",
				where: "in Walnut and Hazel",
			},
			"No note is in both Walnut and Hazel",
		);
		await agree(
			"any",
			{ scopes: ["health", "runs", "home"], join: "and", words: "pace" },
			{
				tone: "ok",
				head: "No note is in all of Health, Runs and Home, so nothing is listed.",
				where: "in Health, Runs and Home",
			},
			"No note is in all of Health, Runs and Home",
		);
	});

	it("two empty scopes joined by or, words typed: no note is in either", async () => {
		await agree(
			"any",
			{ scopes: ["walnut", "hazel"], join: "or", words: "pace" },
			{ tone: "ok", head: "No note is in Walnut or Hazel, so no note is listed.", where: "in Walnut or Hazel" },
			"",
		);
	});

	it("an empty scope joined by or to one with notes, words typed: the words are explained", async () => {
		await agree(
			"any",
			{ scopes: ["walnut", "health"], join: "or", words: "pace" },
			{ tone: "ok", head: '2 notes hold "pace".', where: "in Walnut or Health" },
			"",
		);
	});

	it("a scope with notes, none of them with the words: no note holds them, as before", async () => {
		await agree(
			"any",
			{ scopes: ["health"], words: "zebra" },
			{ tone: "warn", head: "No note holds these words.", where: "in Health" },
			"",
		);
	});

	it("Title only on: says the scope holds no note too, not the Title only warning", async () => {
		await agree(
			"any",
			{ scopes: ["walnut"], words: "title:only" },
			{ tone: "ok", head: "No word typed: Walnut holds no note, so nothing is listed.", where: "in Walnut" },
			"",
		);
		// Words typed beside it: the scope still holds no note.
		await agree(
			"any",
			{ scopes: ["walnut"], words: "title:only pace" },
			{ tone: "ok", head: "Walnut holds no note, so no note is listed.", where: "in Walnut" },
			"",
		);
		await agree(
			"any",
			{ scopes: ["home", "cook"], join: "and", words: "title:only pace" },
			{
				tone: "ok",
				head: "No note is in both Home and Cooking, so nothing is listed.",
				where: "in Home and Cooking",
			},
			"No note is in both Home and Cooking",
		);
		// A scope with notes: Title only is said as before, with words or without.
		for (const words of ["title:only", "title:only pace"])
			for (const said of await threeWays("any", { scopes: ["health"], words }))
				expect(said.head).toBe("Title only is on: only note names are searched.");
	});
});

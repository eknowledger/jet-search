import { describe, expect, it } from "vitest";
import { hostPlan } from "../src/query/host-query";
import { readerContext, readSearch } from "../src/query/read";
import { read } from "./query-fixture";
import { filterLabel, findFilters } from "../src/filters/filter";
import { KEY_ACTIONS } from "../src/keys/keymap";
import type { Scope } from "../src/scopes/model";
import {
	HELP_TABS,
	type HelpFacts,
	KEY_GROUPS,
	type Part,
	pickProperty,
	type Row,
	tabContent,
} from "../src/help/syntax";

const facts = (over: Partial<HelpFacts> = {}): HelpFacts => ({
	property: null,
	scopes: [],
	files: true,
	meaning: true,
	...over,
});
const rows = (tab: Parameters<typeof tabContent>[0], f = facts()): Row[] =>
	tabContent(tab, f).groups.flatMap((g) => g.rows);
const text = (parts: readonly Part[]): string => parts.map((p) => (typeof p === "string" ? p : p.op)).join("");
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

describe("the syntax help's content", () => {
	it("has four tabs, Words, Filters, Dates and Keys, in that order", () => {
		expect(HELP_TABS.map((t) => t.name)).toEqual(["Words", "Filters", "Dates", "Keys"]);
	});

	it("puts in the box what each row shows you typing", () => {
		const all = [
			...rows("words"),
			...rows("filters", facts({ scopes: ["Cobalt", "Amber Studio"] })),
			...rows("dates"),
		];
		for (const r of all) expect(r.insert).toBe(text(r.typed));
	});

	it("only promises filters this version makes: each filter row becomes that one chip", () => {
		const made = [...rows("filters"), ...rows("dates")].filter((r) => r.makes === "filter");
		expect(made.length).toBeGreaterThan(8);
		for (const r of made) {
			const found = findFilters(`${r.insert} `, () => true);
			expect(found, r.insert).toHaveLength(1);
			expect(found[0]?.complete).toBe(true);
			expect([found[0]?.from, found[0]?.to]).toEqual([0, r.insert.length]);
		}
		const alt = rows("filters").find((r) => r.alt);
		expect(alt && findFilters(`${text(alt.alt ?? [])} `, () => true)).toHaveLength(1);
	});

	it("draws the chips Jet draws for them", () => {
		const label = (insert: string): string =>
			filterLabel(findFilters(`${insert} `, () => true)[0]?.filter ?? { kind: "title" }).join(" ");
		expect(label("#recipe")).toBe("tag #recipe");
		expect(label("path:Projects")).toBe("in folder Projects");
		expect(label("links:[[Budget tracker]]")).toBe("links to Budget tracker");
		expect(label("edited:3d")).toBe("edited past 3 days");
		expect(label("date>2026-03-14")).toBe("date after 2026-03-14");
	});

	it("or: written in brackets between words, and joining filters where it is typed, as the box reads them", () => {
		const words = rows("words").find((x) => x.insert.includes(" or "));
		const filters = rows("filters").find((x) => x.insert.includes(" or "));
		for (const r of [words, filters]) {
			const p = r ? hostPlan(read(r.insert)) : null;
			expect(p?.t === "query" && p.query.chips.length + p.query.filters.length).toBeGreaterThan(0);
		}
		expect(words?.insert).toBe("(invoice or receipt)");
		expect(filters?.insert).toBe("#garden or #home");
	});
	it("names your scopes, and joins two of them, as the box reads them", () => {
		const f = facts({ scopes: ["Cobalt", "Amber Studio"] });
		const [one, two] = rows("filters", f).filter((r) => r.makes === "scopes");
		const ctx = readerContext({
			known: () => false,
			scopes: [scope("c", "Cobalt"), scope("a", "Amber Studio")].map((s) => ({
				id: s.id,
				name: s.name,
				aliases: s.aliases,
				kind: s.kind,
				mode: "suggest" as const,
			})),
			scopeJoin: "any",
		});
		const pieces = (text: string): string[] =>
			readSearch(text, ctx).tokens.map((t) =>
				t.t === "piece" && t.read.t === "scope" ? (t.read.scopes[0]?.id ?? "") : t.t === "join" ? t.op : "?",
			);
		expect(pieces(`${one?.insert ?? ""} `)).toEqual(["c"]);
		expect(two?.insert).toBe('@Cobalt and @"Amber Studio"');
		expect(pieces(`${two?.insert ?? ""} `)).toEqual(["c", "and", "a"]);
	});

	it("leaves the scope rows out with no scopes, and the join out with one", () => {
		expect(rows("filters").some((r) => r.makes === "scopes")).toBe(false);
		expect(rows("filters", facts({ scopes: ["Cobalt"] })).filter((r) => r.makes === "scopes")).toHaveLength(1);
	});

	it("uses a property key your notes have, and status:draft without one", () => {
		const prop = (p: string | null): Row | undefined => rows("filters", facts({ property: p }))[1];
		expect(prop(null)?.insert).toBe("status:draft");
		expect(prop("Status")?.insert).toBe("Status:draft");
		const area = prop("area");
		expect(area?.insert).toBe("area:");
		expect(area?.makes).toBeUndefined();
		// Still open: Try leaves it so, for its value list.
		expect(area?.open).toBe(true);
	});

	it("picks status when your notes have it, else the key most notes have, never one with a meaning of its own", () => {
		expect(pickProperty([])).toBeNull();
		expect(
			pickProperty([
				{ name: "tags", notes: 90 },
				{ name: "area", notes: 12 },
				{ name: "Status", notes: 3 },
			]),
		).toBe("Status");
		expect(
			pickProperty([
				{ name: "tags", notes: 90 },
				{ name: "aliases", notes: 40 },
				{ name: "area", notes: 12 },
				{ name: "type", notes: 30 },
				{ name: "due date", notes: 50 },
			]),
		).toBe("type");
	});

	it("filters: edited: and created: too, and the files row only while files are searched", () => {
		expect(rows("filters").some((r) => r.insert === "edited:7d")).toBe(true);
		expect(rows("filters").some((r) => r.insert === "kind:pdf")).toBe(true);
		expect(rows("filters", facts({ files: false })).some((r) => r.insert === "kind:pdf")).toBe(false);
	});

	it("dates: groups of one-line rows, with only the forms this version reads", () => {
		const c = tabContent("dates", facts());
		expect(c.oneLine).toBe(true);
		expect(c.groups.map((g) => g.name)).toEqual(["Time back", "Before and after"]);
	});

	it("keys: four small groups of actions Jet has", () => {
		expect(KEY_GROUPS.map((g) => g.name)).toEqual(["Open", "Look", "Act", "Explain"]);
		const ids = new Set(KEY_ACTIONS.map((a) => a.id));
		for (const g of KEY_GROUPS) for (const [a] of g.keys) expect(ids.has(a)).toBe(true);
		expect(rows("keys")).toEqual([]);
	});
});

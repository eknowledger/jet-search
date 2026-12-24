/**
 * The search box's text, read and run through full boolean search, against the engine itself: today's either-or
 * chips find the same notes in the same order, and random searches of words, tags and scopes find exactly the
 * notes that hold them as typed.
 */
import { describe, expect, it } from "vitest";
import { fieldsFromMarkdown, type NoteInput } from "../src/engine/fields";
import { type Hit, JetEngine } from "../src/engine/jet-engine";
import { parseQuery, slotCount, withEitherPaths } from "../src/engine/query";
import { hasWords, narrows, wireChips } from "../src/filters/either";
import { choiceFilters, choiceWords, type Filter } from "../src/filters/filter";
import { chipWire, type NoteLookups } from "../src/query/chip-notes";
import { eitherOf, hostPlan, type HostQuery } from "../src/query/host-query";
import { planOf as windowPlan } from "../src/query/plan";
import type { Node } from "../src/query/types";
import { unionOf } from "../src/scopes/where";
import { read } from "./query-fixture";

type Sample = { path: string; text: string; tags: string[]; scopes: string[] };

const SAMPLES: Sample[] = [
	{ path: "Kitchen invoice.md", text: "The kitchen invoice from the carpenter.", tags: ["home"], scopes: ["atlas"] },
	{ path: "Bathroom receipt.md", text: "A receipt for the bathroom tiles.", tags: ["home"], scopes: [] },
	{ path: "Kitchen receipt.md", text: "The kitchen receipt, and the invoice too.", tags: [], scopes: ["cobalt"] },
	{ path: "Floor.md", text: "The floor tiles in the hall, and a countertop.", tags: ["cobalt"], scopes: ["atlas"] },
	{ path: "Garden.md", text: "Seeds and soil for the garden.", tags: ["cobalt"], scopes: ["cobalt"] },
	{ path: "Kitchen plan.md", text: "Where the kitchen cabinets and tiles go.", tags: ["home"], scopes: ["cobalt"] },
];

const build = (samples: readonly Sample[]): JetEngine => {
	const e = new JetEngine();
	e.build(samples.map((s): NoteInput => ({ path: s.path, mtime: 0, ...fieldsFromMarkdown(s.path, s.text) })));
	return e;
};

const lookups = (samples: readonly Sample[]): NoteLookups => ({
	notes: (f) =>
		new Set(f.kind === "tag" ? samples.filter((s) => s.tags.includes(f.tag.slice(1))).map((s) => s.path) : []),
	members: (id) => new Set(samples.filter((s) => s.scopes.includes(id)).map((s) => s.path)),
});

const intersect = (sets: ReadonlyArray<ReadonlySet<string>>): ReadonlySet<string> | null => {
	const [first, ...rest] = sets;
	return first ? new Set([...first].filter((p) => rest.every((r) => r.has(p)))) : null;
};

/** Today's either-or search, as the window runs it: chips of filters narrow, chips with words go to the worker. */
const today = (
	e: JetEngine,
	look: NoteLookups,
	text: string,
	filters: readonly Filter[],
	where?: { ids: string[]; all: boolean },
): Hit[] => {
	const one = (f: Filter): ReadonlySet<string> => (f.kind === "scope" ? unionOf(f.ids, look.members) : look.notes(f));
	const notes = (f: Filter): ReadonlySet<string> =>
		f.kind === "either"
			? new Set(
					f.choices.flatMap((c) => (choiceWords(c) ? [] : [...(intersect(choiceFilters(c).map(one)) ?? [])])),
				)
			: one(f);
	const scoped = where && where.ids.map(look.members);
	const inScope = scoped && (where.all ? intersect(scoped) : new Set(scoped.flatMap((s) => [...s])));
	const narrowed = intersect([...filters.filter(narrows).map(notes), ...(inScope ? [inScope] : [])]);
	const { q, sets } = withEitherPaths(parseQuery(text), wireChips(filters.filter(hasWords), notes));
	return e.query(q, { limit: 500, now: 0, sets, ...(narrowed ? { allow: (p) => narrowed.has(p) } : {}) }).hits;
};

/** The same search through the reader and full boolean search. */
type Ran = { hits: Hit[]; slots: number; allow: ReadonlySet<string> | null; asked: boolean };
const boolean = (e: JetEngine, look: NoteLookups, query: HostQuery): Ran => {
	const { either, narrow } = chipWire(query.chips, look);
	const scopes = query.scopes.map((s) =>
		unionOf(
			s.map((x) => x.id),
			look.members,
		),
	);
	const inScope = query.scopeAll ? intersect(scopes) : scopes.length ? new Set(scopes.flatMap((s) => [...s])) : null;
	const allow = intersect([...query.filters.map(look.notes), ...narrow, ...(inScope ? [inScope] : [])]);
	const { q, sets } = withEitherPaths(parseQuery(query.text), either);
	const hits = e.query(q, { limit: 500, now: 0, sets, ...(allow ? { allow: (p) => allow.has(p) } : {}) }).hits;
	return { hits, slots: slotCount(q), allow, asked: q.words.length > 0 };
};

const planOf = (text: string): HostQuery => {
	const p = hostPlan(read(text));
	if (p.t !== "query") throw new Error(`${text}: ${p.t}`);
	return p.query;
};

const home: Filter = { kind: "tag", tag: "#home" };
const cobalt: Filter = { kind: "tag", tag: "#cobalt" };

describe("today's either-or searches through full boolean search", () => {
	const e = build(SAMPLES);
	const look = lookups(SAMPLES);
	it.each<[string, string, Filter[]]>([
		[
			"kitchen (invoice or receipt)",
			"kitchen ",
			[{ kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] }],
		],
		["(invoice or receipt)", "", [{ kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] }]],
		["kitchen (#home or tiles)", "kitchen ", [{ kind: "either", choices: [{ filter: home }, { text: "tiles" }] }]],
		[
			'("floor tiles" or countertop)',
			"",
			[{ kind: "either", choices: [{ text: '"floor tiles"' }, { text: "countertop" }] }],
		],
		[
			"(invoice or receipt) (kitchen or bathroom)",
			"",
			[
				{ kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] },
				{ kind: "either", choices: [{ text: "kitchen" }, { text: "bathroom" }] },
			],
		],
		["tiles (#home or #cobalt)", "tiles ", [{ kind: "either", choices: [{ filter: home }, { filter: cobalt }] }]],
		[
			"#home (invoice or receipt)",
			"",
			[home, { kind: "either", choices: [{ text: "invoice" }, { text: "receipt" }] }],
		],
	])("%s", (typed, text, filters) => {
		const was = today(e, look, text, filters);
		expect(was.length).toBeGreaterThan(0);
		expect(boolean(e, look, planOf(typed)).hits).toEqual(was);
	});
});

const rng = (seed: number) => {
	let s = seed >>> 0;
	return (): number => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
};

const WORDS = ["kiosk", "walnut", "hazel", "moonbridge"];
const ATOMS = [...WORDS, "#home", "#cobalt", "in:atlas", "in:cobalt"];

/** Random notes: each holds some of the words, tags and scopes. */
const randomSamples = (next: () => number): Sample[] =>
	Array.from({ length: 30 }, (_, i) => {
		const pick = (xs: readonly string[]): string[] => xs.filter(() => next() < 0.5);
		return {
			path: `n${i}.md`,
			text: `zzfill ${pick(WORDS).join(" ")}`,
			tags: pick(["home", "cobalt"]),
			scopes: pick(["atlas", "cobalt"]),
		};
	});

const expr = (next: () => number, depth: number): string => {
	if (depth <= 0 || next() < 0.35) return ATOMS[Math.floor(next() * ATOMS.length)] as string;
	const n = 2 + Math.floor(next() * 2);
	const parts = Array.from({ length: n }, () => expr(next, depth - 1));
	return `(${parts.reduce((a, b) => `${a}${[" or ", " and ", " "][Math.floor(next() * 3)] as string}${b}`)})`;
};

const holds = (s: Sample, n: Node): boolean => {
	switch (n.t) {
		case "word":
			return s.text.split(" ").includes(n.text);
		case "piece":
			return n.read.t === "scope"
				? n.read.scopes.some((x) => s.scopes.includes(x.id))
				: n.read.filter.kind === "tag" && s.tags.includes(n.read.filter.tag.slice(1));
		case "group":
			return holds(s, n.e);
		case "and":
			return n.all.every((x) => holds(s, x));
		case "or":
			return n.alts.some((x) => holds(s, x));
	}
};

describe("random searches through the engine", () => {
	it("find exactly the notes that hold them", () => {
		const next = rng(0xc0ba17);
		const bad: string[] = [];
		let ran = 0;
		for (let v = 0; v < 6; v++) {
			const samples = randomSamples(next);
			const e = build(samples);
			const look = lookups(samples);
			for (let k = 0; k < 60; k++) {
				const text = expr(next, 3);
				const r = read(text);
				const p = hostPlan(r);
				if (p.t === "too-many") continue;
				if (p.t !== "query" || !r.tree) {
					bad.push(`${text}: ${p.t}`);
					continue;
				}
				const tree = r.tree;
				const want = samples.filter((s) => holds(s, tree)).map((s) => s.path);
				// With no word, the window lists the notes the filters, scopes and chips of notes keep.
				const x = boolean(e, look, p.query);
				const got = x.asked
					? x.hits.filter((h) => h.matched === x.slots).map((h) => h.path)
					: [...(x.allow ?? samples.map((s) => s.path))];
				if (JSON.stringify([...got].sort()) !== JSON.stringify([...want].sort()))
					bad.push(`${text}: got ${[...got].sort().join(" ")}; want ${want.join(" ")}`);
				ran++;
			}
		}
		expect(bad).toEqual([]);
		expect(ran).toBeGreaterThan(300);
	});
});

describe("the window's search with scopes: where it runs, and a scope in a choice as a filter", () => {
	it("finds the same notes, in the same order, as full boolean search", () => {
		const next = rng(0x5c0be);
		const bad: string[] = [];
		let ran = 0;
		for (let v = 0; v < 6; v++) {
			const samples = randomSamples(next);
			const e = build(samples);
			const look = lookups(samples);
			for (let k = 0; k < 60; k++) {
				const text = expr(next, 3);
				const r = read(text);
				const p = hostPlan(r);
				const w = windowPlan(r, (f) => f);
				if (p.t !== "query" || w.t !== "query") continue;
				const via = today(e, look, w.text, w.filters, w.where).map((h) => h.path);
				const want = boolean(e, look, p.query).hits.map((h) => h.path);
				if (JSON.stringify(via) !== JSON.stringify(want))
					bad.push(`${text}: ${via.join(" ")} | ${want.join(" ")}`);
				ran++;
			}
		}
		expect(bad).toEqual([]);
		expect(ran).toBeGreaterThan(300);
	});
});

const WORD_ATOMS = [...WORDS, "#home", "#cobalt"];
const exprNoScopes = (next: () => number, depth: number): string => {
	if (depth <= 0 || next() < 0.35) return WORD_ATOMS[Math.floor(next() * WORD_ATOMS.length)] as string;
	const n = 2 + Math.floor(next() * 2);
	const parts = Array.from({ length: n }, () => exprNoScopes(next, depth - 1));
	return `(${parts.reduce((a, b) => `${a}${[" or ", " and ", " "][Math.floor(next() * 3)] as string}${b}`)})`;
};

describe("the window's search: the chips as the host's either-or filters", () => {
	it("find the same notes, in the same order, as full boolean search", () => {
		const next = rng(0xb0c5);
		const bad: string[] = [];
		let ran = 0;
		for (let v = 0; v < 4; v++) {
			const samples = randomSamples(next);
			const e = build(samples);
			const look = lookups(samples);
			for (let k = 0; k < 60; k++) {
				const text = exprNoScopes(next, 3);
				const p = hostPlan(read(text));
				if (p.t !== "query") continue;
				const chips = p.query.chips.map(eitherOf);
				if (chips.some((c) => !c)) {
					bad.push(`${text}: a chip not mapped`);
					continue;
				}
				const filters = [...p.query.filters, ...(chips as Filter[])];
				const via = today(e, look, p.query.text, filters).map((h) => h.path);
				const want = boolean(e, look, p.query).hits.map((h) => h.path);
				if (JSON.stringify(via) !== JSON.stringify(want))
					bad.push(`${text}: ${via.join(" ")} | ${want.join(" ")}`);
				ran++;
			}
		}
		expect(bad).toEqual([]);
		expect(ran).toBeGreaterThan(150);
	});

	it("a choice of filters with words is one choice of them all", () => {
		const p = hostPlan(read("(#home tiles) or #cobalt"));
		if (p.t !== "query") throw new Error(p.t);
		expect(p.query.chips.map(eitherOf)).toEqual([
			{ kind: "either", choices: [{ all: [home], words: "tiles" }, { filter: cobalt }] },
		]);
	});
});

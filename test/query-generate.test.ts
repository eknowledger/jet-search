/**
 * Random searches made from the reader's grammar (a fixed seed): words, phrases, joiners, brackets, every filter
 * kind, date forms and their misses, scopes, and pieces cut short. Each must read the same every time, the same
 * when written again from its tokens or with other spaces between them, and every start of it must read.
 * A failure prints the search that broke.
 */
import { describe, expect, it } from "vitest";
import { readSearch } from "../src/query/read";
import { hostPlan } from "../src/query/host-query";
import { readout, searchWords, sentence } from "../src/query/readout";
import { tokenize } from "../src/query/tokens";
import { CTX } from "./query-fixture";

/** mulberry32: a small seeded generator, the same searches on every run. */
const rng = (seed: number): (() => number) => {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

const WORDS = [
	"kitchen",
	"invoice",
	"tiles",
	"Budget",
	"to",
	"be",
	"not",
	"f(x)",
	"-draft",
	"?",
	"Ünïcode",
	"date",
	"in",
];
const JOINS = ["and", "or", "OR", "And"];
const PHRASES = ['"rock and roll"', '"floor tiles"', '"(not a group)"'];
const FILTERS = [
	"#home",
	"#cobalt",
	"#home,",
	"tag:home",
	"status:draft",
	"Status:Done",
	'status:"in progress"',
	"[status: in progress]",
	"links:[[Hazel notes]]",
	"has:link",
	"title:only",
	"kind:pdf",
	"ext:docx",
	"path:Projects/Walnut",
	"unknown:value",
	"10:30",
];
const DATES = [
	"2026",
	"2026-03",
	"2026-03-14",
	"today",
	"yesterday",
	"this week",
	"last month",
	"5w",
	"5 weeks",
	"a week",
	"past week",
	"past 5 weeks",
	"last 5 weeks",
	"before 2026-03",
	"after last week",
	"over 2025",
	"<2026",
	">2026-01",
	"over 3 months",
	"over 3 months ago",
	"before 3 months",
	"since 2026-01",
	"since 3 weeks",
	"up to 2026-03",
	"up to 3 months ago",
	"2026-01..2026-03",
	"2026-10..",
	"..2026-03",
	"between 2026-01 and 2026-03",
	"between 2026-01, 2026-03",
	// Months by name, as their chips say them, and cut short or with no year.
	"Jan 2026",
	"january 2026",
	"14 Mar 2026",
	"since Jan 2026",
	"up to Mar 2026",
	"Jan – Mar 2026",
	"14 Jan 2025 – 3 Mar 2026",
	"last month – today",
	">Jan 2026",
	"between 14 Jan 2025 and 3 Mar 2026",
	"march",
	"Jan –",
	"März 2026",
	// Near misses, plain misses, and dates cut short.
	"past 2024",
	"from 2024",
	"until 2024",
	"older than 3 months",
	"newer than 3 months",
	"in 2025",
	"lunch",
	"3",
	"before lunch",
	"over 3",
	"betw",
	"",
];
const DATE_FORMS = (d: string, pick: <T>(xs: readonly T[]) => T): string =>
	pick([
		`edited:${d}`,
		`created:${d}`,
		`date ${pick(["after", "before", "over", "since", "past", "from"])} ${d}`,
		`date<${d}`,
		`date>${d}`,
	]);
const SCOPES = [
	"in:atlas",
	"@cob",
	'in:"Amber Studio"',
	"research and development",
	"cobalt",
	"Cobalt",
	"atlas",
	"amber studio",
	"in:zzz",
	"@",
	"in:nebula",
	'"cobalt"',
];

const search = (next: () => number): string => {
	const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
	const parts: string[] = [];
	const n = 1 + Math.floor(next() * 9);
	for (let i = 0; i < n; i++) {
		const r = next();
		let p =
			r < 0.25
				? pick(WORDS)
				: r < 0.4
					? pick(JOINS)
					: r < 0.45
						? pick(PHRASES)
						: r < 0.62
							? pick(FILTERS)
							: r < 0.8
								? DATE_FORMS(pick(DATES), pick)
								: r < 0.9
									? pick(SCOPES)
									: pick(["(", ")"]);
		// Brackets glued to a word's edge now and then: `(#home`, `cobalt)`.
		if (next() < 0.1) p = `(${p}`;
		if (next() < 0.1) p = `${p})`;
		parts.push(p);
	}
	// A quote left open at the end, now and then.
	if (next() < 0.05) parts.push('"open quote');
	return parts.join(" ");
};

/** The reading with where things are left out: the same search written with other spaces reads to this. */
const shape = (text: string): unknown => {
	const r = readSearch(text, CTX);
	const plain = JSON.parse(
		JSON.stringify({ tokens: r.tokens, tree: r.tree, plan: hostPlan(r), say: readout(r) }, (k, v: unknown) =>
			k === "from" || k === "to" ? undefined : v,
		),
	) as unknown;
	return { plain, words: searchWords(r), sentence: sentence(r), suggest: r.suggest.length };
};

const COUNT = 1000;

describe("random searches from the grammar", () => {
	const next = rng(0x5eed);
	const searches = Array.from({ length: COUNT }, () => search(next));

	it("read the same every time", () => {
		const bad = searches.filter((s) => JSON.stringify(readSearch(s, CTX)) !== JSON.stringify(readSearch(s, CTX)));
		expect(bad).toEqual([]);
	});

	it("read the same once written again from their tokens", () => {
		const bad = searches.filter((s) => {
			const again = readSearch(s, CTX)
				.tokens.map((t) => s.slice(t.from, t.to))
				.join(" ");
			return JSON.stringify(shape(again)) !== JSON.stringify(shape(s));
		});
		expect(bad).toEqual([]);
	});

	it("read the same whatever spaces are between their words", () => {
		const spaces = rng(7);
		const bad = searches.filter((s) => {
			const again = tokenize(s)
				.map((t) => s.slice(t.from, t.to))
				.join(spaces() < 0.5 ? " " : spaces() < 0.5 ? "   " : " \t ");
			return JSON.stringify(shape(again)) !== JSON.stringify(shape(s));
		});
		expect(bad).toEqual([]);
	});

	it("read at every start, typed one letter at a time", () => {
		const bad: string[] = [];
		for (const s of searches) {
			try {
				for (let c = 0; c <= s.length; c++) {
					const typed = readSearch(s.slice(0, c), CTX, { from: c, to: c });
					hostPlan(typed);
					sentence(typed);
				}
			} catch (e) {
				bad.push(`${s}  (${String(e)})`);
			}
		}
		expect(bad).toEqual([]);
	});

	it("cover every part of the grammar", () => {
		const all = searches.join(" ");
		for (const want of ["edited:", "date<", "in:atlas", "(", "or", '"rock', "[status:", "links:[[", " – "])
			expect(all.includes(want), want).toBe(true);
	});
});

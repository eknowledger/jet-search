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
import { rng, search } from "./query-grammar";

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

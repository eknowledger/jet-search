/**
 * Full boolean search keeps the meaning of what was typed: random searches of words, tags and scopes joined by
 * and, or and brackets, against every way a note can hold those words, tags and scopes. A note the tree keeps is
 * a note the chips keep, and no other.
 */
import { describe, expect, it } from "vitest";
import { hostPlan, type HostQuery } from "../src/query/host-query";
import type { HostChoice } from "../src/query/normal";
import type { Node } from "../src/query/types";
import { read } from "./query-fixture";

/** What a note holds: words, tags and scope ids. */
type Note = ReadonlySet<string>;

const WORDS = ["kiosk", "walnut", "hazel"];
const TAGS = ["#home", "#cobalt"];
const SCOPES = ["in:atlas", "in:cobalt"];
const ATOMS = [...WORDS, ...TAGS, ...SCOPES];

const rng = (seed: number) => {
	let s = seed >>> 0;
	return (): number => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
};

/** A random expression: an atom, or two to three parts joined by and, or or a space, in brackets now and then. */
const expr = (next: () => number, depth: number): string => {
	if (depth <= 0 || next() < 0.35) return ATOMS[Math.floor(next() * ATOMS.length)] as string;
	const n = 2 + Math.floor(next() * 2);
	const parts = Array.from({ length: n }, () => expr(next, depth - 1));
	const join = (): string => [" or ", " and ", " "][Math.floor(next() * 3)] as string;
	const body = parts.reduce((a, b) => `${a}${join()}${b}`);
	return `(${body})`;
};

const holds = (note: Note, n: Node): boolean => {
	switch (n.t) {
		case "word":
			return note.has(n.text);
		case "piece":
			return n.read.t === "scope"
				? n.read.scopes.some((s) => note.has(`in:${s.id}`))
				: n.read.filter.kind === "tag" && note.has(`#${n.read.filter.tag}`);
		case "group":
			return holds(note, n.e);
		case "and":
			return n.all.every((x) => holds(note, x));
		case "or":
			return n.alts.some((x) => holds(note, x));
	}
};

const choiceHolds = (note: Note, c: HostChoice): boolean =>
	c.words.every((w) => note.has(w)) &&
	c.filters.every((f) => f.kind === "tag" && note.has(`#${f.tag}`)) &&
	c.scopes.every((s) => s.some((x) => note.has(`in:${x.id}`)));

const planHolds = (note: Note, q: HostQuery): boolean =>
	q.text
		.split(/\s+/u)
		.filter(Boolean)
		.every((w) => note.has(w)) &&
	q.filters.every((f) => f.kind === "tag" && note.has(`#${f.tag}`)) &&
	(q.scopes.length === 0 ||
		(q.scopeAll ? q.scopes.every : q.scopes.some).call(q.scopes, (s: readonly { id: string }[]) =>
			s.some((x) => note.has(`in:${x.id}`)),
		)) &&
	q.chips.every((chip) => chip.some((c) => choiceHolds(note, c)));

/** Every note there can be: each subset of the atoms. */
const NOTES: Note[] = Array.from(
	{ length: 2 ** ATOMS.length },
	(_, m) => new Set(ATOMS.filter((_, i) => (m >> i) & 1)),
);

describe("full boolean search keeps the meaning", () => {
	const next = rng(0xb001);
	const searches = Array.from({ length: 400 }, () => expr(next, 4));

	it("keeps the notes the tree keeps, and no other, or says it is too large", () => {
		const bad: string[] = [];
		let ran = 0;
		for (const s of searches) {
			const r = read(s);
			const p = hostPlan(r);
			if (p.t === "too-many") continue;
			if (p.t !== "query" || !r.tree) {
				bad.push(`${s}: ${p.t}`);
				continue;
			}
			ran++;
			const tree = r.tree;
			const wrong = NOTES.find((note) => holds(note, tree) !== planHolds(note, p.query));
			if (wrong) bad.push(`${s}: differs for ${[...wrong].join(" ")}`);
		}
		expect(bad).toEqual([]);
		expect(ran).toBeGreaterThan(300);
	});
});

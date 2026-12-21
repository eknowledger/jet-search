/**
 * The tree as today's search takes it, pure: the words to rank by (as text, for `parseQuery`), the scopes and how
 * they join, the filters, and an and of either-or chips whose every choice is a word, a phrase, words that must all
 * be there, or one filter. A tree that does not fit that shape (a choice that mixes words and filters, an or inside
 * a choice, a scope inside a choice) is said to need full boolean search, and is never run as something else.
 */
import { parseQuery, withEither, type ChoiceIn } from "../engine/query";
import type { Choice, Filter } from "../filters/filter";
import type { ScopeName } from "./scopes";
import type { Node, Read } from "./types";

export type HostQuery = {
	/** The words to rank by, and the left-out words, as typed and in order; a space after them once finished. */
	text: string;
	/** Each scope piece's scopes (several when scopes share a name). */
	scopes: Array<readonly ScopeName[]>;
	/** A note must be in every scope, not any. */
	scopeAll: boolean;
	/** The filters, and the either-or chips, all of which a note must pass. */
	filters: Filter[];
};

/**
 * Why the search needs full boolean search: a choice with words and a filter, two filters, or a phrase and words
 * (`mixed choice`); an or inside a choice (`nested`); a scope, a left-out word or Title only as part of a choice;
 * scopes in more than one group (`several scope groups`: some any, some all, or two groups of any).
 */
export type BooleanWhy =
	| "mixed choice"
	| "nested"
	| "scope in a choice"
	| "left-out word in a choice"
	| "title in a choice"
	| "several scope groups";

export type HostPlan =
	| { t: "query"; query: HostQuery }
	| { t: "boolean"; why: BooleanWhy }
	/** A finished miss: nothing is searched until it is fixed. */
	| { t: "miss" }
	/** More words and choices than the engine's either-or search holds. */
	| { t: "too-many" };

/** A choice cannot be one of today's: why. */
type Cannot = { why: BooleanWhy };
const cannot = (why: BooleanWhy): Cannot => ({ why });

type ScopePart = { one: readonly ScopeName[] } | { any: Array<readonly ScopeName[]> };

const scopesOf = (n: Node): readonly ScopeName[] | null =>
	n.t === "piece" && n.read.t === "scope" ? n.read.scopes : null;

/** An or's alternatives with brackets around an or taken off: `a or (b or c)` is three choices. */
const altsOf = (alts: readonly Node[], out: Node[] = []): Node[] => {
	for (const a of alts) {
		let x = a;
		while (x.t === "group") x = x.e;
		if (x.t === "or" && !x.scopes) altsOf(x.alts, out);
		else out.push(x);
	}
	return out;
};

/** An and's parts with brackets around an and taken off. */
const partsOf = (all: readonly Node[], out: Node[] = []): Node[] => {
	for (const a of all) {
		let x = a;
		while (x.t === "group") x = x.e;
		if (x.t === "and") partsOf(x.all, out);
		else out.push(x);
	}
	return out;
};

const choiceOf = (alt: Node): Choice | Cannot => {
	switch (alt.t) {
		case "word":
			return alt.text.startsWith("-") ? cannot("left-out word in a choice") : { text: alt.text };
		case "piece":
			if (alt.read.t === "scope") return cannot("scope in a choice");
			return alt.read.filter.kind === "title" ? cannot("title in a choice") : { filter: alt.read.filter };
		case "and": {
			const words: string[] = [];
			for (const p of partsOf(alt.all)) {
				if (p.t === "or") return cannot(p.scopes ? "scope in a choice" : "nested");
				if (p.t === "piece" && p.read.t === "scope") return cannot("scope in a choice");
				if (p.t === "word" && p.text.startsWith("-")) return cannot("left-out word in a choice");
				// Words that must all be there; a phrase among them, or a filter, is more than one choice holds.
				if (p.t !== "word" || p.text.startsWith('"')) return cannot("mixed choice");
				words.push(p.text);
			}
			return { text: words.join(" ") };
		}
		case "or":
			return cannot(alt.scopes ? "scope in a choice" : "nested");
		case "group":
			return choiceOf(alt.e);
	}
};

/** Whether the engine takes every choice of the chips: it holds so many words and choices, and no more. */
const fits = (text: string, chips: ReadonlyArray<readonly Choice[]>): boolean => {
	let sets = 0;
	let wanted = 0;
	const wire: ChoiceIn[][] = chips.map((chip) =>
		chip.map((c): ChoiceIn => {
			if ("filter" in c) {
				wanted++;
				return { set: sets++ };
			}
			if (parseQuery(`${c.text} `).words.length) wanted++;
			return { text: c.text };
		}),
	);
	const q = withEither(parseQuery(text), wire);
	const got = q.either?.chips.reduce((n, c) => n + c.length, 0) ?? 0;
	return got >= wanted;
};

export const hostPlan = (r: Read): HostPlan => {
	if (r.misses) return { t: "miss" };
	const spans: Array<{ from: number; to: number }> = [];
	const must: string[] = [];
	const filters: Filter[] = [];
	const chips: Choice[][] = [];
	const scopes: ScopePart[] = [];

	/** Takes the node's words, filters, scopes and chips; why not, when today's search cannot run it. */
	const collect = (n: Node, inGroup: boolean): BooleanWhy | null => {
		switch (n.t) {
			case "word":
				// A left-out word keeps a note out wherever it is in an and: it goes with the words.
				if (!inGroup || n.text.startsWith("-")) spans.push(n);
				else if (n.text.startsWith('"')) chips.push([{ text: n.text }]);
				else must.push(n.text);
				return null;
			case "piece":
				if (n.read.t === "scope") scopes.push({ one: n.read.scopes });
				else filters.push(n.read.filter);
				return null;
			case "group":
				return collect(n.e, true);
			case "and":
				for (const x of n.all) {
					const why = collect(x, inGroup);
					if (why) return why;
				}
				return null;
			case "or": {
				const alts = altsOf(n.alts);
				const all = alts.map(scopesOf);
				if (n.scopes || all.every(Boolean)) {
					scopes.push({ any: all.filter((s): s is readonly ScopeName[] => !!s) });
					return null;
				}
				const choices: Choice[] = [];
				for (const a of alts) {
					const c = choiceOf(a);
					if ("why" in c) return c.why;
					choices.push(c);
				}
				chips.push(choices);
				return null;
			}
		}
	};

	const why = r.tree ? collect(r.tree, false) : null;
	if (why) return { t: "boolean", why };
	if (must.length) chips.push([{ text: must.join(" ") }]);

	// Scopes all side by side, each on its own (all of them), or one choice of several (any of them).
	const ones = scopes.flatMap((s) => ("one" in s ? [s.one] : []));
	const first = scopes[0];
	if (ones.length < scopes.length && scopes.length > 1) return { t: "boolean", why: "several scope groups" };
	const scopeList = first && "any" in first ? first.any : ones;
	const scopeAll = ones.length > 1;

	spans.sort((a, b) => a.from - b.from);
	let text = spans.map((s) => r.text.slice(s.from, s.to)).join(" ");
	const last = r.tokens.at(-1);
	// The last word is still being typed (read as the start of longer words) only when it ends the text.
	const typing = !!last && last.t === "word" && last.to === r.text.length && spans.at(-1)?.from === last.from;
	if (text && !typing) text += " ";
	if (chips.length && !fits(text, chips)) return { t: "too-many" };
	for (const choices of chips) filters.push({ kind: "either", choices });
	return { t: "query", query: { text, scopes: scopeList, scopeAll, filters } };
};

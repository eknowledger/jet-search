/**
 * The tree as the search takes it, pure: the words to rank by (as text, for `parseQuery`), the scopes and how they
 * join, the filters, and an and of either-or chips whose every choice is words that must all be there and the
 * filters and scopes that keep its notes (`normal.ts`). A search with no `or` and no brackets is read as before
 * them. A left-out word or Title only as part of a choice is said not to run, and so is a search with more words
 * and choices than the engine holds: it is never run as something else.
 */
import { EITHER_MAX, parseQuery, withEither, type ChoiceIn } from "../engine/query";
import type { Choice, Filter } from "../filters/filter";
import { type Chip, type HostChoice, normal, notesOnly, type Unsupported } from "./normal";
import type { ScopeName } from "./scopes";
import type { Node, Read } from "./types";

export type HostQuery = {
	/** The words to rank by, and the left-out words, as typed and in order; a space after them once finished. */
	text: string;
	/** Each scope piece's scopes (several when scopes share a name). */
	scopes: Array<readonly ScopeName[]>;
	/** A note must be in every scope, not any (a shared name among them is a chip of its own, any of its scopes). */
	scopeAll: boolean;
	/** The filters, all of which a note must pass. */
	filters: Filter[];
	/** The either-or chips, all of which a note must hold, each by any of its choices. */
	chips: Chip[];
};

export type HostPlan =
	| { t: "query"; query: HostQuery }
	| { t: "unsupported"; why: Unsupported }
	/** More words and choices than the engine's either-or search holds. */
	| { t: "too-many" };

type ScopePart = { one: readonly ScopeName[] } | { any: Array<readonly ScopeName[]> };

/** A choice of scopes alone, each piece's scopes: a scope piece, or scopes side by side merged into one. */
const scopesOf = (n: Node): Array<readonly ScopeName[]> | null => {
	if (n.t === "piece") return n.read.t === "scope" ? [n.read.scopes] : null;
	if (n.t !== "or" || !n.scopes) return null;
	const out: Array<readonly ScopeName[]> = [];
	for (const a of n.alts) {
		const s = scopesOf(a);
		if (!s) return null;
		out.push(...s);
	}
	return out;
};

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

/**
 * A chip with a choice that reads as no word (`&`, a letter alone) and keeps no notes holds for every note, as such
 * a word asks nothing at the top: the chip is left out.
 */
const always = (chip: Chip): boolean =>
	chip.some((c) => !c.filters.length && !c.scopes.length && !parseQuery(`${c.words.join(" ")} `).words.length);

/**
 * Whether the engine takes every choice of the chips: it holds so many words and choices, and no more. A word of
 * a chip that is a ranked word too takes a bit as well. Chips of notes alone are not the engine's.
 */
const fits = (text: string, chips: readonly Chip[]): boolean => {
	let sets = 0;
	let wanted = 0;
	const wire: ChoiceIn[][] = chips
		.filter((chip) => !notesOnly(chip))
		.map((chip) =>
			chip.map((c): ChoiceIn => {
				const words = c.words.join(" ");
				const set = c.filters.length || c.scopes.length ? sets++ : undefined;
				if (set !== undefined || parseQuery(`${words} `).words.length) wanted++;
				return { ...(words ? { text: words } : {}), ...(set === undefined ? {} : { set }) };
			}),
		);
	if (!wire.length) return true;
	const kept = withEither(parseQuery(text), wire).either?.chips ?? [];
	const got = kept.reduce((n, c) => n + c.length, 0);
	const bits = new Set(kept.flatMap((chip) => chip.flatMap((c) => c.words))).size;
	return got >= wanted && bits <= EITHER_MAX;
};

export const hostPlan = (r: Read): HostPlan => {
	const spans: Array<{ text: string; from: number }> = [];
	const must: string[] = [];
	const filters: Filter[] = [];
	const chips: Chip[] = [];
	const scopes: ScopePart[] = [];
	const word = (w: string): Chip => [{ words: [w], filters: [], scopes: [] }];

	/** Takes the node's words, filters, scopes and chips; why not, when the search cannot run it. */
	const collect = (n: Node, inGroup: boolean): Exclude<HostPlan, { t: "query" }> | null => {
		switch (n.t) {
			case "word":
				// A left-out word keeps a note out wherever it is in an and: it goes with the words.
				if (!inGroup || n.text.startsWith("-")) spans.push(n);
				else if (n.text.startsWith('"')) chips.push(word(n.text));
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
					const stop = collect(x, inGroup);
					if (stop) return stop;
				}
				return null;
			case "or": {
				const all = altsOf(n.alts).map(scopesOf);
				if (all.every(Boolean)) {
					scopes.push({ any: all.flatMap((s) => s ?? []) });
					return null;
				}
				const o = normal(n);
				if ("why" in o) return { t: "unsupported", why: o.why };
				if ("tooMany" in o) return { t: "too-many" };
				chips.push(...o.chips.filter((chip) => !always(chip)));
				return null;
			}
		}
	};

	const stop = r.tree ? collect(r.tree, false) : null;
	if (stop) return stop;
	if (must.length) chips.push([{ words: must, filters: [], scopes: [] }]);

	// Scopes all side by side, each on its own (all of them), or one choice of several (any of them). Several
	// groups: each scope on its own is kept as before, and each group of any is a chip of its scopes.
	let ones = scopes.flatMap((s) => ("one" in s ? [s.one] : []));
	const anys = scopes.flatMap((s) => ("any" in s ? [s.any] : []));
	const today = anys.length === 0 || (anys.length === 1 && scopes.length === 1);
	// Each in all of them: a piece that names several scopes (they share its name) is any of those, a chip of its
	// own, so the scopes all of which a note must be in are each one scope; the search is still in all of them.
	const scopeAll = ones.length > 1;
	if (scopeAll) {
		for (const one of ones) if (one.length > 1) chips.push([{ words: [], filters: [], scopes: [one] }]);
		ones = ones.filter((one) => one.length === 1);
	}
	const scopeList = today && anys[0] ? anys[0] : ones;
	if (!today) for (const any of anys) chips.push(any.map((s) => ({ words: [], filters: [], scopes: [s] })));

	spans.sort((a, b) => a.from - b.from);
	let text = spans.map((s) => s.text).join(" ");
	const last = r.tokens.at(-1);
	// The last word is still being typed (read as the start of longer words) only when it ends the text; so is a
	// scope's name being typed there, searched as its words.
	const typing =
		!!last &&
		(last.t === "word" || (last.t === "piece" && !last.finished)) &&
		last.to === r.text.length &&
		spans.at(-1)?.from === last.from;
	if (text && !typing) text += " ";
	if (chips.length && !fits(text, chips)) return { t: "too-many" };
	return { t: "query", query: { text, scopes: scopeList, scopeAll, filters, chips } };
};

/** A scope piece as a filter of a choice: the notes in any of its scopes (several share its name). */
const scopeFilter = (s: readonly ScopeName[]): Filter => ({
	kind: "scope",
	ids: s.map((x) => x.id),
	name: s[0]?.name ?? "",
});

const choiceOf = (c: HostChoice): Choice => {
	const words = c.words.join(" ");
	const fs = [...c.filters, ...c.scopes.map(scopeFilter)];
	const [only, ...more] = fs;
	if (!only) return { text: words };
	if (!words && !more.length) return { filter: only };
	return { all: fs, ...(words ? { words } : {}) };
};

/**
 * A chip as the host's either-or filter takes it: a choice of words, of one filter, or of filters with words; a
 * scope among a choice's filters as a filter of its own kind.
 */
export const eitherOf = (chip: Chip): Filter => ({ kind: "either", choices: chip.map(choiceOf) });

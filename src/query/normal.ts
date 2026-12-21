/**
 * An `or` of the tree as either-or chips, pure: an and of chips, each held by any of its choices, each choice the
 * words that must all be in the note and the filters and scopes that keep its notes (worked out by the window). An
 * and inside a choice makes one choice of its parts; an or of scopes alone is one scope, any of them. An or inside a
 * choice is spread over the choices around it, the way that makes fewer of them: into one chip
 * (`x or (a (b or c))` is x, a b or a c) or into a chip for each way (`x or ((a or b) (c or d))` is x or a or b, and
 * x or c or d). Both counts are worked out before anything is made, and a spread past the engine's limit stops
 * there, so a search can never grow past what the engine holds. A left-out word, or Title only, as part of a
 * choice is not run.
 */
import { EITHER_MAX } from "../engine/query";
import type { Filter } from "../filters/filter";
import type { ScopeName } from "./scopes";
import type { Node } from "./types";

/** One choice: words as typed (a quoted phrase with its quotes), and the filters and scopes it keeps notes by. */
export type HostChoice = { words: string[]; filters: Filter[]; scopes: Array<readonly ScopeName[]> };
export type Chip = HostChoice[];

/** A chip of filters and scopes alone: the window works its notes out, and the engine never sees it. */
export const notesOnly = (chip: Chip): boolean => chip.every((c) => !c.words.length);

/** What full boolean search does not run: `(a or -b)` and `title:only or #home`. */
export type Unsupported = "left-out word in a choice" | "title in a choice";

export type Normal = { chips: Chip[] } | { why: Unsupported } | { tooMany: true };

type Out = Chip[] | { why: Unsupported } | { tooMany: true };

const done = (o: Out): o is { why: Unsupported } | { tooMany: true } => !Array.isArray(o);

const merge = (a: HostChoice, b: HostChoice): HostChoice => ({
	words: [...a.words, ...b.words],
	filters: [...a.filters, ...b.filters],
	scopes: [...a.scopes, ...b.scopes],
});

/** A product or sum kept just past the limit, so a count of thousands of choices never grows further. */
const CAP = EITHER_MAX + 1;
const mul = (a: number, b: number): number => Math.min(CAP, a * b);
const add = (a: number, b: number): number => Math.min(CAP, a + b);

/** The node with brackets around it taken off. */
const bare = (n: Node): Node => (n.t === "group" ? bare(n.e) : n);

/** An or's alternatives with brackets around an or taken off: `a or (b or c)` is three. */
const altsOf = (alts: readonly Node[], out: Node[] = []): Node[] => {
	for (const a of alts) {
		const x = bare(a);
		if (x.t === "or" && !x.scopes) altsOf(x.alts, out);
		else out.push(x);
	}
	return out;
};

/** The scopes of an or of scopes alone, once each: one choice, in any of them. */
const scopeUnion = (n: Extract<Node, { t: "or" }>): ScopeName[] | null => {
	const out: ScopeName[] = [];
	for (const a of altsOf(n.alts)) {
		if (a.t === "or" && a.scopes) {
			const inner = scopeUnion(a);
			if (!inner) return null;
			for (const s of inner) if (!out.includes(s)) out.push(s);
			continue;
		}
		if (a.t !== "piece" || a.read.t !== "scope") return null;
		for (const s of a.read.scopes) if (!out.includes(s)) out.push(s);
	}
	return out;
};

const one = (c: HostChoice): Chip[] => [[c]];

const norm = (n: Node): Out => {
	switch (n.t) {
		case "word":
			// A lone `-` is a left-out word not typed yet, no word at all.
			if (n.text.length > 1 && n.text.startsWith("-")) return { why: "left-out word in a choice" };
			return one({ words: [n.text], filters: [], scopes: [] });
		case "piece":
			if (n.read.t === "scope") return one({ words: [], filters: [], scopes: [n.read.scopes] });
			if (n.read.filter.kind === "title") return { why: "title in a choice" };
			return one({ words: [], filters: [n.read.filter], scopes: [] });
		case "group":
			return norm(n.e);
		case "and": {
			// Chips of one choice are one choice together; the others stay chips of their own.
			let unit: HostChoice | null = null;
			const rest: Chip[] = [];
			for (const part of n.all) {
				const o = norm(part);
				if (done(o)) return o;
				for (const chip of o) {
					if (chip.length === 1) unit = unit ? merge(unit, chip[0] as HostChoice) : (chip[0] as HostChoice);
					else rest.push(chip);
				}
			}
			return unit ? [[unit], ...rest] : rest;
		}
		case "or":
			return spread(n);
	}
};

/** Each way of taking one choice from every chip, as one choice. */
const product = (chips: readonly Chip[]): Chip => {
	let ways: Chip = [{ words: [], filters: [], scopes: [] }];
	for (const chip of chips) ways = ways.flatMap((w) => chip.map((c) => merge(w, c)));
	return ways;
};

/** Each way of taking one chip from every alternative, as one chip of all their choices. */
const crossed = (alts: ReadonlyArray<readonly Chip[]>): Chip[] => {
	let ways: Chip[] = [[]];
	for (const chips of alts) ways = ways.flatMap((w) => chips.map((c) => [...w, ...c]));
	return ways;
};

const spread = (n: Extract<Node, { t: "or" }>): Out => {
	const union = scopeUnion(n);
	if (union) return one({ words: [], filters: [], scopes: [union] });
	const alts: Chip[][] = [];
	for (const a of altsOf(n.alts)) {
		const o = norm(a);
		if (done(o)) return o;
		alts.push(o);
	}
	if (alts.every((chips) => chips.length === 1)) return [alts.flatMap((chips) => chips[0] as Chip)];
	// Into one chip: each alternative's chips multiplied out. Into a chip per way: each way holds a chip of every
	// alternative, so every alternative's choices are there once for each way of the others.
	let into = 0;
	let ways = 1;
	for (const chips of alts) {
		into = add(
			into,
			chips.reduce((p, c) => mul(p, c.length), 1),
		);
		ways = mul(ways, chips.length);
	}
	let apart = 0;
	for (const chips of alts) {
		const size = chips.reduce((s, c) => add(s, c.length), 0);
		apart = add(apart, mul(size, Math.max(1, Math.floor(ways / chips.length))));
	}
	if (ways >= CAP) apart = CAP;
	if (Math.min(into, apart) > EITHER_MAX) return { tooMany: true };
	return into <= apart
		? [alts.flatMap((chips) => (chips.length === 1 ? (chips[0] as Chip) : product(chips)))]
		: crossed(alts);
};

/** An or of the tree as chips, or why it is not run. */
export const normal = (n: Extract<Node, { t: "or" }>): Normal => {
	const o = spread(n);
	return Array.isArray(o) ? { chips: o } : o;
};

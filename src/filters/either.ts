/**
 * Either-or chips, as typed, pure. `or` between two terms of the box (a word, a quoted phrase, a filter piece)
 * makes an offer: ⇥ turns the terms into one chip, any of whose choices a note may have. Without ⇥ nothing
 * changes and `or` is a word. Case never decides: `or`, `OR` and `Or` read the same. Two scope names joined by a
 * word (`Health or Half Marathon`) are the scopes' offer, not this one: none of their words is a choice.
 */
import { type Choice, choiceFilters, choiceWords, type Filter, type Found, sameFilter } from "./filter";
import { fold } from "../scopes/names";

/** A run of terms with `or` between them: where it is in the text, its choices, and its filter pieces. */
export type OrGroup = { from: number; to: number; choices: Choice[]; pieces: Found[] };

/**
 * What the text offers: its groups, and the words after a leading `or` that join the last chip (`extend`, the
 * chip's own choices not among them). `tints`: where each `or` of them is, to show it as an operator.
 */
export type OrOffer = { groups: OrGroup[]; extend?: OrGroup; tints: Array<[number, number]> };

type Term =
	| { kind: "or"; from: number; to: number }
	| { kind: "term"; from: number; to: number; choice: Choice; piece?: Found }
	/** Not a choice: a left-out word, an unclosed quote. */
	| { kind: "other"; from: number; to: number };

/** Where two scope names joined by a word are in the text, from the first name's start to the second's end. */
export type NamePair = readonly [from: number, to: number];

/** The text's pieces in order: filters where `found` has them, quoted phrases, then words; `names` as one. */
const termsOf = (text: string, found: readonly Found[], names?: NamePair): Term[] => {
	const out: Term[] = [];
	const starts = new Map(found.map((f) => [f.from, f]));
	let i = 0;
	while (i < text.length) {
		if (/\s/u.test(text[i] ?? "")) {
			i++;
			continue;
		}
		if (names && i === names[0]) {
			out.push({ kind: "other", from: names[0], to: names[1] });
			i = names[1];
			continue;
		}
		const piece = starts.get(i);
		if (piece) {
			out.push({ kind: "term", from: piece.from, to: piece.to, choice: { filter: piece.filter }, piece });
			i = piece.to;
			continue;
		}
		if (text[i] === '"') {
			const end = text.indexOf('"', i + 1);
			if (end < 0) {
				out.push({ kind: "other", from: i, to: text.length });
				break;
			}
			const inner = text.slice(i + 1, end).trim();
			out.push(
				inner
					? { kind: "term", from: i, to: end + 1, choice: { text: text.slice(i, end + 1) } }
					: { kind: "other", from: i, to: end + 1 },
			);
			i = end + 1;
			continue;
		}
		let j = i;
		while (j < text.length && !/\s/u.test(text[j] ?? "") && text[j] !== '"') j++;
		const word = text.slice(i, j);
		if (word.toLowerCase() === "or") out.push({ kind: "or", from: i, to: j });
		// A left-out word, a scope's form, or no word at all (`???`) is no choice.
		else if (word.startsWith("-") || word.startsWith("@") || /^in:/iu.test(word) || !/[\p{L}\p{N}]/u.test(word))
			out.push({ kind: "other", from: i, to: j });
		else out.push({ kind: "term", from: i, to: j, choice: { text: word } });
		i = j;
	}
	return out;
};

const key = (c: Choice): string =>
	"text" in c
		? `t${fold(c.text.replace(/"/g, ""))}`
		: "all" in c
			? `a${JSON.stringify(c)}`
			: `f${JSON.stringify(c.filter)}`;

/** The choices once each, in order. */
const distinct = (choices: readonly Choice[]): Choice[] => {
	const seen = new Set<string>();
	return choices.filter((c) => {
		const k = key(c);
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
};

/** A chip's choices: an either-or chip's own, or a plain filter chip as one choice. */
const chipChoices = (f: Filter): Choice[] => (f.kind === "either" ? f.choices : [{ filter: f }]);

/**
 * The text's either-or groups. `last`: the last chip in the box, which a leading `or` (`or tax`) adds to: an
 * either-or chip gets more choices, a filter chip becomes the first choice of one. `names`: two scope names
 * joined by a word, which ⇥ makes scope chips; they are no choice, and no `or` joins them to a word beside them.
 */
export const findOr = (
	text: string,
	found: readonly Found[],
	last: Filter | null = null,
	names?: NamePair,
): OrOffer | null => {
	const terms = termsOf(text, found, names);
	const groups: OrGroup[] = [];
	const tints: Array<[number, number]> = [];
	let extend: OrGroup | undefined;
	let i = 0;
	// After a chip that can take more: the text starts with or.
	const canExtend = !!last && last.kind !== "title";
	if (canExtend && terms[0]?.kind === "or") {
		const run = orRun(terms, 0);
		const have = new Set(chipChoices(last).map(key));
		const fresh = distinct(run.choices).filter((c) => !have.has(key(c)));
		if (run.choices.length && fresh.length) {
			extend = { from: run.from, to: run.to, choices: fresh, pieces: run.pieces };
			tints.push(...run.ors);
			i = run.next;
		}
	}
	for (; i < terms.length; i++) {
		const t = terms[i] as Term;
		if (t.kind !== "term" || terms[i + 1]?.kind !== "or") continue;
		const run = orRun(terms, i + 1);
		if (!run.choices.length) continue;
		const choices = distinct([t.choice, ...run.choices]);
		if (choices.length < 2) {
			i = run.next - 1;
			continue;
		}
		groups.push({
			from: t.from,
			to: run.to,
			choices,
			pieces: [...(t.piece ? [t.piece] : []), ...run.pieces],
		});
		tints.push(...run.ors);
		i = run.next - 1;
	}
	return groups.length || extend ? { groups, ...(extend ? { extend } : {}), tints } : null;
};

/** From an `or` at `at`: the terms joined by it (`or` doubled counts once), and where the run ends. */
const orRun = (
	terms: readonly Term[],
	at: number,
): {
	choices: Choice[];
	pieces: Found[];
	ors: Array<[number, number]>;
	from: number;
	to: number;
	next: number;
} => {
	const choices: Choice[] = [];
	const pieces: Found[] = [];
	const ors: Array<[number, number]> = [];
	const from = terms[at]?.from ?? 0;
	let to = from;
	let k = at;
	while (terms[k]?.kind === "or") {
		const pending: Array<[number, number]> = [];
		while (terms[k]?.kind === "or") {
			const o = terms[k] as Term;
			pending.push([o.from, o.to]);
			k++;
		}
		const t = terms[k];
		// Nothing after or (yet), or no term: no choice, and no tint.
		if (t?.kind !== "term") break;
		ors.push(...pending);
		choices.push(t.choice);
		if (t.piece) pieces.push(t.piece);
		to = t.to;
		k++;
	}
	return { choices, pieces, ors, from, to, next: k };
};

/** An either-or chip. */
export type EitherChip = Extract<Filter, { kind: "either" }>;

/** Whether a chip narrows the search as a filter does: any filter, or an either-or chip of filters only. */
export const narrows = (f: Filter): boolean => f.kind !== "either" || f.choices.every((c) => !choiceWords(c));

/** An either-or chip with a word among its choices: the index answers it, so it cannot narrow the search first. */
export const hasWords = (f: Filter): f is EitherChip => f.kind === "either" && f.choices.some((c) => !!choiceWords(c));

/**
 * The either-or chips among the filters as the notes worker takes them: each choice as typed, or its filter's
 * notes (the worker keeps them to the scope and the other filters, as it does every note).
 */
/** The notes in every set, the smallest walked. */
const allOf = (sets: ReadonlyArray<ReadonlySet<string>>): ReadonlySet<string> => {
	if (sets.length === 1) return sets[0] as ReadonlySet<string>;
	const [small, ...rest] = [...sets].sort((a, b) => a.size - b.size);
	const out = new Set<string>();
	for (const p of small ?? []) if (rest.every((r) => r.has(p))) out.add(p);
	return out;
};

export const wireChips = (
	filters: readonly Filter[],
	notes: (f: Filter) => ReadonlySet<string>,
): Array<Array<{ text?: string; paths?: string[] }>> =>
	filters.flatMap((f) =>
		f.kind === "either"
			? [
					f.choices.map((c) => {
						const words = choiceWords(c);
						const fs = choiceFilters(c);
						return {
							...(words ? { text: words } : {}),
							...(fs.length ? { paths: [...allOf(fs.map(notes))] } : {}),
						};
					}),
				]
			: [],
	);

/** The words of a chip's choices, as plain text (search by meaning reads them so). */
export const chipWords = (chips: readonly Filter[]): string =>
	chips.flatMap((f) => (f.kind === "either" ? f.choices.map(choiceWords).filter(Boolean) : [])).join(" ");

/**
 * Chips written as a remembered search writes them, `(a or b)`, taken out of the text: a recent search
 * chosen again gets its chips back. `find` reads the filters inside.
 */
export const chipsIn = (text: string, find: (text: string) => Found[]): { chips: Filter[]; text: string } => {
	const chips: Filter[] = [];
	const rest = text.replace(/(^|\s)\(([^()]+)\)(?=\s|$)/gu, (all, lead: string, inner: string) => {
		const o = findOr(inner, find(inner));
		const g = o?.groups.length === 1 ? o.groups[0] : undefined;
		// The whole inside is one group, or it is not a chip.
		if (!g || inner.slice(0, g.from).trim() || inner.slice(g.to).trim()) return all;
		const chip: Filter = { kind: "either", choices: g.choices };
		if (!chips.some((c) => sameFilter(c, chip))) chips.push(chip);
		return lead;
	});
	return { chips, text: rest.replace(/\s+/gu, " ").trim() };
};

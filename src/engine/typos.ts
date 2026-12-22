/**
 * Typo search over a sorted word list: a bounded Damerau (optimal string
 * alignment) edit distance walked over the sorted terms. Neighbouring terms share their DP rows for
 * a common prefix; a row whose minimum is over budget skips every term with that prefix; the first
 * letter must match, or (a word that found nothing at all) must not. Also finds fuzzy prefixes: terms
 * whose beginning is within the budget of the typed word (for the word being typed).
 */
import { arabicBare, noTypos } from "./analyzer";
import type { SortedTerms } from "./terms";

export type TypoMatch = { index: number; edits: number; prefix: boolean };

/** Arabic and Hebrew letters: words built on short roots, written mostly without vowels. */
const ROOTED = /[\u0590-\u05ff\u0600-\u06ff]/u;
const MARK = /\p{M}/u;
/** Arabic and Hebrew in any of their blocks (Persian and Urdu letters too). */
const ROOT_SCRIPTS = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;

/**
 * Edits allowed for a typed word: none under 4 letters, 1 for 4–8, 2 for 9 or more. An Arabic word counts
 * without its article (ال is not part of the word), and Arabic and Hebrew want a letter more: a word of
 * three or four root letters with one changed is another real word (الهام, الحامض; حامد, حامض), not a typo.
 */
export const typoBudget = (word: string): number => {
	// A word with an apostrophe or a figure (c'est, 19:30) is typed as written: c'est is not chest.
	if (/['.,:/\u2013]/u.test(word)) return 0;
	// Letters, not vowel signs (कमरा is three letters and a sign: a typo of it is another word).
	let n = [...(arabicBare(word) ?? word)].filter((c) => !MARK.test(c)).length;
	if (ROOTED.test(word)) n--;
	return n < 4 ? 0 : n <= 8 ? 1 : 2;
};

/**
 * Whether a word that finds nothing may be tried with another first letter: not in the scripts whose typos
 * are never tried, nor in Arabic and Hebrew, where a short root word with its first letter changed is another
 * real word. The budget is the word's usual one (`typoBudget`).
 */
export const firstLetterTypos = (word: string): boolean =>
	!noTypos(word) && !ROOT_SCRIPTS.test(word) && !/\p{N}/u.test(word) && typoBudget(word) > 0;

/** The first index in `terms` (sorted) whose term is ≥ `key`. */
export const lowerBound = (terms: readonly string[], key: string, lo = 0, hi = terms.length): number => {
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if ((terms[mid] as string) < key) lo = mid + 1;
		else hi = mid;
	}
	return lo;
};

/** The range [from, to) of sorted `terms` that start with `prefix`. */
export const prefixRange = (terms: SortedTerms, prefix: string): [number, number] => {
	const from = terms.lowerBound(prefix);
	return [from, terms.lowerBound(`${prefix}\uffff`, from)];
};

/**
 * Terms within `budget` edits of `word` (excluding the word itself), and, when `fuzzyPrefix`, terms
 * that start with something within `prefixBudget` edits of `word`. The same first letter, or with
 * `firstLetter: "other"` every term but those (the first letter's edit is one of the budget's).
 * Strings are compared by UTF-16 code unit, as the sorted order is.
 */
export const typoMatches = (
	terms: SortedTerms,
	word: string,
	budget: number,
	opts: { fuzzyPrefix?: boolean; prefixBudget?: number; limit?: number; firstLetter?: "same" | "other" } = {},
): TypoMatch[] => {
	const out: TypoMatch[] = [];
	const m = word.length;
	if (!m) return out;
	const pBudget = opts.fuzzyPrefix ? Math.min(opts.prefixBudget ?? 1, budget || 1) : -1;
	const maxBudget = Math.max(budget, pBudget);
	if (maxBudget <= 0) return out;
	const limit = opts.limit ?? 500;
	// Another first letter: every term outside the range the walk with it fixed reads (by code unit, as that does).
	const other = opts.firstLetter === "other";
	const [from, to] = prefixRange(terms, word[0] as string);
	const ranges: Array<[number, number]> = other
		? [
				[0, from],
				[to, terms.size],
			]
		: [[from, to]];
	// A term's code units past this many are never read: row r + 1 is at least r + 1 - m everywhere, so by
	// row m + maxBudget + 1 every value is over budget and the walk has left the term.
	const reach = m + maxBudget + 1;
	// The current term's first code units, and the previous term's (or the prefix it was cut at).
	let term = new Uint16Array(reach);
	let prev = new Uint16Array(reach);
	let prevLen = 0;
	// rows[r] = distance between the term's first r letters and each prefix of the word.
	const rows: Int32Array[] = [Int32Array.from({ length: m + 1 }, (_, j) => j)];
	// Rows depend only on the term's letters, so they are shared across the ranges too.
	for (const [lo, hi] of ranges)
		for (let i = lo; i < hi && out.length < limit; i++) {
			const len = terms.units(i, term);
			// Rows already computed for the common prefix with the previous term are reused.
			let c = 0;
			const lim = Math.min(prevLen, len, reach);
			while (c < lim && prev[c] === term[c]) c++;
			let r = Math.min(c, rows.length - 1);
			let pruned = false;
			let prefixHit = -1;
			// A fuzzy prefix found at a depth the previous term shares still holds for this one.
			for (let k = 1; k <= r && pBudget >= 0; k++)
				if (((rows[k] as Int32Array)[m] as number) <= pBudget) {
					prefixHit = (rows[k] as Int32Array)[m] as number;
					break;
				}
			for (; r < len; r++) {
				const up = rows[r] as Int32Array;
				const up2 = r > 0 ? (rows[r - 1] as Int32Array) : null;
				const row = rows[r + 1] ?? (rows[r + 1] = new Int32Array(m + 1));
				const tc = term[r] as number;
				row[0] = r + 1;
				let min = row[0];
				for (let j = 1; j <= m; j++) {
					const wc = word.charCodeAt(j - 1);
					let v = Math.min(
						(up[j] as number) + 1,
						(row[j - 1] as number) + 1,
						(up[j - 1] as number) + (tc === wc ? 0 : 1),
					);
					if (up2 && j > 1 && tc === word.charCodeAt(j - 2) && term[r - 1] === wc)
						v = Math.min(v, (up2[j - 2] as number) + 1);
					row[j] = v;
					if (v < min) min = v;
				}
				if (prefixHit < 0 && pBudget >= 0 && (row[m] as number) <= pBudget) prefixHit = row[m] as number;
				if (min > maxBudget) {
					pruned = true;
					r++;
					break;
				}
			}
			// The term as typed: within reach whole, as the word is shorter than reach.
			let same = len === m;
			for (let k = 0; same && k < m; k++) same = term[k] === word.charCodeAt(k);
			[prev, term] = [term, prev];
			prevLen = r;
			if (pruned) {
				// No term with this prefix can match: jump past all of them (keeping fuzzy-prefix hits found above).
				if (prefixHit >= 0 && !same) out.push({ index: i, edits: prefixHit, prefix: true });
				const skipTo = terms.after(i, r, i + 1, hi);
				if (prefixHit >= 0)
					for (let k = i + 1; k < skipTo && out.length < limit; k++)
						out.push({ index: k, edits: prefixHit, prefix: true });
				i = skipTo - 1;
				continue;
			}
			if (same) continue;
			const d = (rows[len] as Int32Array)[m] as number;
			if (d <= budget) out.push({ index: i, edits: d, prefix: false });
			else if (prefixHit >= 0) out.push({ index: i, edits: prefixHit, prefix: true });
		}
	return out;
};

/**
 * How many of `term`'s first letters make the shortest start of it within `budget` edits of `word` (as the
 * walk's fuzzy prefixes find it), or 0 when none does. For a few found terms, not a walk.
 */
export const prefixWithin = (term: string, word: string, budget: number): number => {
	const m = word.length;
	let up2: number[] | null = null;
	let up = Array.from({ length: m + 1 }, (_, j) => j);
	for (let r = 0; r < term.length; r++) {
		const row = [r + 1];
		const tc = term.charCodeAt(r);
		for (let j = 1; j <= m; j++) {
			const wc = word.charCodeAt(j - 1);
			let v = Math.min(
				(up[j] as number) + 1,
				(row[j - 1] as number) + 1,
				(up[j - 1] as number) + (tc === wc ? 0 : 1),
			);
			if (up2 && j > 1 && tc === word.charCodeAt(j - 2) && term.charCodeAt(r - 1) === wc)
				v = Math.min(v, (up2[j - 2] as number) + 1);
			row.push(v);
		}
		if ((row[m] as number) <= budget) return r + 1;
		up2 = up;
		up = row;
	}
	return 0;
};

/** Optimal string alignment distance, plainly (for tests). */
export const osaDistance = (a: string, b: string): number => {
	const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
		Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
	);
	for (let i = 1; i <= a.length; i++)
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let v = Math.min(
				(d[i - 1] as number[])[j]! + 1,
				(d[i] as number[])[j - 1]! + 1,
				(d[i - 1] as number[])[j - 1]! + cost,
			);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
				v = Math.min(v, (d[i - 2] as number[])[j - 2]! + 1);
			(d[i] as number[])[j] = v;
		}
	return (d[a.length] as number[])[b.length] as number;
};

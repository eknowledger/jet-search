import { lowerBound } from "./typos";

/**
 * Sorted term lists as word expansion reads them: by position, by key and by ending, in UTF-16 code-unit
 * order (as JavaScript compares strings). An index may keep its terms as strings or read them from its
 * bytes as they are touched; expansion, typos and word forms see only these types.
 */

/** Distinct terms in code-unit order. */
export type SortedTerms = {
	/** How many terms there are. */
	readonly size: number;
	/** The term at position `t`. */
	term(t: number): string;
	/** The first position in [lo, hi) whose term is not below `key` (`hi` when there is none). */
	lowerBound(key: string, lo?: number, hi?: number): number;
	/** The first code units of term `t` copied into `out`, as many as it holds; returns the term's length. */
	units(t: number, out: Uint16Array): number;
	/**
	 * The first position in [lo, hi) not below term `t`'s first `n` code units and U+FFFF: past the terms
	 * that start with those units (the typo walk's skip), without making the key a string.
	 */
	after(t: number, n: number, lo: number, hi: number): number;
};

/** An index's terms with how many entries hold each, and the terms ending with a word. */
export type TermTable = SortedTerms & {
	/** Entries (notes, pages) holding term `t`. */
	df(t: number): number;
	/**
	 * The positions of the terms ending with `word`, in the order of their reversed spelling (compounds and
	 * pairs ending with a word). A table may leave out terms no lookup by ending can use (see `expand`).
	 */
	endingWith(word: string): Iterable<number>;
};

/**
 * Code units `src[from, to)` reversed by code point into `out` from `at` (as long): a character above
 * U+FFFF keeps its two code units in order, a lone surrogate stands alone. Returns where they end. Every
 * reversal of terms goes through here. A lone surrogate never reaches an index (the analyzer keeps
 * letters and digits), so the reversal is one to one on terms.
 */
export const reverseUnits = (src: Uint16Array, from: number, to: number, out: Uint16Array, at: number): number => {
	let k = at;
	for (let i = to - 1; i >= from; i--) {
		const c = src[i] as number;
		// A low surrogate after a high one: the pair, in its order.
		if (c >= 0xdc00 && c < 0xe000 && i > from) {
			const h = src[i - 1] as number;
			if (h >= 0xd800 && h < 0xdc00) {
				out[k++] = h;
				i--;
			}
		}
		out[k++] = c;
	}
	return k;
};

/** A string's code units and their reversal, reused. */
let forward = new Uint16Array(64);
let backward = new Uint16Array(64);
/** Code units turned into a string per call, at most: a call takes only so many arguments. */
const RUN = 4096;

/** A string reversed by code point, as `[...s].reverse().join("")` (twice as slow), as `reverseUnits` does. */
export const reverse = (s: string): string => {
	const n = s.length;
	if (n > forward.length) {
		forward = new Uint16Array(n * 2);
		backward = new Uint16Array(n * 2);
	}
	for (let i = 0; i < n; i++) forward[i] = s.charCodeAt(i);
	reverseUnits(forward, 0, n, backward, 0);
	let r = "";
	for (let i = 0; i < n; i += RUN)
		r += String.fromCharCode.apply(null, backward.subarray(i, Math.min(n, i + RUN)) as unknown as number[]);
	return r;
};

/** A sorted string list as `SortedTerms`. A view: the list may change between calls. */
export class StringTerms implements SortedTerms {
	constructor(readonly list: readonly string[]) {}

	get size(): number {
		return this.list.length;
	}

	term(t: number): string {
		return this.list[t] as string;
	}

	lowerBound(key: string, lo = 0, hi = this.list.length): number {
		return lowerBound(this.list, key, lo, hi);
	}

	after(t: number, n: number, lo: number, hi: number): number {
		return lowerBound(this.list, `${(this.list[t] as string).slice(0, n)}\uffff`, lo, hi);
	}

	units(t: number, out: Uint16Array): number {
		const s = this.list[t] as string;
		const n = Math.min(s.length, out.length);
		for (let i = 0; i < n; i++) out[i] = s.charCodeAt(i);
		return s.length;
	}
}

/** A term list kept as strings, with its counts; its terms sorted by their reversed spelling on first need. */
export class TermArray extends StringTerms implements TermTable {
	private reversed: { keys: string[]; ids: Int32Array } | null = null;

	constructor(
		list: readonly string[],
		private readonly counts: Uint32Array,
	) {
		super(list);
	}

	df(t: number): number {
		return this.counts[t] as number;
	}

	*endingWith(word: string): Generator<number> {
		const { keys, ids } = this.endings();
		const key = reverse(word);
		for (let i = lowerBound(keys, key); i < keys.length && (keys[i] as string).startsWith(key); i++)
			yield ids[i] as number;
	}

	/** The terms sorted by their reversed spelling, sorted now if they are not yet (a warm-up ahead of queries). */
	endings(): { keys: string[]; ids: Int32Array } {
		if (this.reversed) return this.reversed;
		const pairs = this.list
			.map((t, i) => [reverse(t), i] as const)
			.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
		this.reversed = { keys: pairs.map((p) => p[0]), ids: Int32Array.from(pairs.map((p) => p[1])) };
		return this.reversed;
	}
}

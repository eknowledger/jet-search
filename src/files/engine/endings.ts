import { U16, U32 } from "./bytes";
import type { TermView } from "./dict";
import { sortedOrder } from "./steps";

/**
 * A merge's stored endings: each part's are already sorted by reversed spelling, so the merged list is
 * their merge, read in order, with no sort. Each ending's first six units reversed are kept as two
 * numbers, side by side in that order: most comparisons end there, on memory read straight through; the
 * whole reversed term, kept as the terms went by, settles the rest. Pure.
 */

/** One part's endings, gathered as the merge reads its terms. */
export class EndingRun {
	/** Per ending (in the part's order): the merged term's position (-1: gone), its length. */
	readonly ids: Int32Array;
	readonly lengths: Uint32Array;
	/**
	 * Its first six units reversed as two numbers of three (an ended term's next units as 0), and where
	 * its whole reversed term starts in `pool`.
	 */
	readonly heads: Float64Array;
	readonly heads2: Float64Array;
	readonly from: Uint32Array;
	readonly pool = new U16();

	constructor(count: number) {
		this.ids = new Int32Array(count).fill(-1);
		this.lengths = new Uint32Array(count);
		this.heads = new Float64Array(count);
		this.heads2 = new Float64Array(count);
		this.from = new Uint32Array(count);
	}

	/** Ending `j`, the term `view` merged at position `id`, reversed by code point (as `reverse` does). */
	add(j: number, id: number, view: TermView): void {
		const pool = this.pool;
		pool.reserve(view.length);
		const c = view.codes;
		const out = pool.a;
		const start = pool.n;
		let k = start;
		for (let i = view.from + view.length - 1; i >= view.from; i--) {
			const u = c[i] as number;
			const h = i > view.from ? (c[i - 1] as number) : 0;
			if (u >= 0xdc00 && u < 0xe000 && h >= 0xd800 && h < 0xdc00) {
				out[k++] = h;
				i--;
			}
			out[k++] = u;
		}
		pool.n = k;
		const n = view.length;
		this.ids[j] = id;
		this.lengths[j] = n;
		this.from[j] = start;
		const u = (p: number): number => (p < n ? (out[start + p] as number) : 0);
		this.heads[j] = u(0) * 0x100000000 + u(1) * 0x10000 + u(2);
		this.heads2[j] = u(3) * 0x100000000 + u(4) * 0x10000 + u(5);
	}
}

/**
 * Ending `i` of `a` against ending `j` of `b`, as their reversed terms compare: by the numbers when they
 * differ (an ended term reads as 0s, which sort first, so the order holds), else unit by unit.
 */
const compare = (a: EndingRun, i: number, b: EndingRun, j: number): number => {
	const d = (a.heads[i] as number) - (b.heads[j] as number);
	if (d) return d;
	const d2 = (a.heads2[i] as number) - (b.heads2[j] as number);
	if (d2) return d2;
	const la = a.lengths[i] as number;
	const lb = b.lengths[j] as number;
	const pa = a.pool.a;
	const pb = b.pool.a;
	const fa = a.from[i] as number;
	const fb = b.from[j] as number;
	for (let k = 0, m = Math.min(la, lb); k < m; k++) {
		const e = (pa[fa + k] as number) - (pb[fb + k] as number);
		if (e) return e;
	}
	return la - lb;
};

/** The first `count` endings of one run, in any order, sorted by their reversed terms (merged positions). */
export const sortEndings = function* (run: EndingRun, count: number, chunk: number): Generator<void, Uint32Array> {
	const starts = run.from.subarray(0, count);
	const ends = new Uint32Array(count);
	for (let j = 0; j < count; j++) ends[j] = (starts[j] as number) + (run.lengths[j] as number);
	const order = yield* sortedOrder({ units: run.pool.a, starts, ends }, chunk);
	const out = new Uint32Array(count);
	for (let k = 0; k < count; k++) out[k] = run.ids[order[k] as number] as number;
	return out;
};

/**
 * The merged endings: the parts' runs merged in order, each term once (the same term in several parts
 * is the same ending), as merged term positions, in steps of about `chunk` endings.
 */
export const mergeEndings = function* (runs: readonly EndingRun[], chunk: number): Generator<void, Uint32Array> {
	const out = new U32(1 << 12);
	const at = runs.map(() => 0);
	// The next ending still held in run `r`, from `at[r]` on (its length when there is none).
	const next = (r: number): number => {
		const ids = (runs[r] as EndingRun).ids;
		let j = at[r] as number;
		while (j < ids.length && (ids[j] as number) < 0) j++;
		at[r] = j;
		return j;
	};
	runs.forEach((_, r) => next(r));
	const same: number[] = [];
	let work = 0;
	for (;;) {
		// The run whose next ending sorts first (the first of those with the same), and the others with it.
		let best = -1;
		same.length = 0;
		for (let r = 0; r < runs.length; r++) {
			const run = runs[r] as EndingRun;
			if ((at[r] as number) >= run.ids.length) continue;
			const c = best < 0 ? -1 : compare(run, at[r] as number, runs[best] as EndingRun, at[best] as number);
			if (c < 0) {
				best = r;
				same.length = 0;
			} else if (c === 0) same.push(r);
		}
		if (best < 0) break;
		out.push((runs[best] as EndingRun).ids[at[best] as number] as number);
		same.push(best);
		for (const r of same) {
			at[r] = (at[r] as number) + 1;
			next(r);
		}
		if (++work >= chunk) {
			work = 0;
			yield;
		}
	}
	return out.view().slice();
};

/** Work the files index does in steps (a bounded piece per `next()`), so a worker answers queries between them. Pure. */

/** Strings sorted in runs this long at a time, then the runs merged two by two, a chunk of work per step. */
const SORT_RUN = 2048;

/**
 * The order of `names` (distinct strings) sorted by code unit, in steps of about `chunk` comparisons: sorted
 * runs, then a bottom-up merge. The same order as one sort of them all.
 */
export const sortedOrder = function* (names: readonly string[], chunk: number): Generator<void, Int32Array> {
	const T = names.length;
	const cmp = (a: number, b: number): number => {
		const x = names[a] as string;
		const y = names[b] as string;
		return x < y ? -1 : x > y ? 1 : 0;
	};
	let a = new Int32Array(T);
	for (let i = 0; i < T; i++) a[i] = i;
	let work = 0;
	for (let lo = 0; lo < T; lo += SORT_RUN) {
		a.subarray(lo, Math.min(T, lo + SORT_RUN)).sort(cmp);
		// About n log n comparisons per run.
		work += SORT_RUN * 11;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	if (T <= SORT_RUN) return a;
	let b = new Int32Array(T);
	for (let width = SORT_RUN; width < T; width *= 2) {
		for (let lo = 0; lo < T; lo += 2 * width) {
			const mid = Math.min(lo + width, T);
			const hi = Math.min(lo + 2 * width, T);
			let i = lo;
			let j = mid;
			let k = lo;
			while (i < mid && j < hi) {
				const x = a[i] as number;
				const y = a[j] as number;
				if ((names[x] as string) < (names[y] as string)) {
					b[k++] = x;
					i++;
				} else {
					b[k++] = y;
					j++;
				}
				if (++work >= chunk) {
					work = 0;
					yield;
				}
			}
			while (i < mid) b[k++] = a[i++] as number;
			while (j < hi) b[k++] = a[j++] as number;
		}
		const t = a;
		a = b;
		b = t;
	}
	return a;
};

/** Sorted lists to walk together: how long each is, and its key at a position (read once per position). */
export type KeyedList = { readonly size: number; key(i: number): string };

/**
 * The keys of several sorted lists in order, each once, with the lists (and positions in them) that hold
 * it, in list order. A small heap of the lists by their current key.
 */
export const unionKeys = function* (lists: readonly KeyedList[]): Generator<[string, Array<[number, number]>]> {
	const at = lists.map(() => 0);
	const heads = lists.map((l) => (l.size ? l.key(0) : ""));
	const heap: number[] = [];
	const less = (a: number, b: number): boolean => {
		const x = heads[a] as string;
		const y = heads[b] as string;
		return x < y || (x === y && a < b);
	};
	const up = (k: number): void => {
		while (k > 0) {
			const p = (k - 1) >> 1;
			if (!less(heap[k] as number, heap[p] as number)) break;
			[heap[k], heap[p]] = [heap[p] as number, heap[k] as number];
			k = p;
		}
	};
	const down = (k: number): void => {
		for (;;) {
			const l = 2 * k + 1;
			const r = l + 1;
			let m = k;
			if (l < heap.length && less(heap[l] as number, heap[m] as number)) m = l;
			if (r < heap.length && less(heap[r] as number, heap[m] as number)) m = r;
			if (m === k) return;
			[heap[k], heap[m]] = [heap[m] as number, heap[k] as number];
			k = m;
		}
	};
	lists.forEach((l, i) => {
		if (l.size) {
			heap.push(i);
			up(heap.length - 1);
		}
	});
	while (heap.length) {
		const key = heads[heap[0] as number] as string;
		const holders: Array<[number, number]> = [];
		while (heap.length && heads[heap[0] as number] === key) {
			const i = heap[0] as number;
			const list = lists[i] as KeyedList;
			holders.push([i, at[i] as number]);
			at[i] = (at[i] as number) + 1;
			if (at[i] < list.size) {
				heads[i] = list.key(at[i]);
				down(0);
			} else {
				heap[0] = heap[heap.length - 1] as number;
				heap.pop();
				if (heap.length) down(0);
			}
		}
		holders.sort((a, b) => a[0] - b[0]);
		yield [key, holders];
	}
};

/** Sorted keys kept as one run of code units: key `j` ends at `ends[j]`, where key `j + 1` starts. */
export type UnitRun = { readonly units: Uint16Array; readonly ends: Uint32Array };

/** Key `i` of run `a` against key `j` of run `b`, by code unit: below 0 when it sorts first. */
const compareKeys = (a: UnitRun, i: number, b: UnitRun, j: number): number => {
	const af = i ? (a.ends[i - 1] as number) : 0;
	const al = (a.ends[i] as number) - af;
	const bf = j ? (b.ends[j - 1] as number) : 0;
	const bl = (b.ends[j] as number) - bf;
	const n = Math.min(al, bl);
	for (let k = 0; k < n; k++) {
		const d = (a.units[af + k] as number) - (b.units[bf + k] as number);
		if (d) return d;
	}
	return al - bl;
};

/**
 * The keys of several sorted runs in order, each once, as the first run (in run order) holding it and
 * its position there. A small heap of the runs by their current key, as `unionKeys`, without strings.
 */
export const unionRuns = function* (runs: readonly UnitRun[]): Generator<[number, number]> {
	const at = runs.map(() => 0);
	const heap: number[] = [];
	const less = (a: number, b: number): boolean => {
		const c = compareKeys(runs[a] as UnitRun, at[a] as number, runs[b] as UnitRun, at[b] as number);
		return c < 0 || (c === 0 && a < b);
	};
	const down = (k: number): void => {
		for (;;) {
			const l = 2 * k + 1;
			const r = l + 1;
			let m = k;
			if (l < heap.length && less(heap[l] as number, heap[m] as number)) m = l;
			if (r < heap.length && less(heap[r] as number, heap[m] as number)) m = r;
			if (m === k) return;
			[heap[k], heap[m]] = [heap[m] as number, heap[k] as number];
			k = m;
		}
	};
	runs.forEach((r, i) => {
		if (!r.ends.length) return;
		heap.push(i);
		for (let k = heap.length - 1; k > 0;) {
			const p = (k - 1) >> 1;
			if (!less(heap[k] as number, heap[p] as number)) break;
			[heap[k], heap[p]] = [heap[p] as number, heap[k] as number];
			k = p;
		}
	});
	const advance = (i: number): void => {
		at[i] = (at[i] as number) + 1;
		if (at[i] < (runs[i] as UnitRun).ends.length) down(0);
		else {
			heap[0] = heap[heap.length - 1] as number;
			heap.pop();
			if (heap.length) down(0);
		}
	};
	while (heap.length) {
		const i = heap[0] as number;
		const j = at[i] as number;
		yield [i, j];
		const run = runs[i] as UnitRun;
		advance(i);
		// The same key in later runs: passed over.
		while (
			heap.length &&
			compareKeys(runs[heap[0] as number] as UnitRun, at[heap[0] as number] as number, run, j) === 0
		)
			advance(heap[0] as number);
	}
};

/** Just the keys of `unionKeys`, each once in order. */
export const keysOf = function* (union: Iterable<[string, unknown]>): Generator<string> {
	for (const [key] of union) yield key;
};

/** Run steps to the end. */
export const run = <T>(g: Generator<void, T>): T => {
	for (;;) {
		const r = g.next();
		if (r.done) return r.value;
	}
};

import { reverseUnits } from "../../engine/terms";
/** Work the files index does in steps (a bounded piece per `next()`), so a worker answers queries between them. Pure. */

/** Items per step of a loop cheap per item (a copy, a count, a sum): several chunks of them. */
export const cheap = (chunk: number): number => 4 * chunk;

/** Keys as code units: key `i` is `units[starts[i], ends[i])`. */
export type UnitKeys = { readonly units: Uint16Array; readonly starts: Uint32Array; readonly ends: Uint32Array };

/** Strings as `UnitKeys`, in steps of about `chunk` code units copied. */
export const unitKeySteps = function* (strings: readonly string[], chunk: number): Generator<void, UnitKeys> {
	const starts = new Uint32Array(strings.length);
	const ends = new Uint32Array(strings.length);
	let size = 0;
	for (let i = 0; i < strings.length;) {
		for (const end = Math.min(strings.length, i + cheap(chunk)); i < end; i++)
			size += (strings[i] as string).length;
		if (i < strings.length) yield;
	}
	const units = new Uint16Array(size);
	let k = 0;
	let work = 0;
	for (let i = 0; i < strings.length; i++) {
		const s = strings[i] as string;
		starts[i] = k;
		for (let j = 0; j < s.length; j++) units[k++] = s.charCodeAt(j);
		ends[i] = k;
		work += s.length + 1;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	return { units, starts, ends };
};

/** Strings as `UnitKeys`, at once. */
export const unitKeys = (strings: readonly string[]): UnitKeys => run(unitKeySteps(strings, Number.MAX_SAFE_INTEGER));

/**
 * Keys `ids` of `keys`, each reversed by code point (as `reverse` does), as `UnitKeys` of their own, in
 * steps of about `chunk` code units.
 */
export const reversedKeySteps = function* (
	keys: UnitKeys,
	ids: ArrayLike<number>,
	chunk: number,
): Generator<void, UnitKeys> {
	const { units, starts, ends } = keys;
	let size = 0;
	for (let i = 0; i < ids.length;) {
		for (const end = Math.min(ids.length, i + cheap(chunk)); i < end; i++)
			size += (ends[ids[i] as number] as number) - (starts[ids[i] as number] as number);
		if (i < ids.length) yield;
	}
	const out = new Uint16Array(size);
	const from = new Uint32Array(ids.length);
	const to = new Uint32Array(ids.length);
	let k = 0;
	let work = 0;
	for (let i = 0; i < ids.length; i++) {
		const id = ids[i] as number;
		const first = starts[id] as number;
		from[i] = k;
		k = reverseUnits(units, first, ends[id] as number, out, k);
		to[i] = k;
		work += k - (from[i] as number) + 1;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	return { units: out, starts: from, ends: to };
};

/** Key `a` against key `b` from code unit `from` on (they agree before it): below 0 when `a` sorts first. */
const compareFrom = (k: UnitKeys, a: number, b: number, from: number): number => {
	const u = k.units;
	let i = (k.starts[a] as number) + from;
	let j = (k.starts[b] as number) + from;
	const ea = k.ends[a] as number;
	const eb = k.ends[b] as number;
	for (; i < ea && j < eb; i++, j++) {
		const d = (u[i] as number) - (u[j] as number);
		if (d) return d;
	}
	return ea - i - (eb - j);
};

/** Groups this small are sorted by insertion rather than split again. */
const SMALL_GROUP = 24;

/**
 * The order of distinct keys by code unit (as strings compare), in steps of about `chunk` key looks: a
 * radix sort, one code unit at a time from the first, a key that has ended before the others. A group
 * whose units at that place span 256 values or fewer is split on them in one pass; one spanning more is
 * split on their high byte first. Small groups are sorted by insertion. About three times as fast as
 * comparing the keys as strings.
 */
export const sortedOrder = function* (keys: UnitKeys, chunk: number): Generator<void, Int32Array> {
	const n = keys.starts.length;
	const { units, starts, ends } = keys;
	const order = new Int32Array(n);
	for (let i = 0; i < n;) {
		for (const end = Math.min(n, i + cheap(chunk)); i < end; i++) order[i] = i;
		if (i < n) yield;
	}
	const tmp = new Int32Array(n);
	// Each key's unit at the place a group is split on, then its group there.
	const here = new Int32Array(n);
	// Per digit plus one (digit 0: the key has ended), how many keys, then where each group begins.
	const count = new Int32Array(258);
	// Groups still to sort: from, to, and the code unit they first differ at.
	const todo: number[] = n > 1 ? [0, n, 0] : [];
	let work = 0;
	while (todo.length) {
		const unit = todo.pop() as number;
		const hi = todo.pop() as number;
		const lo = todo.pop() as number;
		if (hi - lo <= SMALL_GROUP) {
			for (let i = lo + 1; i < hi; i++) {
				const x = order[i] as number;
				let j = i - 1;
				for (; j >= lo && compareFrom(keys, order[j] as number, x, unit) > 0; j--)
					order[j + 1] = order[j] as number;
				order[j + 1] = x;
			}
			work += (hi - lo) * 4;
			if (work >= chunk) {
				work = 0;
				yield;
			}
			continue;
		}
		// Each key's unit here, read once (0x10000: the key has ended), and their span. Each pass over a
		// big group goes in slices, so no step takes much more than `chunk` looks.
		let min = 0xffff;
		let max = 0;
		let ended = 0;
		for (let i = lo; i < hi;) {
			for (const end = Math.min(hi, i + chunk); i < end; i++) {
				const k = order[i] as number;
				const at = (starts[k] as number) + unit;
				const u = at < (ends[k] as number) ? (units[at] as number) : 0x10000;
				here[i] = u;
				if (u === 0x10000) ended++;
				else {
					if (u < min) min = u;
					if (u > max) max = u;
				}
			}
			work += chunk;
			if (i < hi && work >= chunk) {
				work = 0;
				yield;
			}
		}
		if (!ended && min === max) {
			// Every key has the same unit here: on to the next.
			todo.push(lo, hi, unit + 1);
			continue;
		}
		// Split on the unit (less its smallest) when it spans 256 values or fewer, else on its high byte.
		const byte = max - min > 255;
		const base = byte ? 0 : min;
		const shift = byte ? 8 : 0;
		const top = ended === hi - lo ? 0 : ((max - base) >> shift) + 1;
		count.fill(0, 0, top + 2);
		for (let i = lo; i < hi;) {
			for (const end = Math.min(hi, i + cheap(chunk)); i < end; i++) {
				const u = here[i] as number;
				const d = u === 0x10000 ? 0 : ((u - base) >> shift) + 1;
				here[i] = d;
				count[d + 1] = (count[d + 1] as number) + 1;
			}
			if (i < hi) yield;
		}
		for (let d = 1; d <= top + 1; d++) count[d] = (count[d] as number) + (count[d - 1] as number);
		for (let i = lo; i < hi;) {
			for (const end = Math.min(hi, i + chunk); i < end; i++) {
				const d = here[i] as number;
				tmp[lo + (count[d] as number)] = order[i] as number;
				count[d] = (count[d] as number) + 1;
			}
			work += chunk;
			if (i < hi && work >= chunk) {
				work = 0;
				yield;
			}
		}
		for (let i = lo; i < hi;) {
			const end = Math.min(hi, i + 8 * chunk);
			order.set(tmp.subarray(i, end), i);
			i = end;
			if (i < hi) yield;
		}
		// `count[d]` is now where group d ends; group 0 (keys ended) is one key at most. A group split on
		// the high byte is split again at the same unit; one split on the unit, at the next.
		for (let d = 1, from = count[0] as number; d <= top; d++) {
			const to = count[d] as number;
			if (to - from > 1) todo.push(lo + from, lo + to, byte ? unit : unit + 1);
			from = to;
		}
		work += 2 * (hi - lo);
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	return order;
};

/**
 * Sorted lists of keys (each the indices of its keys, in key order) merged into one, each key once: a key in
 * several lists is the same index in each. Merged two at a time in a balanced tree, so each key is
 * compared once per level (as a heap of the lists would), in steps of about `chunk` keys.
 */
export const mergeSortedSteps = function* (
	keys: UnitKeys,
	lists: readonly Int32Array[],
	chunk: number,
): Generator<void, Int32Array> {
	let level = lists.filter((l) => l.length);
	if (!level.length) return new Int32Array(0);
	while (level.length > 1) {
		const next: Int32Array[] = [];
		for (let i = 0; i + 1 < level.length; i += 2)
			next.push(yield* mergeTwo(keys, level[i] as Int32Array, level[i + 1] as Int32Array, chunk));
		if (level.length % 2) next.push(level[level.length - 1] as Int32Array);
		level = next;
	}
	return level[0] as Int32Array;
};

/** Two sorted lists of `mergeSortedSteps`, merged. */
const mergeTwo = function* (keys: UnitKeys, a: Int32Array, b: Int32Array, chunk: number): Generator<void, Int32Array> {
	const out = new Int32Array(a.length + b.length);
	let i = 0;
	let j = 0;
	let o = 0;
	let work = 0;
	while (i < a.length && j < b.length) {
		const x = a[i] as number;
		const y = b[j] as number;
		if (x === y) {
			out[o++] = x;
			i++;
			j++;
		} else if (compareFrom(keys, x, y, 0) < 0) {
			out[o++] = x;
			i++;
		} else {
			out[o++] = y;
			j++;
		}
		if (++work >= chunk) {
			work = 0;
			yield;
		}
	}
	out.set(a.subarray(i), o);
	o += a.length - i;
	out.set(b.subarray(j), o);
	o += b.length - j;
	return out.subarray(0, o);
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

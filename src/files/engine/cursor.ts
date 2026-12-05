import { readUnit, unitBytes } from "./bytes";
import { BLOCK, type DictSections, DF_BYTE, IN_BLOCK, ROW, SHARED_IN_BYTE } from "./dict";
import { skipPosting } from "./postings";

/**
 * A merge's readers of its parts' dictionaries: each part read in order by a cursor of its own, with its
 * own position and buffers, over sections that never change. A query or a walk between a merge's steps
 * reads the dictionary through the segment's own reader, which moves nothing here. Pure.
 */

/** One dictionary read term by term, in order. */
export class DictCursor {
	/** The current term: its position, code units `units[0, length)`, count and postings `[start, end)`. */
	t = -1;
	units = new Uint16Array(64);
	length = 0;
	df = 0;
	postingStart = 0;
	postingEnd = 0;
	/** Units it shares with the term before (-1 for a block's first, stored whole), and its added units' bytes. */
	shared = -1;
	textFrom = 0;
	textTo = 0;
	private pos = 0;
	private count = 0;
	private over = 0;

	constructor(
		private readonly s: DictSections,
		readonly size: number,
		private readonly postings: Uint8Array,
	) {}

	/** The dictionary's term bytes (`textFrom`, `textTo` are in them). */
	get textBytes(): Uint8Array {
		return this.s.text;
	}

	/** On to the next term; false past the last. */
	next(): boolean {
		const t = ++this.t;
		if (t >= this.size) return false;
		const x = this.s.text;
		let p = this.pos;
		let shared = 0;
		let added: number;
		if ((t & IN_BLOCK) === 0) {
			p = this.s.blocks[(t / BLOCK) * ROW] as number;
			let b = x[p++] as number;
			added = b & 0x7f;
			for (let sh = 7; b & 0x80; sh += 7) added |= ((b = x[p++] as number) & 0x7f) << sh;
			this.shared = -1;
		} else {
			const h = x[p++] as number;
			if (h >> 4 < SHARED_IN_BYTE) {
				shared = h >> 4;
				added = h & 15;
			} else {
				let b = x[p++] as number;
				shared = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) shared |= ((b = x[p++] as number) & 0x7f) << sh;
				b = x[p++] as number;
				added = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) added |= ((b = x[p++] as number) & 0x7f) << sh;
			}
			this.shared = shared;
		}
		if (shared + added > this.units.length) {
			const next = new Uint16Array((shared + added) * 2);
			next.set(this.units.subarray(0, shared));
			this.units = next;
		}
		// The first `shared` units are the term before's, there already.
		const u = this.units;
		this.textFrom = p;
		for (let i = shared; i < shared + added; i++) {
			u[i] = readUnit(x, p);
			p += unitBytes(x[p] as number);
		}
		this.textTo = p;
		this.pos = p;
		this.length = shared + added;
		// Its count, and where its postings end: a term held once has one posting, which says where it ends.
		let df = this.s.dfs[t] as number;
		if (df >= DF_BYTE) {
			const o = this.s.dfOver;
			while ((o[2 * this.over] as number) < t) this.over++;
			df = o[2 * this.over + 1] as number;
		}
		this.df = df;
		this.postingStart = this.postingEnd;
		if (df === 1) this.postingEnd = skipPosting(this.postings, this.postingStart);
		else {
			const c = this.s.counts;
			let q = this.count;
			let b = c[q++] as number;
			let len = b & 0x7f;
			for (let sh = 7; b & 0x80; sh += 7) len |= ((b = c[q++] as number) & 0x7f) << sh;
			this.count = q;
			this.postingEnd = this.postingStart + (len >>> 0);
		}
		return true;
	}
}

/** The first place from `from` on where the terms of `a` and `b` differ (the shorter one's length if none). */
const differAt = (a: DictCursor, b: DictCursor, from: number): number => {
	const n = Math.min(a.length, b.length);
	let k = from;
	while (k < n && a.units[k] === b.units[k]) k++;
	return k;
};

/** The terms of `a` and `b` against each other where they differ, `d`: below 0 when `a`'s sorts first. */
const orderAt = (a: DictCursor, b: DictCursor, d: number): number =>
	d < a.length && d < b.length ? (a.units[d] as number) - (b.units[d] as number) : a.length - b.length;

/**
 * The terms of several dictionaries in order, each once. Each step (`next`) gives the cursor of the first
 * dictionary holding the term (`top`), every dictionary holding it (`holders`, in dictionary order) and
 * the units the term shares with the one given before (`shared`). Each dictionary's current term is kept
 * with the units it shares with the term given last: of two terms after it, the one sharing more sorts
 * first, and two sharing as many are compared from there on, so most comparisons read no unit; a
 * dictionary moving on in a block knows its next term's share from the block.
 */
export class TermUnion {
	top: DictCursor | null = null;
	shared = 0;
	readonly holders: number[] = [];
	private readonly lcp: Int32Array;
	private readonly live: boolean[];
	/** The term given last, kept when a holder's next term starts a block (stored whole, its share unknown). */
	private last = new Uint16Array(64);
	private lastLength = 0;

	constructor(private readonly cursors: readonly DictCursor[]) {
		this.lcp = new Int32Array(cursors.length);
		this.live = cursors.map((c) => c.next());
	}

	/** On to the next term; false past the last. */
	next(): boolean {
		const cs = this.cursors;
		const lcp = this.lcp;
		const live = this.live;
		const top = this.top;
		if (top) {
			// The holders move on.
			let blockEnds = false;
			for (const i of this.holders) blockEnds ||= ((cs[i] as DictCursor).t + 1) % BLOCK === 0;
			if (blockEnds) {
				if (top.length > this.last.length) this.last = new Uint16Array(top.length * 2);
				for (let k = 0; k < top.length; k++) this.last[k] = top.units[k] as number;
				this.lastLength = top.length;
			}
			for (const i of this.holders) {
				const c = cs[i] as DictCursor;
				live[i] = c.next();
				if (!live[i]) continue;
				if (c.shared >= 0) lcp[i] = c.shared;
				else {
					const n = Math.min(c.length, this.lastLength);
					let k = 0;
					while (k < n && c.units[k] === this.last[k]) k++;
					lcp[i] = k;
				}
			}
		}
		// The first term: of two, the one sharing more with the term given last; as many, compared from there.
		let w = -1;
		for (let j = 0; j < cs.length; j++) {
			if (!live[j]) continue;
			if (w < 0) {
				w = j;
				continue;
			}
			const lj = lcp[j] as number;
			const lw = lcp[w] as number;
			const a = cs[j] as DictCursor;
			const b = cs[w] as DictCursor;
			if (lj > lw || (lj === lw && orderAt(a, b, differAt(a, b, lj)) < 0)) w = j;
		}
		this.holders.length = 0;
		if (w < 0) {
			this.top = null;
			return false;
		}
		const win = cs[w] as DictCursor;
		const lw = lcp[w] as number;
		// The others' share with it, and the ones holding it too (in dictionary order, as the loop goes).
		for (let j = 0; j < cs.length; j++) {
			if (!live[j]) continue;
			if (j === w) {
				this.holders.push(j);
				continue;
			}
			const c = cs[j] as DictCursor;
			const lj = lcp[j] as number;
			const d = lj === lw ? differAt(c, win, lj) : Math.min(lj, lw);
			lcp[j] = d;
			if (d === c.length && d === win.length) this.holders.push(j);
		}
		this.top = win;
		this.shared = lw;
		return true;
	}
}

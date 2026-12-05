import { endingMatters } from "../../engine/expand";
import { reverse, type TermTable } from "../../engine/terms";
import { Bytes, U32 } from "./bytes";
import { reversedKeys, sortedOrder, type UnitKeys } from "./steps";

/**
 * The files index's term dictionary, read from its bytes as terms are touched: nothing is decoded when a
 * segment opens, and a term is a string only while a query holds it. Terms are in UTF-16 code-unit order,
 * cut in blocks of `BLOCK`:
 *
 *   text     per block: its first term whole (length, code units), then each next term as the code units
 *            it shares with the one before, how many it adds (one byte when under 15 and 16, the high
 *            half 15 then two varints otherwise) and those (each unit in one to three bytes)
 *   dfs      per term, the entries holding it in a byte (255: as many or more, and the term with its
 *            count in `dfOver`, by term)
 *   counts   per block: per term held more than once, the bytes of its postings (a varint); a term held
 *            once has one posting, whose bytes say where it ends
 *   blocks   per block: where its text and counts start, and where its first term's postings start
 *   endings  the terms a lookup by ending can find (see `endingMatters`), sorted by reversed spelling,
 *            three bytes each (four for 16 million terms or more)
 *
 * A lookup by key searches the blocks' first terms, then reads one block. The last block read is kept
 * decoded, so terms read in order cost a block each 16 terms.
 */

/** Terms per block (a power of two): a lookup reads one; 32 saves 2% of the dictionary and doubles that read. */
const BLOCK_BITS = 4;
export const BLOCK = 1 << BLOCK_BITS;
const IN_BLOCK = BLOCK - 1;
/** Numbers per row of `blocks`: text offset, counts offset, postings offset. */
const ROW = 3;

/**
 * A term's code units: `codes[from, from + length)`, and how many it shares with the term before it
 * (the one before in its dictionary, -1 when unknown: a block's first; given by `unionDicts`, the term
 * it gave before).
 */
export type TermView = { codes: Uint16Array; from: number; length: number; shared: number };

/** Counts this big or bigger are kept in `dfOver`. */
const DF_BYTE = 255;
/** A term header in one byte: the units shared in the high half, below this, the units added in the low. */
const SHARED_IN_BYTE = 15;

/** Bytes per stored ending for a dictionary of `size` terms. */
const endingWidth = (size: number): number => (size > 0x1000000 ? 4 : 3);

/** The sections of a dictionary, as they are stored. */
export type DictSections = {
	text: Uint8Array;
	dfs: Uint8Array;
	dfOver: Uint32Array;
	counts: Uint8Array;
	blocks: Uint32Array;
	endings: Uint8Array;
};

/** Write a dictionary: terms in order with their counts and posting lengths, then the endings. */
export class DictWriter {
	private readonly text = new Bytes(1 << 16);
	private readonly dfs = new Bytes(1 << 14);
	private readonly dfOver = new U32(64);
	private readonly counts = new Bytes(1 << 14);
	private readonly blocks = new U32(1 << 10);
	/** The last term's code units, and a term given as a string, as code units. */
	private prev = new Uint16Array(64);
	private prevLength = 0;
	private given = new Uint16Array(64);
	private posting = 0;
	size = 0;

	/** The next term (above the last one), the entries holding it and the bytes of its postings. */
	add(term: string, df: number, postingBytes: number): void {
		if (term.length > this.given.length) this.given = new Uint16Array(term.length * 2);
		for (let i = 0; i < term.length; i++) this.given[i] = term.charCodeAt(i);
		this.addUnits(this.given, 0, term.length, df, postingBytes);
	}

	/**
	 * `add` for a term given as code units `codes[from, from + length)`, with the units it shares with the
	 * term added before when the caller knows them (`shared`, else -1).
	 */
	addUnits(codes: Uint16Array, from: number, length: number, df: number, postingBytes: number, shared = -1): void {
		const w = this.text;
		// The units this term shares with the one before (none for a block's first).
		let c = 0;
		if (this.size % BLOCK === 0) {
			this.blocks.push(w.length);
			this.blocks.push(this.counts.length);
			this.blocks.push(this.posting);
			w.varint(length);
		} else {
			if (shared >= 0) c = shared;
			else {
				const p = this.prev;
				const lim = Math.min(this.prevLength, length);
				while (c < lim && p[c] === codes[from + c]) c++;
			}
			if (c < SHARED_IN_BYTE && length - c < 16) w.byte((c << 4) | (length - c));
			else {
				w.byte(SHARED_IN_BYTE << 4);
				w.varint(c);
				w.varint(length - c);
			}
		}
		w.units(codes, from + c, from + length);
		this.dfs.byte(Math.min(df, DF_BYTE));
		if (df >= DF_BYTE) {
			this.dfOver.push(this.size);
			this.dfOver.push(df);
		}
		if (df !== 1) this.counts.varint(postingBytes);
		this.posting += postingBytes;
		// Kept as the one before the next: its first `c` units are there already.
		if (length > this.prev.length) {
			const next = new Uint16Array(length * 2);
			next.set(this.prev.subarray(0, c));
			this.prev = next;
		}
		for (let i = c; i < length; i++) this.prev[i] = codes[from + i] as number;
		this.prevLength = length;
		this.size++;
	}

	/** The sections, with the endings (term positions sorted by their reversed spelling). */
	finish(endings: Uint32Array): DictSections {
		// A last row: where everything ends.
		this.blocks.push(this.text.length);
		this.blocks.push(this.counts.length);
		this.blocks.push(this.posting);
		const width = endingWidth(this.size);
		const packed = new Uint8Array(endings.length * width);
		for (let i = 0; i < endings.length; i++) {
			const t = endings[i] as number;
			for (let b = 0; b < width; b++) packed[i * width + b] = (t >>> (8 * b)) & 0xff;
		}
		return {
			text: this.text.view(),
			dfs: this.dfs.view(),
			dfOver: this.dfOver.view(),
			counts: this.counts.view(),
			blocks: this.blocks.view(),
			endings: packed,
		};
	}
}

/** Terms looked at per step while the endings are picked out. */
const PICK_STEP = 20_000;

/**
 * Of sorted `terms` (as strings, and as code units in `keys`), the positions a lookup by ending can find,
 * sorted by reversed spelling, in steps of about `chunk` units looked at.
 */
export const endingSteps = function* (
	terms: readonly string[],
	keys: UnitKeys,
	chunk: number,
): Generator<void, Uint32Array> {
	const ids: number[] = [];
	for (let t = 0; t < terms.length; t++) {
		if (endingMatters(terms[t] as string)) ids.push(t);
		if (t % PICK_STEP === PICK_STEP - 1) yield;
	}
	const order = yield* sortedOrder(reversedKeys(keys, ids), chunk);
	return Uint32Array.from(order, (i) => ids[i] as number);
};

/** The first place from `from` on where views `a` and `b` differ (the shorter one's length when neither does). */
const differAt = (a: TermView, b: TermView, from: number): number => {
	const n = Math.min(a.length, b.length);
	let k = from;
	while (k < n && a.codes[a.from + k] === b.codes[b.from + k]) k++;
	return k;
};

/** Views `a` and `b` against each other from where they differ, `d`: below 0 when `a` sorts first. */
const orderAt = (a: TermView, b: TermView, d: number): number =>
	d < a.length && d < b.length
		? (a.codes[a.from + d] as number) - (b.codes[b.from + d] as number)
		: a.length - b.length;

/**
 * The terms of several dictionaries in order, each once, read block by block as code units: each step
 * gives the term (a copy, with the units it shares with the term given before) and puts in `held` the
 * dictionaries holding it with its position in each, as pairs `[dictionary, position, ...]` in dictionary
 * order. Each dictionary's current term is kept with the units it shares with the term given last: of
 * two terms after it, the one sharing more sorts first, and two sharing as many are compared from there
 * on, so most comparisons read no unit; a dictionary moving on in a block knows its next term's share
 * from the block. Nothing is made per term.
 */
export const unionDicts = (dicts: readonly TermDict[], held: number[]): Generator<TermView> =>
	dicts.length <= 2 ? unionTwo(dicts[0] as TermDict, dicts[1] ?? null, held) : unionMany(dicts, held);

/**
 * `unionDicts` of one or two dictionaries (most merges): one comparison per term, the term given as its
 * dictionary's view. Its share with the term given before is the share in its block when that one was
 * its dictionary's too.
 */
const unionTwo = function* (a: TermDict, b: TermDict | null, held: number[]): Generator<TermView> {
	let i = 0;
	let j = 0;
	const na = a.size;
	const nb = b?.size ?? 0;
	let va = na ? a.view(0) : null;
	let vb = nb && b ? b.view(0) : null;
	// Whether the term given last was a's, and b's.
	let fromA = false;
	let fromB = false;
	while (va || vb) {
		held.length = 0;
		const c = va && vb ? orderAt(va, vb, differAt(va, vb, 0)) : va ? -1 : 1;
		const v = (c <= 0 ? va : vb) as TermView;
		if (!(c <= 0 ? fromA : fromB)) v.shared = -1;
		if (c <= 0) held.push(0, i);
		if (c >= 0) held.push(1, j);
		yield v;
		fromA = c <= 0;
		fromB = c >= 0;
		if (fromA) va = ++i < na ? a.view(i) : null;
		if (fromB) vb = ++j < nb ? (b as TermDict).view(j) : null;
	}
};

/** `unionDicts` of three dictionaries or more. */
const unionMany = function* (dicts: readonly TermDict[], held: number[]): Generator<TermView> {
	const k = dicts.length;
	const at = new Int32Array(k);
	const views = dicts.map((d) => (d.size ? d.view(0) : null));
	// Units each current term shares with the term given last (none yet: the empty term).
	const lcp = new Int32Array(k);
	const term: TermView = { codes: new Uint16Array(64), from: 0, length: 0, shared: 0 };
	for (;;) {
		// The first term: of two, the one sharing more with the last given; as many, compared from there.
		let w = -1;
		for (let j = 0; j < k; j++) {
			const v = views[j];
			if (!v) continue;
			if (w < 0) {
				w = j;
				continue;
			}
			const lj = lcp[j] as number;
			const lw = lcp[w] as number;
			if (lj > lw || (lj === lw && orderAt(v, views[w] as TermView, differAt(v, views[w] as TermView, lj)) < 0))
				w = j;
		}
		if (w < 0) return;
		const win = views[w] as TermView;
		const lw = lcp[w] as number;
		// The others' share with it, and the ones holding it too (in dictionary order, as the loop goes).
		held.length = 0;
		for (let j = 0; j < k; j++) {
			const v = views[j];
			if (!v) continue;
			if (j === w) {
				held.push(j, at[j] as number);
				continue;
			}
			const lj = lcp[j] as number;
			const d = lj === lw ? differAt(v, win, lj) : Math.min(lj, lw);
			lcp[j] = d;
			if (d === v.length && d === win.length) held.push(j, at[j] as number);
		}
		if (win.length > term.codes.length) term.codes = new Uint16Array(win.length * 2);
		for (let u = 0; u < win.length; u++) term.codes[u] = win.codes[win.from + u] as number;
		term.length = win.length;
		term.shared = lw;
		yield term;
		// The holders move on; a term in the same block says what it shares with the one before, which is this.
		for (let i = 0; i < held.length; i += 2) {
			const j = held[i] as number;
			const t = (at[j] as number) + 1;
			at[j] = t;
			if (t >= (dicts[j] as TermDict).size) {
				views[j] = null;
				continue;
			}
			const v = (dicts[j] as TermDict).view(t);
			views[j] = v;
			lcp[j] = v.shared >= 0 ? v.shared : differAt(v, term, 0);
		}
	}
};

/** A term dictionary over its stored sections. */
export class TermDict implements TermTable {
	private readonly text: Uint8Array;
	private readonly counts: Uint8Array;
	private readonly blocks: Uint32Array;
	private readonly endings: Uint8Array;
	/**
	 * The block whose first `decoded` terms are in `codes` (each from `starts[j]` to `starts[j + 1]`), and
	 * where its next term's bytes are.
	 */
	private textBlock = -1;
	private decoded = 0;
	private textPos = 0;
	private codes = new Uint16Array(512);
	private readonly starts = new Int32Array(BLOCK + 1);
	/** The block whose posting offsets are in `posts`. */
	private countBlock = -1;
	private readonly posts = new Float64Array(BLOCK + 1);
	private readonly dfs: Uint8Array;
	private readonly dfOver: Uint32Array;
	private readonly postings: Uint8Array;
	/** Bytes per stored ending. */
	private readonly width: number;
	/** How many endings are stored. */
	readonly endingCount: number;
	/** The view `view` gives. */
	private readonly current: TermView = { codes: this.codes, from: 0, length: 0, shared: -1 };
	/** Per term of the decoded block, the units it shares with the one before (-1 for the first). */
	private readonly shares = new Int32Array(BLOCK);
	/** The key a lookup compares with, as code units. */
	private key = new Uint16Array(64);

	/** Over its sections, and the postings of its segment (whose bytes say where a term held once ends). */
	constructor(
		readonly size: number,
		s: DictSections,
		postings: Uint8Array,
	) {
		this.text = s.text;
		this.dfs = s.dfs;
		this.dfOver = s.dfOver;
		this.counts = s.counts;
		this.blocks = s.blocks;
		this.endings = s.endings;
		this.postings = postings;
		this.width = endingWidth(size);
		this.endingCount = s.endings.length / this.width;
	}

	/** Bytes the dictionary takes in its segment. */
	get byteLength(): number {
		const s = [this.text, this.dfs, this.dfOver, this.counts, this.blocks, this.endings];
		return s.reduce((n, x) => n + x.byteLength, 0);
	}

	/** The `i`th stored ending: a term position. */
	ending(i: number): number {
		const e = this.endings;
		const at = i * this.width;
		const t = (e[at] as number) | ((e[at + 1] as number) << 8) | ((e[at + 2] as number) << 16);
		return this.width === 3 ? t : (t | ((e[at + 3] as number) << 24)) >>> 0;
	}

	/**
	 * Term `t`'s code units, `codes[from, from + length)` of the returned view (one per dictionary, reused):
	 * good until this dictionary reads past the term's block. For a merge, which reads every term in order
	 * and compares them as code units, making no strings.
	 */
	view(t: number): TermView {
		this.loadText(t);
		const j = t & IN_BLOCK;
		const v = this.current;
		v.codes = this.codes;
		v.from = this.starts[j] as number;
		v.length = (this.starts[j + 1] as number) - v.from;
		v.shared = this.shares[j] as number;
		return v;
	}

	term(t: number): string {
		this.loadText(t);
		const j = t & IN_BLOCK;
		const from = this.starts[j] as number;
		const to = this.starts[j + 1] as number;
		let s = "";
		// In runs: a string of tens of thousands of code units is past what one call takes.
		for (let i = from; i < to; i += 4096)
			s += String.fromCharCode.apply(null, this.codes.subarray(i, Math.min(to, i + 4096)) as unknown as number[]);
		return s;
	}

	units(t: number, out: Uint16Array): number {
		this.loadText(t);
		const j = t & IN_BLOCK;
		const from = this.starts[j] as number;
		const len = (this.starts[j + 1] as number) - from;
		const c = this.codes;
		for (let i = 0, n = Math.min(len, out.length); i < n; i++) out[i] = c[from + i] as number;
		return len;
	}

	df(t: number): number {
		const d = this.dfs[t] as number;
		if (d < DF_BYTE) return d;
		// A term held this often or more: its count by term, in order.
		const o = this.dfOver;
		let a = 0;
		let b = o.length >> 1;
		while (a < b) {
			const mid = (a + b) >>> 1;
			if ((o[2 * mid] as number) < t) a = mid + 1;
			else b = mid;
		}
		return o[2 * a + 1] as number;
	}

	/** Where term `t`'s postings start, and end. */
	postingStart(t: number): number {
		if (t >>> BLOCK_BITS !== this.countBlock) this.loadCounts(t >>> BLOCK_BITS);
		return this.posts[t & IN_BLOCK] as number;
	}

	postingEnd(t: number): number {
		if (t >>> BLOCK_BITS !== this.countBlock) this.loadCounts(t >>> BLOCK_BITS);
		return this.posts[(t & IN_BLOCK) + 1] as number;
	}

	lowerBound(key: string, lo = 0, hi = this.size): number {
		const n = key.length;
		if (n > this.key.length) this.key = new Uint16Array(n * 2);
		for (let i = 0; i < n; i++) this.key[i] = key.charCodeAt(i);
		return this.findKey(n, lo, hi);
	}

	after(t: number, n: number, lo: number, hi: number): number {
		if (n + 1 > this.key.length) this.key = new Uint16Array((n + 1) * 2);
		this.units(t, this.key);
		this.key[n] = 0xffff;
		return this.findKey(n + 1, lo, hi);
	}

	/** `lowerBound` of the key held in the first `n` units of `key`. */
	private findKey(n: number, lo: number, hi: number): number {
		if (lo >= hi) return lo;
		// The first block starting inside (lo, hi) whose first term is not below the key...
		let a = Math.floor(lo / BLOCK) + 1;
		let b = Math.ceil(hi / BLOCK);
		while (a < b) {
			const mid = (a + b) >>> 1;
			if (this.compareHead(mid, n) < 0) a = mid + 1;
			else b = mid;
		}
		// ...so the answer is in the terms before it, back to the block before it or to `lo`.
		const end = Math.min(hi, a * BLOCK);
		for (let t = Math.max(lo, (a - 1) * BLOCK); t < end; t++) {
			this.loadText(t);
			if (this.compareAt(t & IN_BLOCK, n) >= 0) return t;
		}
		return end;
	}

	*endingWith(word: string): Generator<number> {
		const key = reverse(word);
		let a = 0;
		let b = this.endingCount;
		while (a < b) {
			const mid = (a + b) >>> 1;
			if (this.endingOrder(this.ending(mid), key) < 0) a = mid + 1;
			else b = mid;
		}
		for (let i = a; i < this.endingCount; i++) {
			const t = this.ending(i);
			if (this.endingOrder(t, key) !== 0) return;
			yield t;
		}
	}

	/**
	 * Term `t` reversed (as `reverse` does) against `key`, read backwards from the decoded block: below 0
	 * when it sorts before the key, 0 when it starts with it, above 0 when it sorts after without.
	 */
	private endingOrder(t: number, key: string): number {
		this.loadText(t);
		const j = t & IN_BLOCK;
		const from = this.starts[j] as number;
		const c = this.codes;
		let i = (this.starts[j + 1] as number) - 1;
		let k = 0;
		while (k < key.length && i >= from) {
			const u = c[i] as number;
			const h = i > from ? (c[i - 1] as number) : 0;
			if (u >= 0xdc00 && u < 0xe000 && h >= 0xd800 && h < 0xdc00) {
				// A pair above U+FFFF reads high half first, as it is written.
				const d = h - key.charCodeAt(k++);
				if (d) return d;
				if (k === key.length) return 0;
				const e = u - key.charCodeAt(k++);
				if (e) return e;
				i -= 2;
			} else {
				const d = u - key.charCodeAt(k++);
				if (d) return d;
				i--;
			}
		}
		return k === key.length ? 0 : -1;
	}

	/**
	 * Block `k`'s first term against the key's first `m` units, read from the bytes (its length, then each
	 * code unit as `Bytes.units` wrote it): below 0 when it sorts first. With locals: a lookup reads 17.
	 */
	private compareHead(k: number, m: number): number {
		const key = this.key;
		const x = this.text;
		let p = this.blocks[k * ROW] as number;
		let b = x[p++] as number;
		let len = b & 0x7f;
		for (let sh = 7; b & 0x80; sh += 7) len |= ((b = x[p++] as number) & 0x7f) << sh;
		const n = Math.min(len, m);
		for (let i = 0; i < n; i++) {
			const v = x[p++] as number;
			let u = v;
			if (v >= 0xe0) {
				const w = x[p++] as number;
				u = ((v & 0x0f) << 12) | ((w & 0x3f) << 6) | ((x[p++] as number) & 0x3f);
			} else if (v >= 0x80) u = ((v & 0x1f) << 6) | ((x[p++] as number) & 0x3f);
			const d = u - (key[i] as number);
			if (d) return d;
		}
		return len - m;
	}

	/** The `j`th term of the decoded block against the key's first `m` units. */
	private compareAt(j: number, m: number): number {
		const from = this.starts[j] as number;
		const len = (this.starts[j + 1] as number) - from;
		const n = Math.min(len, m);
		const c = this.codes;
		const key = this.key;
		for (let i = 0; i < n; i++) {
			const d = (c[from + i] as number) - (key[i] as number);
			if (d) return d;
		}
		return len - m;
	}

	/** Decode the block holding term `t` into `codes` up to that term, unless it is there. */
	private loadText(t: number): void {
		const k = t >>> BLOCK_BITS;
		const j = t & IN_BLOCK;
		if (k !== this.textBlock) {
			this.textBlock = k;
			this.decoded = 0;
			this.textPos = this.blocks[k * ROW] as number;
			this.starts[0] = 0;
		}
		if (j < this.decoded) return;
		// Terms read at random cost half a block on average. Read with locals: this runs for every term read.
		const x = this.text;
		const starts = this.starts;
		let p = this.textPos;
		let at = starts[this.decoded] as number;
		for (let i = this.decoded; i <= j; i++) {
			let shared = 0;
			let added: number;
			const h = i ? (x[p++] as number) : SHARED_IN_BYTE << 4;
			if (h >> 4 < SHARED_IN_BYTE) {
				shared = h >> 4;
				added = h & 15;
			} else {
				if (i) {
					let b = x[p++] as number;
					shared = b & 0x7f;
					for (let sh = 7; b & 0x80; sh += 7) shared |= ((b = x[p++] as number) & 0x7f) << sh;
				}
				let b = x[p++] as number;
				added = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) added |= ((b = x[p++] as number) & 0x7f) << sh;
			}
			if (at + shared + added > this.codes.length) this.grow(at + shared + added);
			const c = this.codes;
			// `at` is where term i starts: right after term i - 1, whose first `shared` units it repeats.
			const from = i ? (starts[i - 1] as number) : 0;
			for (let u = 0; u < shared; u++) c[at++] = c[from + u] as number;
			for (let u = 0; u < added; u++) {
				// One code unit as `Bytes.units` wrote it.
				const v = x[p++] as number;
				if (v < 0x80) c[at++] = v;
				else if (v < 0xe0) c[at++] = ((v & 0x1f) << 6) | ((x[p++] as number) & 0x3f);
				else {
					const w = x[p++] as number;
					c[at++] = ((v & 0x0f) << 12) | ((w & 0x3f) << 6) | ((x[p++] as number) & 0x3f);
				}
			}
			starts[i + 1] = at;
			this.shares[i] = i ? shared : -1;
		}
		this.decoded = j + 1;
		this.textPos = p;
	}

	private grow(min: number): void {
		const next = new Uint16Array(Math.max(min, this.codes.length * 2));
		next.set(this.codes);
		this.codes = next;
	}

	/** Decode the counts of block `k`. */
	private loadCounts(k: number): void {
		const x = this.counts;
		const posts = this.posts;
		const dfs = this.dfs;
		const q = this.postings;
		let p = this.blocks[k * ROW + 1] as number;
		let at = this.blocks[k * ROW + 2] as number;
		posts[0] = at;
		const first = k * BLOCK;
		const n = Math.min(BLOCK, this.size - first);
		for (let j = 0; j < n; j++) {
			if (dfs[first + j] === 1) {
				// One posting: its value, and its count after it when the value's low bit says so.
				let b = q[at++] as number;
				const more = b & 1;
				while (b & 0x80) b = q[at++] as number;
				if (more) while ((q[at++] as number) & 0x80);
			} else {
				let b = x[p++] as number;
				let len = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) len |= ((b = x[p++] as number) & 0x7f) << sh;
				at += len >>> 0;
			}
			posts[j + 1] = at;
		}
		this.countBlock = k;
	}
}

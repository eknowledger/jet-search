import { endingMatters } from "../../engine/expand";
import { reverse, reverseUnits, type TermTable } from "../../engine/terms";
import { Bytes, readUnit, U32, unitBytes } from "./bytes";
import { DictCursor } from "./cursor";
import type { PostingSource } from "./source";
import { cheap, reversedKeySteps, sortedOrder, type UnitKeys } from "./steps";

/**
 * The files index's term dictionary, read from its bytes as terms are touched: nothing is decoded when a
 * segment opens, and a term is a string only while a query holds it. Terms are in UTF-16 code-unit order,
 * cut in blocks of `BLOCK`:
 *
 *   text     per block: its first term whole (its length, then its code units), then each next term as
 *            a header and the code units it adds to those it shares with the one before (each unit in one
 *            to three bytes); the header is one byte, the units shared in its high half and the units
 *            added in its low, when they are under 15 and 16; else a byte with 15 in its high half, then
 *            both as varints
 *   dfs      per term, the entries holding it in a byte (255: as many or more, and the term with its
 *            count in `dfOver`, by term)
 *   counts   per block: per term held more than once, the bytes of its postings (a varint); a term held
 *            once has one posting, whose bytes say where it ends
 *   blocks   per block: where its text and counts start, and where its first term's postings start
 *   endings  the terms a lookup by ending can find (see `endingMatters`), sorted by reversed spelling,
 *            three bytes each (four for more than 2^24 terms)
 *   heads    per code unit the reversed endings start with, in order: the unit and the first ending
 *            starting with it, so a lookup by ending reads only those (a character alone, none at all)
 *
 * Which terms are endings is stored: changing `endingMatters` (or the limits and `cjkChar` it reads)
 * changes the bytes a build writes, so it needs `DOC_INDEX_VERSION` bumped, as any change of this layout
 * does. The files index layout test pins the bytes of a build per version.
 *
 * A lookup by key searches the blocks' first terms, then reads one block. The last block read is kept
 * decoded, so terms read in order cost a block each 16 terms.
 */

/** Terms per block (a power of two): a lookup reads one; 32 saves 2% of the dictionary and doubles that read. */
const BLOCK_BITS = 4;
export const BLOCK = 1 << BLOCK_BITS;
export const IN_BLOCK = BLOCK - 1;
/** Numbers per row of `blocks`: text offset, counts offset, postings offset. */
export const ROW = 3;

/** Counts this big or bigger are kept in `dfOver`. */
export const DF_BYTE = 255;
/** A term header in one byte: the units shared in the high half, below this, the units added in the low. */
const SHARED_IN_BYTE = 15;

/**
 * A term's header in `text`: for a block's first term (`shared` -1) its length, else the units it shares
 * with the term before and the units it adds (one byte when they are under 15 and 16).
 */
const writeHeader = (w: Bytes, shared: number, length: number): void => {
	if (shared < 0) w.varint(length);
	else if (shared < SHARED_IN_BYTE && length - shared < 16) w.byte((shared << 4) | (length - shared));
	else {
		w.byte(SHARED_IN_BYTE << 4);
		w.varint(shared);
		w.varint(length - shared);
	}
};

/** A header `readHeader` read: the units shared (0 for a block's first term) and added. */
export const header = new Int32Array(2);

/**
 * The header `writeHeader` wrote at `x[p]` (`first`: a block's first term's), into `header`; returns
 * where the term's added units begin.
 */
export const readHeader = (x: Uint8Array, p: number, first: boolean): number => {
	let shared = 0;
	let added: number;
	const h = first ? SHARED_IN_BYTE << 4 : (x[p++] as number);
	if (h >> 4 < SHARED_IN_BYTE) {
		shared = h >> 4;
		added = h & 15;
	} else {
		if (!first) {
			let b = x[p++] as number;
			shared = b & 0x7f;
			for (let sh = 7; b & 0x80; sh += 7) shared |= ((b = x[p++] as number) & 0x7f) << sh;
		}
		let b = x[p++] as number;
		added = b & 0x7f;
		for (let sh = 7; b & 0x80; sh += 7) added |= ((b = x[p++] as number) & 0x7f) << sh;
	}
	header[0] = shared;
	header[1] = added;
	return p;
};

/** Bytes per stored ending for a dictionary of `size` terms: three hold the positions below 2^24. */
const endingWidth = (size: number): number => (size > 0x1000000 ? 4 : 3);

/** The sections of a dictionary, as they are stored. */
export type DictSections = {
	text: Uint8Array;
	dfs: Uint8Array;
	dfOver: Uint32Array;
	counts: Uint8Array;
	blocks: Uint32Array;
	endings: Uint8Array;
	heads: Uint32Array;
};

/** Write a dictionary: terms in order with their counts and posting lengths, then the endings. */
export class DictWriter {
	private readonly text = new Bytes(1 << 16);
	private readonly dfs = new Bytes(1 << 14);
	private readonly dfOver = new U32(64);
	private readonly counts = new Bytes(1 << 14);
	private readonly blocks = new U32(1 << 10);
	/** The last term's code units (kept by `addUnits`). */
	private prev = new Uint16Array(64);
	private prevLength = 0;
	private posting = 0;
	/** How terms are added: by `addUnits` or by `addFrom`, never both (each knows the term before its own way). */
	private source: "units" | "cursor" | null = null;
	size = 0;

	/**
	 * The next term (above the last one), as code units `codes[from, from + length)`, the entries holding it
	 * and the bytes of its postings.
	 */
	addUnits(codes: Uint16Array, from: number, length: number, df: number, postingBytes: number): void {
		this.from("units");
		const w = this.text;
		// The units this term shares with the one before (-1 for a block's first).
		let c = -1;
		if (this.size % BLOCK === 0) this.blockStarts();
		else {
			const p = this.prev;
			const lim = Math.min(this.prevLength, length);
			c = 0;
			while (c < lim && p[c] === codes[from + c]) c++;
		}
		writeHeader(w, c, length);
		if (c < 0) c = 0;
		w.units(codes, from + c, from + length);
		// Kept as the one before the next: its first `c` units are there already.
		if (length > this.prev.length) {
			const next = new Uint16Array(length * 2);
			next.set(this.prev.subarray(0, c));
			this.prev = next;
		}
		for (let i = c; i < length; i++) this.prev[i] = codes[from + i] as number;
		this.prevLength = length;
		this.count(df, postingBytes);
	}

	/**
	 * The current term of a merge's `cursor`, which shares `shared` units with the term added before (as a
	 * merge knows them; `addUnits` is not mixed with this). When that is what it shares with the term before
	 * it in its own dictionary, its added units' bytes are copied as they are.
	 */
	addFrom(cursor: DictCursor, shared: number, df: number, postingBytes: number): void {
		this.from("cursor");
		const w = this.text;
		const length = cursor.length;
		const first = this.size % BLOCK === 0;
		if (first) this.blockStarts();
		writeHeader(w, first ? -1 : shared, length);
		const c = first ? 0 : shared;
		if (c === cursor.shared) w.copy(cursor.textBytes, cursor.textFrom, cursor.textTo);
		else w.units(cursor.units, c, length);
		this.count(df, postingBytes);
	}

	private from(source: "units" | "cursor"): void {
		if (this.source !== source && this.source !== null)
			throw new Error("a dictionary's terms are added by addUnits or by addFrom, not both");
		this.source = source;
	}

	/** A new block's row: where its text, counts and postings start. */
	private blockStarts(): void {
		this.blocks.push(this.text.length);
		this.blocks.push(this.counts.length);
		this.blocks.push(this.posting);
	}

	/** A term's count and posting length. */
	private count(df: number, postingBytes: number): void {
		this.dfs.byte(Math.min(df, DF_BYTE));
		if (df >= DF_BYTE) {
			this.dfOver.push(this.size);
			this.dfOver.push(df);
		}
		if (df !== 1) this.counts.varint(postingBytes);
		this.posting += postingBytes;
		this.size++;
	}

	/** The sections, with the endings as `packEndings` wrote them. */
	finish({ endings, heads }: PackedEndings): DictSections {
		// A last row: where everything ends.
		this.blocks.push(this.text.length);
		this.blocks.push(this.counts.length);
		this.blocks.push(this.posting);
		return {
			text: this.text.view(),
			dfs: this.dfs.view(),
			dfOver: this.dfOver.view(),
			counts: this.counts.view(),
			blocks: this.blocks.view(),
			endings,
			heads,
		};
	}
}

/** Terms looked at per step while the endings are picked out. */
const PICK_STEP = 20_000;

/** A dictionary's endings as it stores them: the term positions, and where each first unit's begin. */
export type PackedEndings = { endings: Uint8Array; heads: Uint32Array };

/**
 * Endings `positions[order[k]]` for each k, reversed spellings `reversed` sorted by `order`, as a
 * dictionary of `size` terms stores them, in steps.
 */
export const packEndings = function* (
	reversed: UnitKeys,
	positions: Uint32Array,
	order: Int32Array,
	size: number,
	chunk: number,
): Generator<void, PackedEndings> {
	const width = endingWidth(size);
	const n = order.length;
	const endings = new Uint8Array(n * width);
	const heads = new U32(256);
	const { units, starts } = reversed;
	let head = -1;
	for (let i = 0; i < n;) {
		for (const end = Math.min(n, i + cheap(chunk)); i < end; i++) {
			const k = order[i] as number;
			const t = positions[k] as number;
			const at = i * width;
			endings[at] = t & 0xff;
			endings[at + 1] = (t >>> 8) & 0xff;
			endings[at + 2] = (t >>> 16) & 0xff;
			if (width === 4) endings[at + 3] = t >>> 24;
			const unit = units[starts[k] as number] as number;
			if (unit !== head) {
				heads.push(unit);
				heads.push(i);
				head = unit;
			}
		}
		if (i < n) yield;
	}
	return { endings, heads: heads.view().slice() };
};

/**
 * The endings of a dictionary of the terms in `keys`, in dictionary order through `order` (term k is key
 * `order[k]`; none: the keys are in that order), packed: the positions a lookup by ending can find,
 * sorted by reversed spelling, in steps of about `chunk` units looked at.
 */
export const endingSteps = function* (
	keys: UnitKeys,
	order: Int32Array | null,
	chunk: number,
): Generator<void, PackedEndings> {
	const { units, starts, ends } = keys;
	const T = starts.length;
	// The endings' positions in the dictionary, and their keys.
	const positions = new U32(1 << 12);
	const ids = new U32(1 << 12);
	for (let t = 0; t < T; t++) {
		const id = order ? (order[t] as number) : t;
		if (endingMatters(units, starts[id] as number, ends[id] as number)) {
			positions.push(t);
			ids.push(id);
		}
		if (t % PICK_STEP === PICK_STEP - 1) yield;
	}
	const reversed = yield* reversedKeySteps(keys, ids.view(), chunk);
	const sorted = yield* sortedOrder(reversed, chunk);
	return yield* packEndings(reversed, positions.view(), sorted, T, chunk);
};

/** A term dictionary over its stored sections. */
export class TermDict implements TermTable {
	private readonly text: Uint8Array;
	private readonly counts: Uint8Array;
	private readonly blocks: Uint32Array;
	private readonly endings: Uint8Array;
	private readonly heads: Uint32Array;
	/**
	 * The block whose first `decoded` terms are in `codes` (each from `starts[j]` to `starts[j + 1]`), and
	 * where its next term's bytes are.
	 */
	private textBlock = -1;
	private decoded = 0;
	private textPos = 0;
	private codes = new Uint16Array(512);
	private readonly starts = new Int32Array(BLOCK + 1);
	/**
	 * The block whose first `countsDecoded` terms' posting offsets are in `posts` (term j's from
	 * `posts[j]` to `posts[j + 1]`), and where its counts read on.
	 */
	private countBlock = -1;
	private countsDecoded = 0;
	private countPos = 0;
	private readonly posts = new Uint32Array(BLOCK + 1);
	private readonly dfs: Uint8Array;
	private readonly dfOver: Uint32Array;
	private readonly postings: Pick<PostingSource, "skip">;
	/** Bytes per stored ending. */
	private readonly width: number;
	/** How many endings are stored. */
	readonly endingCount: number;
	/** The key a lookup compares with, as code units. */
	private key = new Uint16Array(64);
	/** A term reversed, for a lookup by ending. */
	private reversed = new Uint16Array(64);

	/** Over its sections, and the postings of its segment (whose bytes say where a term held once ends). */
	constructor(
		readonly size: number,
		private readonly s: DictSections,
		postings: Pick<PostingSource, "skip">,
	) {
		this.text = s.text;
		this.dfs = s.dfs;
		this.dfOver = s.dfOver;
		this.counts = s.counts;
		this.blocks = s.blocks;
		this.endings = s.endings;
		this.heads = s.heads;
		this.postings = postings;
		this.width = endingWidth(size);
		this.endingCount = s.endings.length / this.width;
	}

	/**
	 * A reader of its own over the same sections, for a walk that gives way between steps (queries read
	 * through this one meanwhile, and move its decoded blocks).
	 */
	fork(): TermDict {
		return new TermDict(this.size, this.s, this.postings);
	}

	/** A cursor reading every term in order, of its own, its postings through `postings` (in order too): for a merge. */
	cursor(postings: Pick<PostingSource, "skip">): DictCursor {
		return new DictCursor(this.s, this.size, postings);
	}

	/** Bytes the dictionary takes in its segment. */
	get byteLength(): number {
		const s = [this.text, this.dfs, this.dfOver, this.counts, this.blocks, this.endings, this.heads];
		return s.reduce((n, x) => n + x.byteLength, 0);
	}

	/** The `i`th stored ending: a term position. */
	ending(i: number): number {
		const e = this.endings;
		const at = i * this.width;
		const t = (e[at] as number) | ((e[at + 1] as number) << 8) | ((e[at + 2] as number) << 16);
		return this.width === 3 ? t : (t | ((e[at + 3] as number) << 24)) >>> 0;
	}

	term(t: number): string {
		this.loadText(t);
		const j = t & IN_BLOCK;
		const from = this.starts[j] as number;
		const to = this.starts[j + 1] as number;
		const c = this.codes;
		let s = "";
		// A short term a unit at a time (V8 keeps a string under 13 units flat), five times as fast for
		// two units as one call; a longer one in runs: a string of tens of thousands of units is past what
		// one call takes.
		if (to - from < 13) for (let i = from; i < to; i++) s += String.fromCharCode(c[i] as number);
		else
			for (let i = from; i < to; i += 4096)
				s += String.fromCharCode.apply(null, c.subarray(i, Math.min(to, i + 4096)) as unknown as number[]);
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
		if (t >>> BLOCK_BITS !== this.countBlock || (t & IN_BLOCK) >= this.countsDecoded) this.loadCounts(t);
		return this.posts[t & IN_BLOCK] as number;
	}

	postingEnd(t: number): number {
		if (t >>> BLOCK_BITS !== this.countBlock || (t & IN_BLOCK) >= this.countsDecoded) this.loadCounts(t);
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
		if (key.length) {
			// The endings starting with the key's first unit: all of them for a key of one.
			const h = this.heads;
			const unit = key.charCodeAt(0);
			let lo = 0;
			let hi = h.length >> 1;
			while (lo < hi) {
				const mid = (lo + hi) >>> 1;
				if ((h[2 * mid] as number) < unit) lo = mid + 1;
				else hi = mid;
			}
			if (lo === h.length >> 1 || h[2 * lo] !== unit) return;
			a = h[2 * lo + 1] as number;
			b = lo + 1 < h.length >> 1 ? (h[2 * lo + 3] as number) : this.endingCount;
			if (key.length === 1) {
				for (let i = a; i < b; i++) yield this.ending(i);
				return;
			}
		}
		const end = b;
		while (a < b) {
			const mid = (a + b) >>> 1;
			if (this.endingOrder(this.ending(mid), key) < 0) a = mid + 1;
			else b = mid;
		}
		for (let i = a; i < end; i++) {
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
		const to = this.starts[j + 1] as number;
		if (to - from > this.reversed.length) this.reversed = new Uint16Array(2 * (to - from));
		const r = this.reversed;
		const n = reverseUnits(this.codes, from, to, r, 0);
		const m = Math.min(n, key.length);
		for (let k = 0; k < m; k++) {
			const d = (r[k] as number) - key.charCodeAt(k);
			if (d) return d;
		}
		return m === key.length ? 0 : -1;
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
			const d = readUnit(x, p) - (key[i] as number);
			if (d) return d;
			p += unitBytes(x[p] as number);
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
			p = readHeader(x, p, i === 0);
			const shared = header[0] as number;
			const added = header[1] as number;
			if (at + shared + added > this.codes.length) this.grow(at + shared + added);
			const c = this.codes;
			// `at` is where term i starts: right after term i - 1, whose first `shared` units it repeats.
			const from = i ? (starts[i - 1] as number) : 0;
			for (let u = 0; u < shared; u++) c[at++] = c[from + u] as number;
			for (let u = 0; u < added; u++) {
				c[at++] = readUnit(x, p);
				p += unitBytes(x[p] as number);
			}
			starts[i + 1] = at;
		}
		this.decoded = j + 1;
		this.textPos = p;
	}

	private grow(min: number): void {
		const next = new Uint16Array(Math.max(min, this.codes.length * 2));
		next.set(this.codes);
		this.codes = next;
	}

	/** Decode the posting offsets of term `t`'s block up to `t` (on from those decoded already). */
	private loadCounts(t: number): void {
		const k = t >>> BLOCK_BITS;
		const posts = this.posts;
		if (k !== this.countBlock) {
			this.countBlock = k;
			this.countsDecoded = 0;
			this.countPos = this.blocks[k * ROW + 1] as number;
			posts[0] = this.blocks[k * ROW + 2] as number;
		}
		const x = this.counts;
		const dfs = this.dfs;
		const q = this.postings;
		const first = k * BLOCK;
		let p = this.countPos;
		let at = posts[this.countsDecoded] as number;
		for (let j = this.countsDecoded, last = t & IN_BLOCK; j <= last; j++) {
			if (dfs[first + j] === 1) at = q.skip(at);
			else {
				let b = x[p++] as number;
				let len = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) len |= ((b = x[p++] as number) & 0x7f) << sh;
				at += len >>> 0;
			}
			posts[j + 1] = at;
		}
		this.countsDecoded = (t & IN_BLOCK) + 1;
		this.countPos = p;
	}
}

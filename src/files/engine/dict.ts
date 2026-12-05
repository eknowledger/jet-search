import { endingMatters } from "../../engine/expand";
import { reverse, type TermTable } from "../../engine/terms";
import { Bytes, U32 } from "./bytes";
import { type Order, sortedOrder } from "./steps";

/**
 * The files index's term dictionary, read from its bytes as terms are touched: nothing is decoded when a
 * segment opens, and a term is a string only while a query holds it. Terms are in UTF-16 code-unit order,
 * cut in blocks of `BLOCK`:
 *
 *   text     per block: its first term whole (length, code units), then each next term as the code units
 *            it shares with the one before, how many it adds and those (each unit in one to three bytes)
 *   counts   per block: per term, the entries holding it and the bytes of its postings (varints)
 *   blocks   per block: where its text and counts start, and where its first term's postings start
 *   endings  the terms a lookup by ending can find (see `endingMatters`), sorted by reversed spelling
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

/** The sections of a dictionary, as they are stored. */
export type DictSections = { text: Uint8Array; counts: Uint8Array; blocks: Uint32Array; endings: Uint32Array };

/** Write a dictionary: terms in order with their counts and posting lengths, then the endings. */
export class DictWriter {
	private readonly text = new Bytes(1 << 16);
	private readonly counts = new Bytes(1 << 14);
	private readonly blocks = new U32(1 << 10);
	private prev = "";
	private posting = 0;
	size = 0;

	/** The next term (above the last one), the entries holding it and the bytes of its postings. */
	add(term: string, df: number, postingBytes: number): void {
		const w = this.text;
		if (this.size % BLOCK === 0) {
			this.blocks.push(w.length);
			this.blocks.push(this.counts.length);
			this.blocks.push(this.posting);
			w.varint(term.length);
			for (let i = 0; i < term.length; i++) w.unit(term.charCodeAt(i));
		} else {
			const p = this.prev;
			const lim = Math.min(p.length, term.length);
			let c = 0;
			while (c < lim && p.charCodeAt(c) === term.charCodeAt(c)) c++;
			w.varint(c);
			w.varint(term.length - c);
			for (let i = c; i < term.length; i++) w.unit(term.charCodeAt(i));
		}
		this.counts.varint(df);
		this.counts.varint(postingBytes);
		this.posting += postingBytes;
		this.prev = term;
		this.size++;
	}

	/** The sections, with the endings (term positions sorted by their reversed spelling). */
	finish(endings: Uint32Array): DictSections {
		// A last row: where everything ends.
		this.blocks.push(this.text.length);
		this.blocks.push(this.counts.length);
		this.blocks.push(this.posting);
		return { text: this.text.view(), counts: this.counts.view(), blocks: this.blocks.view(), endings };
	}
}

/**
 * Compare by reversed spelling, as `reverse(a)` and `reverse(b)` compare, without making them: both read
 * backwards a code point at a time.
 */
export const byEnding: Order = (a, b) => {
	let i = a.length;
	let j = b.length;
	let lowA = -1;
	let lowB = -1;
	for (;;) {
		let x = -1;
		if (lowA >= 0) {
			x = lowA;
			lowA = -1;
		} else if (i > 0) {
			x = a.charCodeAt(--i);
			const h = i > 0 ? a.charCodeAt(i - 1) : 0;
			if (x >= 0xdc00 && x < 0xe000 && h >= 0xd800 && h < 0xdc00) {
				lowA = x;
				x = h;
				i--;
			}
		}
		let y = -1;
		if (lowB >= 0) {
			y = lowB;
			lowB = -1;
		} else if (j > 0) {
			y = b.charCodeAt(--j);
			const h = j > 0 ? b.charCodeAt(j - 1) : 0;
			if (y >= 0xdc00 && y < 0xe000 && h >= 0xd800 && h < 0xdc00) {
				lowB = y;
				y = h;
				j--;
			}
		}
		if (x !== y) return x - y;
		if (x < 0) return 0;
	}
};

/** Terms looked at per step while the endings are picked out. */
const PICK_STEP = 20_000;

/**
 * Of sorted `terms`, the positions a lookup by ending can find, sorted by reversed spelling, in steps of
 * about `chunk` comparisons.
 */
export const endingSteps = function* (terms: readonly string[], chunk: number): Generator<void, Uint32Array> {
	const ids: number[] = [];
	const keys: string[] = [];
	for (let t = 0; t < terms.length; t++) {
		const term = terms[t] as string;
		if (endingMatters(term)) {
			ids.push(t);
			keys.push(reverse(term));
		}
		if (t % PICK_STEP === PICK_STEP - 1) yield;
	}
	const order = yield* sortedOrder(keys, chunk);
	return Uint32Array.from(order, (i) => ids[i] as number);
};

/** A term dictionary over its stored sections. */
export class TermDict implements TermTable {
	private readonly text: Uint8Array;
	private readonly counts: Uint8Array;
	private readonly blocks: Uint32Array;
	private readonly endings: Uint32Array;
	/**
	 * The block whose first `decoded` terms are in `codes` (each from `starts[j]` to `starts[j + 1]`), and
	 * where its next term's bytes are.
	 */
	private textBlock = -1;
	private decoded = 0;
	private textPos = 0;
	private codes = new Uint16Array(512);
	private readonly starts = new Int32Array(BLOCK + 1);
	/** The block whose counts are in `dfs` and posting offsets in `posts`. */
	private countBlock = -1;
	private readonly dfs = new Uint32Array(BLOCK);
	private readonly posts = new Float64Array(BLOCK + 1);
	/** Read position in `text` or `counts`. */
	private pos = 0;

	constructor(
		readonly size: number,
		s: DictSections,
	) {
		this.text = s.text;
		this.counts = s.counts;
		this.blocks = s.blocks;
		this.endings = s.endings;
	}

	/** Bytes the dictionary takes in its segment. */
	get byteLength(): number {
		return this.text.byteLength + this.counts.byteLength + this.blocks.byteLength + this.endings.byteLength;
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
		if (t >>> BLOCK_BITS !== this.countBlock) this.loadCounts(t >>> BLOCK_BITS);
		return this.dfs[t & IN_BLOCK] as number;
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
		if (lo >= hi) return lo;
		// The first block starting inside (lo, hi) whose first term is not below the key...
		let a = Math.floor(lo / BLOCK) + 1;
		let b = Math.ceil(hi / BLOCK);
		while (a < b) {
			const mid = (a + b) >>> 1;
			if (this.compareHead(mid, key) < 0) a = mid + 1;
			else b = mid;
		}
		// ...so the answer is in the terms before it, back to the block before it or to `lo`.
		const end = Math.min(hi, a * BLOCK);
		for (let t = Math.max(lo, (a - 1) * BLOCK); t < end; t++) {
			this.loadText(t);
			if (this.compareAt(t & IN_BLOCK, key) >= 0) return t;
		}
		return end;
	}

	*endingWith(word: string): Generator<number> {
		const key = reverse(word);
		const e = this.endings;
		let a = 0;
		let b = e.length;
		while (a < b) {
			const mid = (a + b) >>> 1;
			if (this.endingOrder(e[mid] as number, key) < 0) a = mid + 1;
			else b = mid;
		}
		for (let i = a; i < e.length; i++) {
			const t = e[i] as number;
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

	/** The endings as stored: term positions sorted by reversed spelling (for a merge). */
	get endingList(): Uint32Array {
		return this.endings;
	}

	private varint(bytes: Uint8Array): number {
		let b = bytes[this.pos++] as number;
		let v = b & 0x7f;
		for (let sh = 7; b & 0x80; sh += 7) v |= ((b = bytes[this.pos++] as number) & 0x7f) << sh;
		return v >>> 0;
	}

	/**
	 * Block `k`'s first term against `key`, read from the bytes (its length, then each code unit as
	 * `Bytes.unit` wrote it): below 0 when it sorts first. With locals: a lookup reads 17 of them.
	 */
	private compareHead(k: number, key: string): number {
		const x = this.text;
		let p = this.blocks[k * ROW] as number;
		let b = x[p++] as number;
		let len = b & 0x7f;
		for (let sh = 7; b & 0x80; sh += 7) len |= ((b = x[p++] as number) & 0x7f) << sh;
		const n = Math.min(len, key.length);
		for (let i = 0; i < n; i++) {
			const v = x[p++] as number;
			let u = v;
			if (v >= 0xe0) {
				const w = x[p++] as number;
				u = ((v & 0x0f) << 12) | ((w & 0x3f) << 6) | ((x[p++] as number) & 0x3f);
			} else if (v >= 0x80) u = ((v & 0x1f) << 6) | ((x[p++] as number) & 0x3f);
			const d = u - key.charCodeAt(i);
			if (d) return d;
		}
		return len - key.length;
	}

	/** The `j`th term of the decoded block against `key`. */
	private compareAt(j: number, key: string): number {
		const from = this.starts[j] as number;
		const len = (this.starts[j + 1] as number) - from;
		const n = Math.min(len, key.length);
		const c = this.codes;
		for (let i = 0; i < n; i++) {
			const d = (c[from + i] as number) - key.charCodeAt(i);
			if (d) return d;
		}
		return len - key.length;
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
			if (i) {
				let b = x[p++] as number;
				shared = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) shared |= ((b = x[p++] as number) & 0x7f) << sh;
			}
			let b = x[p++] as number;
			let added = b & 0x7f;
			for (let sh = 7; b & 0x80; sh += 7) added |= ((b = x[p++] as number) & 0x7f) << sh;
			if (at + shared + added > this.codes.length) this.grow(at + shared + added);
			const c = this.codes;
			// `at` is where term i starts: right after term i - 1, whose first `shared` units it repeats.
			const from = i ? (starts[i - 1] as number) : 0;
			for (let u = 0; u < shared; u++) c[at++] = c[from + u] as number;
			for (let u = 0; u < added; u++) {
				// One code unit as `Bytes.unit` wrote it.
				const v = x[p++] as number;
				if (v < 0x80) c[at++] = v;
				else if (v < 0xe0) c[at++] = ((v & 0x1f) << 6) | ((x[p++] as number) & 0x3f);
				else {
					const w = x[p++] as number;
					c[at++] = ((v & 0x0f) << 12) | ((w & 0x3f) << 6) | ((x[p++] as number) & 0x3f);
				}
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

	/** Decode the counts of block `k`. */
	private loadCounts(k: number): void {
		this.pos = this.blocks[k * ROW + 1] as number;
		this.posts[0] = this.blocks[k * ROW + 2] as number;
		const n = Math.min(BLOCK, this.size - k * BLOCK);
		for (let j = 0; j < n; j++) {
			this.dfs[j] = this.varint(this.counts);
			this.posts[j + 1] = (this.posts[j] as number) + this.varint(this.counts);
		}
		this.countBlock = k;
	}
}

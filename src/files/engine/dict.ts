import { endingMatters } from "../../engine/expand";
import { reverse, type TermTable } from "../../engine/terms";
import { Bytes, U32 } from "./bytes";
import { sortedOrder, type UnitRun } from "./steps";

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
/** Code units turned into a string per call, at most: a call takes only so many arguments. */
const RUN = 4096;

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
			w.units(term, 0);
		} else {
			const p = this.prev;
			const lim = Math.min(p.length, term.length);
			let c = 0;
			while (c < lim && p.charCodeAt(c) === term.charCodeAt(c)) c++;
			w.varint(c);
			w.varint(term.length - c);
			w.units(term, c);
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
 * Code units as one string. TextDecoder reads UTF-16 seven times as fast as building it by hand, but it
 * would replace a lone surrogate, so a run holding one is built by hand.
 */
const textOf = (units: Uint16Array, n: number): string => {
	let alone = false;
	for (let i = 0; i < n && !alone; i++) {
		const u = units[i] as number;
		if (u < 0xd800 || u >= 0xe000) continue;
		if (u < 0xdc00 && i + 1 < n && (units[i + 1] as number) >= 0xdc00 && (units[i + 1] as number) < 0xe000) i++;
		else alone = true;
	}
	if (!alone) return utf16.decode(units.subarray(0, n));
	let s = "";
	for (let i = 0; i < n; i += RUN)
		s += String.fromCharCode.apply(null, units.subarray(i, Math.min(n, i + RUN)) as unknown as number[]);
	return s;
};
const utf16 = new TextDecoder("utf-16le");

/** `text` cut at `ends` (each piece starts where the one before ends), pieces [from, to) pushed to `out`. */
const cut = (text: string, ends: Uint32Array, from: number, to: number, out: string[]): void => {
	for (let i = from, at = from ? (ends[from - 1] as number) : 0; i < to; i++) {
		out.push(text.slice(at, ends[i]));
		at = ends[i] as number;
	}
};

/** Terms `ids` of a run of code units (cut at `ends`), each reversed as `reverse` does, into one run. */
const reversedRun = (units: Uint16Array, ends: Uint32Array, ids: Uint32Array): UnitRun => {
	let size = 0;
	for (let j = 0; j < ids.length; j++) {
		const t = ids[j] as number;
		size += (ends[t] as number) - (t ? (ends[t - 1] as number) : 0);
	}
	const out = new Uint16Array(size);
	const at = new Uint32Array(ids.length);
	let k = 0;
	for (let j = 0; j < ids.length; j++) {
		const t = ids[j] as number;
		const from = t ? (ends[t - 1] as number) : 0;
		for (let i = (ends[t] as number) - 1; i >= from; i--) {
			const c = units[i] as number;
			const h = i > from ? (units[i - 1] as number) : 0;
			if (c >= 0xdc00 && c < 0xe000 && h >= 0xd800 && h < 0xdc00) {
				out[k++] = h;
				i--;
			}
			out[k++] = c;
		}
		at[j] = k;
	}
	return { units: out, ends: at };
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
	/** The key a lookup compares with, as code units. */
	private key = new Uint16Array(64);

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

	/**
	 * What a merge reads of the dictionary, decoded at once: every term as a string, and the stored endings'
	 * terms each reversed (as `reverse` does), as one run of code units. Decoded block by block into one
	 * run, made one string and cut, as a string each would cost three times as long; in steps of about
	 * `chunk` terms. Held only while the merge runs.
	 */
	*decodeSteps(chunk: number): Generator<void, { terms: string[]; endings: UnitRun }> {
		const run = { units: new Uint16Array(Math.max(1024, this.text.byteLength * 2)), n: 0 };
		// Where each term ends in the run (it starts where the one before ends).
		const ends = new Uint32Array(this.size);
		// Whole blocks per step.
		const blocks = Math.max(BLOCK, chunk - (chunk % BLOCK));
		for (let t = 0; t < this.size; t += blocks) {
			this.appendBlocks(t, Math.min(this.size, t + blocks), run, ends);
			yield;
		}
		const all = textOf(run.units, run.n);
		yield;
		const terms: string[] = [];
		for (let t = 0; t < this.size; t += chunk) {
			cut(all, ends, t, Math.min(this.size, t + chunk), terms);
			yield;
		}
		const endings = reversedRun(run.units, ends, this.endings);
		yield;
		return { terms, endings };
	}

	/** The code units of terms [from, to) (`from` starting a block) appended to `run`, and where each ends. */
	private appendBlocks(from: number, to: number, run: { units: Uint16Array; n: number }, ends: Uint32Array): void {
		for (let t = from; t < to; t += BLOCK) {
			const last = Math.min(to, t + BLOCK) - 1;
			this.loadText(last);
			const len = this.starts[(last & IN_BLOCK) + 1] as number;
			if (run.n + len > run.units.length) {
				const next = new Uint16Array(Math.max(run.n + len, run.units.length * 2));
				next.set(run.units.subarray(0, run.n));
				run.units = next;
			}
			const u = run.units;
			const c = this.codes;
			for (let i = 0; i < len; i++) u[run.n + i] = c[i] as number;
			for (let j = t; j <= last; j++) ends[j] = run.n + (this.starts[(j & IN_BLOCK) + 1] as number);
			run.n += len;
		}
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
		const dfs = this.dfs;
		const posts = this.posts;
		let p = this.blocks[k * ROW + 1] as number;
		let at = this.blocks[k * ROW + 2] as number;
		posts[0] = at;
		const n = Math.min(BLOCK, this.size - k * BLOCK);
		for (let j = 0; j < n; j++) {
			let b = x[p++] as number;
			let df = b & 0x7f;
			for (let sh = 7; b & 0x80; sh += 7) df |= ((b = x[p++] as number) & 0x7f) << sh;
			dfs[j] = df;
			b = x[p++] as number;
			let len = b & 0x7f;
			for (let sh = 7; b & 0x80; sh += 7) len |= ((b = x[p++] as number) & 0x7f) << sh;
			at += len >>> 0;
			posts[j + 1] = at;
		}
		this.countBlock = k;
	}
}

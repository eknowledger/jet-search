import { detectLanguages } from "../../engine/language";
import { TermArray } from "../../engine/terms";

/**
 * The files index: segments of units. A unit is one page, slide, sheet block or chapter slice of a
 * file, or the file's meta unit (its name, folders and properties). Postings point at units; a file's
 * units are contiguous, so a file's score is summed from its pages in the same pass. Segments hold file
 * ids, never paths: a rename touches only the files table. Pure: runs in the worker and in tests.
 *
 * One ArrayBuffer of sections at 8-byte-aligned offsets recorded in the header (as the notes index):
 *
 *   terms      sorted (UTF-16 code units), one UTF-8 string + code-unit offsets; df = units per term
 *   postings   per term, per unit: varint(gap * 2 + (tf > 1)), then varint(tf - 2) only when tf > 1
 *   units      length (terms), file (index in this segment), number (page; 0 for meta), kind
 *   files      first unit, id, kind, mtime, size, page count, length (terms in all its units), languages (a
 *              bit per language with word forms its pages can be in)
 *   stats      sums and counts of unit and file lengths, so segments combine their averages exactly
 *
 * No positions and no stemming at build. Merging copies postings byte for byte (only the first value of
 * each list is rewritten), so a merge is identical to a build from the same files.
 */

/**
 * What a unit is: the file's meta unit (its name, folders, title), a page of text, a page read by OCR, or
 * its properties (author, subject, keywords). Meta and properties are both unit 0, short, counted apart
 * from pages.
 */
export const UnitKind = { meta: 0, body: 1, ocr: 2, props: 3 } as const;
export type UnitKind = (typeof UnitKind)[keyof typeof UnitKind];
/** Whether a unit of this kind is the file's own (unit 0), not a page. */
export const isMetaKind = (k: number): boolean => k === UnitKind.meta || k === UnitKind.props;

export type DocUnitInput = { n: number; kind: UnitKind; terms: readonly string[] };
/** One file to index: its id (never reused), kind code, stat, page count and units, meta unit first. */
export type DocFileInput = {
	fileId: number;
	kind: number;
	mtime: number;
	size: number;
	count: number;
	units: readonly DocUnitInput[];
};

const MAGIC = 0x31434f44; // "DOC1"
const VERSION = 2;
const HEADER_WORDS = 32;
/** Index of each section in the header's offset list. */
const S = {
	termOffsets: 0,
	termBytes: 1,
	df: 2,
	postingOff: 3,
	postings: 4,
	unitLen: 5,
	unitFile: 6,
	unitNo: 7,
	unitKind: 8,
	fileFirst: 9,
	fileId: 10,
	fileKind: 11,
	fileMtime: 12,
	fileSize: 13,
	fileCount: 14,
	fileLen: 15,
	stats: 16,
	fileLangs: 17,
} as const;
/** Stats: body (and OCR) unit length sum and count, meta unit length sum and count, file length sum and count. */
const STATS = 6;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A growable byte buffer: varints and raw copies. */
export class Bytes {
	buf: Uint8Array;
	length = 0;

	constructor(capacity = 1024) {
		this.buf = new Uint8Array(Math.max(16, capacity));
	}

	varint(n: number): void {
		if (this.length + 5 > this.buf.length) this.grow(this.length + 5);
		let v = n >>> 0;
		while (v >= 0x80) {
			this.buf[this.length++] = (v & 0x7f) | 0x80;
			v >>>= 7;
		}
		this.buf[this.length++] = v;
	}

	copy(src: Uint8Array, from: number, to: number): void {
		if (to <= from) return;
		if (this.length + (to - from) > this.buf.length) this.grow(this.length + (to - from));
		this.buf.set(src.subarray(from, to), this.length);
		this.length += to - from;
	}

	view(): Uint8Array {
		return this.buf.subarray(0, this.length);
	}

	private grow(min: number): void {
		const next = new Uint8Array(Math.max(min, this.buf.length * 2));
		next.set(this.buf.subarray(0, this.length));
		this.buf = next;
	}
}

/** A growable Uint32 list. */
class U32 {
	a: Uint32Array;
	n = 0;
	constructor(capacity = 1024) {
		this.a = new Uint32Array(Math.max(16, capacity));
	}
	push(v: number): void {
		if (this.n === this.a.length) {
			const next = new Uint32Array(this.a.length * 2);
			next.set(this.a);
			this.a = next;
		}
		this.a[this.n++] = v;
	}
}

/** One posting value: the unit gap with the "tf over one" bit, then the rest of tf when there is one. */
const writePosting = (w: Bytes, gap: number, tf: number): void => {
	if (tf > 1) {
		w.varint(gap * 2 + 1);
		w.varint(tf - 2);
	} else w.varint(gap * 2);
};

/** Everything a segment is written from. Term ids are positions in `terms` (already sorted). */
type Tables = {
	terms: readonly string[];
	df: Uint32Array;
	postingOff: Uint32Array;
	postings: Uint8Array;
	unitLen: Uint32Array;
	unitFile: Uint32Array;
	unitNo: Uint32Array;
	unitKind: Uint8Array;
	fileFirst: Uint32Array;
	fileId: Uint32Array;
	fileKind: Uint8Array;
	fileMtime: Float64Array;
	fileSize: Float64Array;
	fileCount: Uint32Array;
	fileLen: Uint32Array;
	stats: Float64Array;
	fileLangs: Uint32Array;
};

/** Code-unit offsets (n + 1) and the UTF-8 bytes of the strings joined. */
const pack = (strings: readonly string[]): { offsets: Uint32Array; bytes: Uint8Array } => {
	const offsets = new Uint32Array(strings.length + 1);
	let at = 0;
	for (let i = 0; i < strings.length; i++) {
		offsets[i] = at;
		at += (strings[i] as string).length;
	}
	offsets[strings.length] = at;
	return { offsets, bytes: encoder.encode(strings.join("")) };
};

/** Terms encoded this many at a time by `packSteps`. */
const PACK_RUN = 16_384;

/** `pack` in steps (one run of terms encoded per step): the same offsets and bytes. */
const packSteps = function* (strings: readonly string[]): Generator<void, { offsets: Uint32Array; bytes: Uint8Array }> {
	const offsets = new Uint32Array(strings.length + 1);
	let at = 0;
	for (let i = 0; i < strings.length; i++) {
		offsets[i] = at;
		at += (strings[i] as string).length;
	}
	offsets[strings.length] = at;
	const parts: Uint8Array[] = [];
	let total = 0;
	for (let i = 0; i < strings.length; i += PACK_RUN) {
		// Cut between terms, so the parts' UTF-8 joined is the UTF-8 of the whole.
		const b = encoder.encode(strings.slice(i, i + PACK_RUN).join(""));
		parts.push(b);
		total += b.length;
		yield;
	}
	const bytes = new Uint8Array(total);
	let o = 0;
	for (const b of parts) {
		bytes.set(b, o);
		o += b.length;
	}
	return { offsets, bytes };
};

const write = (t: Tables, packed?: { offsets: Uint32Array; bytes: Uint8Array }): ArrayBuffer => {
	const terms = packed ?? pack(t.terms);
	const sections: ArrayBufferView[] = [];
	sections[S.termOffsets] = terms.offsets;
	sections[S.termBytes] = terms.bytes;
	sections[S.df] = t.df;
	sections[S.postingOff] = t.postingOff;
	sections[S.postings] = t.postings;
	sections[S.unitLen] = t.unitLen;
	sections[S.unitFile] = t.unitFile;
	sections[S.unitNo] = t.unitNo;
	sections[S.unitKind] = t.unitKind;
	sections[S.fileFirst] = t.fileFirst;
	sections[S.fileId] = t.fileId;
	sections[S.fileKind] = t.fileKind;
	sections[S.fileMtime] = t.fileMtime;
	sections[S.fileSize] = t.fileSize;
	sections[S.fileCount] = t.fileCount;
	sections[S.fileLen] = t.fileLen;
	sections[S.stats] = t.stats;
	sections[S.fileLangs] = t.fileLangs;
	let size = HEADER_WORDS * 4;
	const offsets: number[] = [];
	for (const s of sections) {
		size = (size + 7) & ~7;
		offsets.push(size);
		size += s.byteLength;
	}
	const buf = new ArrayBuffer((size + 7) & ~7);
	const head = new Uint32Array(buf, 0, HEADER_WORDS);
	head.set([
		MAGIC,
		VERSION,
		t.fileId.length,
		t.unitLen.length,
		t.terms.length,
		t.postings.byteLength,
		terms.bytes.byteLength,
	]);
	offsets.forEach((o, i) => (head[7 + i] = o));
	const bytes = new Uint8Array(buf);
	sections.forEach((s, i) => bytes.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), offsets[i]));
	return buf;
};

/** Words of a file's pages read to tell its languages, at most: a long book's first pages tell them. */
const LANGUAGE_WORDS = 20_000;

/** The languages a file's pages are in (its name and properties do not count: a name is often English). */
const languagesOfPages = (units: readonly DocUnitInput[]): number => {
	const counts = new Map<string, number>();
	let read = 0;
	for (const unit of units) {
		if (isMetaKind(unit.kind)) continue;
		for (const t of unit.terms) {
			counts.set(t, (counts.get(t) ?? 0) + 1);
			if (++read >= LANGUAGE_WORDS) return detectLanguages(counts);
		}
	}
	return detectLanguages(counts);
};

/** A unit or file table of the files, in order (the part of a build that does not depend on terms). */
const fileTables = (files: readonly DocFileInput[]) => {
	let U = 0;
	for (const f of files) U += f.units.length;
	const F = files.length;
	const t = {
		unitLen: new Uint32Array(U),
		unitFile: new Uint32Array(U),
		unitNo: new Uint32Array(U),
		unitKind: new Uint8Array(U),
		fileFirst: new Uint32Array(F + 1),
		fileId: new Uint32Array(F),
		fileKind: new Uint8Array(F),
		fileMtime: new Float64Array(F),
		fileSize: new Float64Array(F),
		fileCount: new Uint32Array(F),
		fileLen: new Uint32Array(F),
		stats: new Float64Array(STATS),
		fileLangs: new Uint32Array(F),
	};
	let u = 0;
	files.forEach((f, i) => {
		t.fileFirst[i] = u;
		t.fileId[i] = f.fileId;
		t.fileKind[i] = f.kind;
		t.fileMtime[i] = f.mtime;
		t.fileSize[i] = f.size;
		t.fileCount[i] = f.count;
		let len = 0;
		for (const unit of f.units) {
			const n = unit.terms.length;
			t.unitLen[u] = n;
			t.unitFile[u] = i;
			t.unitNo[u] = unit.n;
			t.unitKind[u] = unit.kind;
			if (isMetaKind(unit.kind)) {
				t.stats[2] = (t.stats[2] as number) + n;
				t.stats[3] = (t.stats[3] as number) + 1;
			} else {
				t.stats[0] = (t.stats[0] as number) + n;
				t.stats[1] = (t.stats[1] as number) + 1;
			}
			len += n;
			u++;
		}
		t.fileLen[i] = len;
		t.fileLangs[i] = languagesOfPages(f.units);
		t.stats[4] = (t.stats[4] as number) + len;
		t.stats[5] = (t.stats[5] as number) + 1;
	});
	t.fileFirst[F] = u;
	return t;
};

/**
 * Build a segment from files, in steps: each `next()` does a bounded piece of work (about `chunk`
 * postings or terms), so a worker can answer queries between steps. The generator's return value is
 * the segment's buffer. `buildDocSegment` runs it to the end.
 */
/** Terms sorted in runs this long at a time, then the runs merged two by two, a chunk of work per step. */
const SORT_RUN = 2048;

/**
 * The order of `names` (distinct strings) sorted by code unit, in steps of about `chunk` comparisons: sorted
 * runs, then a bottom-up merge. The same order as one sort of them all.
 */
const sortedOrder = function* (names: readonly string[], chunk: number): Generator<void, Int32Array> {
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

export const buildSteps = function* (files: readonly DocFileInput[], chunk = 50_000): Generator<void, ArrayBuffer> {
	const ids = new Map<string, number>();
	const names: string[] = [];
	let counts = new Uint32Array(1024);
	const touched: number[] = [];
	// Postings as appended, in unit order: term id, unit, tf.
	const pTerm = new U32(4096);
	const pUnit = new U32(4096);
	const pTf = new U32(4096);
	let u = 0;
	let work = 0;
	for (const f of files)
		for (const unit of f.units) {
			for (const term of unit.terms) {
				let id = ids.get(term);
				if (id === undefined) {
					id = names.length;
					ids.set(term, id);
					names.push(term);
					if (id >= counts.length) {
						const next = new Uint32Array(counts.length * 2);
						next.set(counts);
						counts = next;
					}
				}
				if ((counts[id] as number) === 0) touched.push(id);
				counts[id] = (counts[id] as number) + 1;
			}
			for (const id of touched) {
				pTerm.push(id);
				pUnit.push(u);
				pTf.push(counts[id] as number);
				counts[id] = 0;
			}
			work += unit.terms.length;
			touched.length = 0;
			u++;
			if (work >= chunk) {
				work = 0;
				yield;
			}
		}
	const T = names.length;
	// Sorted order of the terms, and each term's rank in it. In steps: a batch with a big file has
	// hundreds of thousands of terms, and one sort of them all would hold queries for tens of ms.
	const order = yield* sortedOrder(names, chunk);
	const rank = new Uint32Array(T);
	for (let k = 0; k < T; k++) rank[order[k] as number] = k;
	const P = pTerm.n;
	// Postings loops: cheap per item, so a step takes several chunks of them.
	const step = chunk * 4;
	const df = new Uint32Array(T);
	for (let i = 0; i < P; i++) {
		const r = rank[pTerm.a[i] as number] as number;
		df[r] = (df[r] as number) + 1;
		if (i % step === step - 1) yield;
	}
	// Counting sort of the postings by term rank; appended in unit order, so each list stays ascending.
	const start = new Uint32Array(T + 1);
	for (let k = 0; k < T; k++) start[k + 1] = (start[k] as number) + (df[k] as number);
	const fill = start.slice(0, T);
	const sUnit = new Uint32Array(P);
	const sTf = new Uint32Array(P);
	for (let i = 0; i < P; i++) {
		const r = rank[pTerm.a[i] as number] as number;
		const at = fill[r] as number;
		fill[r] = at + 1;
		sUnit[at] = pUnit.a[i] as number;
		sTf[at] = pTf.a[i] as number;
		if (i % step === step - 1) yield;
	}
	yield;
	const w = new Bytes(P * 2 + 64);
	const postingOff = new Uint32Array(T + 1);
	const terms: string[] = [];
	work = 0;
	for (let k = 0; k < T; k++) {
		terms.push(names[order[k] as number] as string);
		postingOff[k] = w.length;
		let prev = -1;
		for (let j = start[k] as number, end = start[k + 1] as number; j < end; j++) {
			const unit = sUnit[j] as number;
			writePosting(w, unit - prev - 1, sTf[j] as number);
			prev = unit;
		}
		work += (start[k + 1] as number) - (start[k] as number) + 1;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	postingOff[T] = w.length;
	const packed = yield* packSteps(terms);
	return write({ terms, df, postingOff, postings: w.view(), ...fileTables(files) }, packed);
};

const run = <T>(g: Generator<void, T>): T => {
	for (;;) {
		const r = g.next();
		if (r.done) return r.value;
	}
};

/** Build a segment from files at once. */
export const buildDocSegment = (files: readonly DocFileInput[]): ArrayBuffer => run(buildSteps(files));

/** A segment read from its buffer: typed-array views; term strings decoded on first use. */
export class DocSegment {
	readonly fileCount: number;
	readonly unitCount: number;
	readonly termCount: number;
	readonly df: Uint32Array;
	readonly postingOff: Uint32Array;
	readonly postings: Uint8Array;
	readonly unitLen: Uint32Array;
	readonly unitFile: Uint32Array;
	readonly unitNo: Uint32Array;
	readonly unitKind: Uint8Array;
	readonly fileFirst: Uint32Array;
	readonly fileId: Uint32Array;
	readonly fileKind: Uint8Array;
	readonly fileMtime: Float64Array;
	readonly fileSize: Float64Array;
	readonly pages: Uint32Array;
	readonly fileLen: Uint32Array;
	/** Body unit length sum and count, meta unit length sum and count, file length sum and count. */
	readonly stats: Float64Array;
	/** Per file: the languages with word forms its pages can be in, a bit each (see `languageBit`). */
	readonly fileLangs: Uint32Array;
	private readonly termOffsets: Uint32Array;
	private readonly termBytes: Uint8Array;
	private termList: string[] | null = null;
	private termTable: TermArray | null = null;

	constructor(readonly buffer: ArrayBuffer) {
		const head = new Uint32Array(buffer, 0, HEADER_WORDS);
		if (head[0] !== MAGIC || head[1] !== VERSION) throw new Error("not a Jet files index (or another version)");
		const F = head[2] as number;
		const U = head[3] as number;
		const T = head[4] as number;
		const o = (i: number): number => head[7 + i] as number;
		this.fileCount = F;
		this.unitCount = U;
		this.termCount = T;
		this.termOffsets = new Uint32Array(buffer, o(S.termOffsets), T + 1);
		this.termBytes = new Uint8Array(buffer, o(S.termBytes), head[6]);
		this.df = new Uint32Array(buffer, o(S.df), T);
		this.postingOff = new Uint32Array(buffer, o(S.postingOff), T + 1);
		this.postings = new Uint8Array(buffer, o(S.postings), head[5]);
		this.unitLen = new Uint32Array(buffer, o(S.unitLen), U);
		this.unitFile = new Uint32Array(buffer, o(S.unitFile), U);
		this.unitNo = new Uint32Array(buffer, o(S.unitNo), U);
		this.unitKind = new Uint8Array(buffer, o(S.unitKind), U);
		this.fileFirst = new Uint32Array(buffer, o(S.fileFirst), F + 1);
		this.fileId = new Uint32Array(buffer, o(S.fileId), F);
		this.fileKind = new Uint8Array(buffer, o(S.fileKind), F);
		this.fileMtime = new Float64Array(buffer, o(S.fileMtime), F);
		this.fileSize = new Float64Array(buffer, o(S.fileSize), F);
		this.pages = new Uint32Array(buffer, o(S.fileCount), F);
		this.fileLen = new Uint32Array(buffer, o(S.fileLen), F);
		this.stats = new Float64Array(buffer, o(S.stats), STATS);
		this.fileLangs = new Uint32Array(buffer, o(S.fileLangs), F);
	}

	/** The sorted terms (decoded once). */
	get terms(): string[] {
		if (this.termList) return this.termList;
		const all = decoder.decode(this.termBytes);
		const out: string[] = [];
		for (let i = 0; i < this.termCount; i++) out.push(all.slice(this.termOffsets[i], this.termOffsets[i + 1]));
		return (this.termList = out);
	}

	/** The terms with their counts, as word expansion reads them. */
	get table(): TermArray {
		return (this.termTable ??= new TermArray(this.terms, this.df));
	}

	/** Call `fn(unit, tf)` for each posting of term `t`. */
	forPostings(t: number, fn: (unit: number, tf: number) => void): void {
		const p = this.postings;
		let pos = this.postingOff[t] as number;
		const end = this.postingOff[t + 1] as number;
		let u = -1;
		while (pos < end) {
			let b = p[pos++] as number;
			let v = b & 0x7f;
			for (let sh = 7; b & 0x80; sh += 7) v |= ((b = p[pos++] as number) & 0x7f) << sh;
			v >>>= 0;
			let tf = 1;
			if (v & 1) {
				b = p[pos++] as number;
				tf = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) tf |= ((b = p[pos++] as number) & 0x7f) << sh;
				tf += 2;
			}
			u += (v >>> 1) + 1;
			fn(u, tf);
		}
	}
}

/** A segment to merge, with the files (by index in it) left out. */
export type DocMergePart = { seg: DocSegment; dead: Uint8Array | null };

/** The last unit of a term's postings in a segment (gaps summed; the counts are skipped). */
const lastUnit = (seg: DocSegment, t: number): number => {
	const p = seg.postings;
	let pos = seg.postingOff[t] as number;
	const end = seg.postingOff[t + 1] as number;
	let u = -1;
	while (pos < end) {
		let b = p[pos++] as number;
		let v = b & 0x7f;
		for (let sh = 7; b & 0x80; sh += 7) v |= ((b = p[pos++] as number) & 0x7f) << sh;
		v >>>= 0;
		if (v & 1) while ((p[pos++] as number) & 0x80);
		u += (v >>> 1) + 1;
	}
	return u;
};

/** Terms of several sorted lists in order, each with the parts (and term index in them) that hold it. */
const unionTerms = function* (lists: readonly string[][]): Generator<[string, Array<[number, number]>]> {
	const at = lists.map(() => 0);
	// A small heap of list indices by their current term.
	const heap: number[] = [];
	const cur = (i: number): string => (lists[i] as string[])[at[i] as number] as string;
	const less = (a: number, b: number): boolean => {
		const x = cur(a);
		const y = cur(b);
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
		if (l.length) {
			heap.push(i);
			up(heap.length - 1);
		}
	});
	while (heap.length) {
		const term = cur(heap[0] as number);
		const holders: Array<[number, number]> = [];
		while (heap.length && cur(heap[0] as number) === term) {
			const i = heap[0] as number;
			holders.push([i, at[i] as number]);
			at[i] = (at[i] as number) + 1;
			if (at[i] < (lists[i] as string[]).length) down(0);
			else {
				heap[0] = heap[heap.length - 1] as number;
				heap.pop();
				if (heap.length) down(0);
			}
		}
		holders.sort((a, b) => a[0] - b[0]);
		yield [term, holders];
	}
};

/**
 * Merge segments into one, in steps (as `buildSteps`): their live files in order. A part without dead
 * files has its postings copied as bytes, with only the first value of each list rewritten; a part with
 * dead files has the lists that need it re-encoded without them. The result is identical to a build
 * of the same live files.
 */
export const mergeSteps = function* (parts: readonly DocMergePart[], chunk = 50_000): Generator<void, ArrayBuffer> {
	// New unit numbers per part (-1: a dead file's unit), and the live files' tables.
	const remap: Int32Array[] = [];
	const clean: boolean[] = [];
	let U = 0;
	let F = 0;
	for (const { seg, dead } of parts) {
		const m = new Int32Array(seg.unitCount).fill(-1);
		let any = false;
		for (let f = 0; f < seg.fileCount; f++) {
			if (dead?.[f]) {
				any = true;
				continue;
			}
			F++;
			for (let u = seg.fileFirst[f] as number; u < (seg.fileFirst[f + 1] as number); u++) m[u] = U++;
		}
		remap.push(m);
		clean.push(!any);
	}
	const unitLen = new Uint32Array(U);
	const unitFile = new Uint32Array(U);
	const unitNo = new Uint32Array(U);
	const unitKind = new Uint8Array(U);
	const fileFirst = new Uint32Array(F + 1);
	const fileId = new Uint32Array(F);
	const fileKind = new Uint8Array(F);
	const fileMtime = new Float64Array(F);
	const fileSize = new Float64Array(F);
	const fileCount = new Uint32Array(F);
	const fileLen = new Uint32Array(F);
	const fileLangs = new Uint32Array(F);
	const stats = new Float64Array(STATS);
	let nf = 0;
	let nu = 0;
	for (const { seg, dead } of parts)
		for (let f = 0; f < seg.fileCount; f++) {
			if (dead?.[f]) continue;
			fileFirst[nf] = nu;
			fileId[nf] = seg.fileId[f] as number;
			fileKind[nf] = seg.fileKind[f] as number;
			fileMtime[nf] = seg.fileMtime[f] as number;
			fileSize[nf] = seg.fileSize[f] as number;
			fileCount[nf] = seg.pages[f] as number;
			fileLen[nf] = seg.fileLen[f] as number;
			fileLangs[nf] = seg.fileLangs[f] as number;
			for (let u = seg.fileFirst[f] as number; u < (seg.fileFirst[f + 1] as number); u++) {
				const len = seg.unitLen[u] as number;
				unitLen[nu] = len;
				unitFile[nu] = nf;
				unitNo[nu] = seg.unitNo[u] as number;
				unitKind[nu] = seg.unitKind[u] as number;
				const k = isMetaKind(unitKind[nu] as number) ? 2 : 0;
				stats[k] = (stats[k] as number) + len;
				stats[k + 1] = (stats[k + 1] as number) + 1;
				nu++;
			}
			stats[4] = (stats[4] as number) + (seg.fileLen[f] as number);
			stats[5] = (stats[5] as number) + 1;
			nf++;
		}
	fileFirst[F] = nu;
	yield;
	let size = 0;
	for (const { seg } of parts) size += seg.postings.byteLength;
	const w = new Bytes(size + 64);
	const terms: string[] = [];
	const dfs = new U32(1 << 16);
	const offs = new U32(1 << 16);
	let work = 0;
	for (const [term, holders] of unionTerms(parts.map((p) => p.seg.terms))) {
		const start = w.length;
		let df = 0;
		let prev = -1;
		for (const [i, t] of holders) {
			const { seg } = parts[i] as DocMergePart;
			const m = remap[i] as Int32Array;
			const p = seg.postings;
			let pos = seg.postingOff[t] as number;
			const end = seg.postingOff[t + 1] as number;
			work += end - pos;
			if (clean[i]) {
				// Byte copy: the first value carries the gap from the previous part's last unit.
				let b = p[pos++] as number;
				let v = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) v |= ((b = p[pos++] as number) & 0x7f) << sh;
				v >>>= 0;
				const first = m[v >>> 1] as number;
				w.varint((first - prev - 1) * 2 + (v & 1));
				w.copy(p, pos, end);
				df += seg.df[t] as number;
				prev = m[lastUnit(seg, t)] as number;
				continue;
			}
			let u = -1;
			while (pos < end) {
				let b = p[pos++] as number;
				let v = b & 0x7f;
				for (let sh = 7; b & 0x80; sh += 7) v |= ((b = p[pos++] as number) & 0x7f) << sh;
				v >>>= 0;
				let tf = 1;
				if (v & 1) {
					b = p[pos++] as number;
					tf = b & 0x7f;
					for (let sh = 7; b & 0x80; sh += 7) tf |= ((b = p[pos++] as number) & 0x7f) << sh;
					tf += 2;
				}
				u += (v >>> 1) + 1;
				const n = m[u] as number;
				if (n < 0) continue;
				writePosting(w, n - prev - 1, tf);
				prev = n;
				df++;
			}
		}
		if (!df) {
			// Every posting was a dead file's: the term is gone, as a build would not have it.
			w.length = start;
			continue;
		}
		terms.push(term);
		dfs.push(df);
		offs.push(start);
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	offs.push(w.length);
	const packed = yield* packSteps(terms);
	return write(
		{
			terms,
			df: dfs.a.slice(0, dfs.n),
			postingOff: offs.a.slice(0, offs.n),
			postings: w.view(),
			unitLen,
			unitFile,
			unitNo,
			unitKind,
			fileFirst,
			fileId,
			fileKind,
			fileMtime,
			fileSize,
			fileCount,
			fileLen,
			stats,
			fileLangs,
		},
		packed,
	);
};

/** Merge segments at once. */
export const mergeDocSegments = (parts: readonly DocMergePart[]): ArrayBuffer => run(mergeSteps(parts));

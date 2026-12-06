import { detectLanguages } from "../../engine/language";
import { Bytes, U32 } from "./bytes";
import { EndingRun } from "./endings";
import { type DictCursor, TermUnion } from "./cursor";
import { type DictSections, DictWriter, endingSteps, TermDict } from "./dict";
import { firstValue, lastUnit, type PostingAt, readPosting, writePosting } from "./postings";
import { memoryPostings, type PostingSource } from "./source";
import { cheap, run, sortedOrder, unitKeySteps } from "./steps";

/**
 * The files index: segments of units. A unit is one page, slide, sheet block or chapter slice of a
 * file, or the file's meta unit (its name, folders and properties). Postings point at units; a file's
 * units are contiguous, so a file's score is summed from its pages in the same pass. Segments hold file
 * ids, never paths: a rename touches only the files table. Pure: runs in the worker and in tests.
 *
 * One ArrayBuffer of sections at 8-byte-aligned offsets, each one's offset and byte length recorded in
 * the header (as the notes index), so each is read as it was written; the postings are kept apart from
 * it (their byte length in the header, offset 0): in a file of their own, read a list at a time, or in
 * memory where there are no such files.
 *
 *   dict       the terms (sorted by UTF-16 code unit) in blocks, front-coded, with each one's df (units
 *              holding it) and postings length, and the terms a lookup by ending finds (see `dict.ts`)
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

export const MAGIC = 0x31434f44; // "DOC1"
/**
 * 3: the term dictionary in blocks, read from the bytes, with the terms a lookup by ending finds.
 * 4: the postings kept apart from the buffer, their bytes as layout 3 wrote them.
 */
export const LAYOUT_VERSION = 4;
const HEADER_WORDS = 48;
/** Header words before each section's offset and byte length: magic, version, files, units, terms. */
const HEAD = 5;
/** Index of each section in the header's offset list. */
const S = {
	dictText: 0,
	dictCounts: 1,
	dictBlocks: 2,
	endings: 3,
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
	dictDfs: 18,
	dictDfOver: 19,
	endingHeads: 20,
} as const;
if (HEAD + 2 * Object.keys(S).length > HEADER_WORDS)
	throw new Error("the files segment header has no room for its sections");
/** Stats: body (and OCR) unit length sum and count, meta unit length sum and count, file length sum and count. */
export const STATS = 6;

/** Everything a segment is written from: its dictionary and term count, postings in term order, the tables. */
export type Tables = {
	dict: DictSections;
	terms: number;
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

/** A segment as written: its buffer, and its postings, kept apart from it. */
export type SegmentBytes = { head: ArrayBuffer; postings: Uint8Array };

/** The segment written from `t`, in steps of about `chunk` times 16 bytes copied (64 KB at least). */
export const writeSteps = function* (t: Tables, chunk: number): Generator<void, SegmentBytes> {
	const sections: ArrayBufferView[] = [];
	sections[S.dictText] = t.dict.text;
	sections[S.dictCounts] = t.dict.counts;
	sections[S.dictBlocks] = t.dict.blocks;
	sections[S.endings] = t.dict.endings;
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
	sections[S.dictDfs] = t.dict.dfs;
	sections[S.dictDfOver] = t.dict.dfOver;
	sections[S.endingHeads] = t.dict.heads;
	let size = HEADER_WORDS * 4;
	const offsets: number[] = [];
	sections.forEach((s, i) => {
		if (i === S.postings) {
			offsets.push(0);
			return;
		}
		size = (size + 7) & ~7;
		offsets.push(size);
		size += s.byteLength;
	});
	const buf = new ArrayBuffer((size + 7) & ~7);
	const head = new Uint32Array(buf, 0, HEADER_WORDS);
	head.set([MAGIC, LAYOUT_VERSION, t.fileId.length, t.unitLen.length, t.terms]);
	sections.forEach((s, i) => {
		head[HEAD + 2 * i] = offsets[i] as number;
		head[HEAD + 2 * i + 1] = s.byteLength;
	});
	const bytes = new Uint8Array(buf);
	// The postings in a buffer of their own, exactly their size: kept or stored as they are.
	const postings = new Uint8Array(t.postings.byteLength);
	// 64 KB at least: copied in microseconds.
	const slice = Math.max(1 << 16, 16 * chunk);
	for (let i = 0; i < sections.length; i++) {
		const s = sections[i] as ArrayBufferView;
		const from = new Uint8Array(s.buffer, s.byteOffset, s.byteLength);
		const [to, base] = i === S.postings ? [postings, 0] : [bytes, offsets[i] as number];
		for (let at = 0; at < from.length; at += slice) {
			to.set(from.subarray(at, Math.min(from.length, at + slice)), base + at);
			yield;
		}
	}
	return { head: buf, postings };
};

/** A buffer in this header's shape (layouts 3 and 4) as views of its sections; layout 3 holds its postings. */
export const sectionsOf = (buffer: ArrayBuffer) => {
	const head = new Uint32Array(buffer, 0, HEADER_WORDS);
	const at = (i: number): number => head[HEAD + 2 * i] as number;
	const bytes = (i: number): number => head[HEAD + 2 * i + 1] as number;
	const u8 = (i: number): Uint8Array => new Uint8Array(buffer, at(i), bytes(i));
	const u32 = (i: number): Uint32Array => new Uint32Array(buffer, at(i), bytes(i) / 4);
	const f64 = (i: number): Float64Array => new Float64Array(buffer, at(i), bytes(i) / 8);
	return {
		/** The header's words: counts, and each section's offset and byte length. */
		header: head,
		version: head[1] as number,
		files: head[2] as number,
		units: head[3] as number,
		terms: head[4] as number,
		/** Bytes the postings take, and the section layout 3 kept them in. */
		postingBytes: bytes(S.postings),
		postings: (): Uint8Array => u8(S.postings),
		tables: (): Omit<Tables, "postings"> => ({
			dict: {
				text: u8(S.dictText),
				dfs: u8(S.dictDfs),
				dfOver: u32(S.dictDfOver),
				counts: u8(S.dictCounts),
				blocks: u32(S.dictBlocks),
				endings: u8(S.endings),
				heads: u32(S.endingHeads),
			},
			terms: head[4] as number,
			unitLen: u32(S.unitLen),
			unitFile: u32(S.unitFile),
			unitNo: u32(S.unitNo),
			unitKind: u8(S.unitKind),
			fileFirst: u32(S.fileFirst),
			fileId: u32(S.fileId),
			fileKind: u8(S.fileKind),
			fileMtime: f64(S.fileMtime),
			fileSize: f64(S.fileSize),
			fileCount: u32(S.fileCount),
			fileLen: u32(S.fileLen),
			stats: f64(S.stats),
			fileLangs: u32(S.fileLangs),
		}),
	};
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
/** The files' and units' tables, in steps of about `chunk` units and words read. */
const fileTableSteps = function* (files: readonly DocFileInput[], chunk: number) {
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
	let work = 0;
	for (let i = 0; i < F; i++) {
		const f = files[i] as DocFileInput;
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
		work += f.units.length + Math.min(len, LANGUAGE_WORDS);
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	t.fileFirst[F] = u;
	return t;
};

/**
 * Build a segment from files, in steps: each `next()` does a bounded piece of work (about `chunk`
 * postings or terms), so a worker can answer queries between steps. The generator's return value is
 * the segment's bytes. `buildDocSegment` runs it to the end.
 */
export const buildSteps = function* (files: readonly DocFileInput[], chunk = 50_000): Generator<void, SegmentBytes> {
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
	const keys = yield* unitKeySteps(names, chunk);
	const order = yield* sortedOrder(keys, chunk);
	const step = cheap(chunk);
	const rank = new Uint32Array(T);
	for (let k = 0; k < T; k++) {
		rank[order[k] as number] = k;
		if (k % step === step - 1) yield;
	}
	const P = pTerm.n;
	const df = new Uint32Array(T);
	for (let i = 0; i < P; i++) {
		const r = rank[pTerm.a[i] as number] as number;
		df[r] = (df[r] as number) + 1;
		if (i % step === step - 1) yield;
	}
	// Counting sort of the postings by term rank; appended in unit order, so each list stays ascending.
	// `fill[k]` is where term k's next posting goes: once all are placed, where its postings end.
	const fill = new Uint32Array(T);
	for (let k = 1; k < T; k++) {
		fill[k] = (fill[k - 1] as number) + (df[k - 1] as number);
		if (k % step === step - 1) yield;
	}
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
	const dict = new DictWriter();
	work = 0;
	for (let k = 0; k < T; k++) {
		const id = order[k] as number;
		const from = w.length;
		let prev = -1;
		const first = k ? (fill[k - 1] as number) : 0;
		for (let j = first, end = fill[k] as number; j < end; j++) {
			const unit = sUnit[j] as number;
			writePosting(w, unit - prev - 1, sTf[j] as number);
			prev = unit;
		}
		const at = keys.starts[id] as number;
		dict.addUnits(keys.units, at, (keys.ends[id] as number) - at, df[k] as number, w.length - from);
		work += (fill[k] as number) - first + 1;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	const endings = yield* endingSteps(keys, order, chunk);
	const tables = yield* fileTableSteps(files, chunk);
	return yield* writeSteps({ dict: dict.finish(endings), terms: T, postings: w.view(), ...tables }, chunk);
};

/** Build a segment from files at once. */
export const buildDocSegment = (files: readonly DocFileInput[]): SegmentBytes => run(buildSteps(files));

/**
 * A segment read from its buffer: typed-array views, its terms read from the bytes as they are touched,
 * and its postings read through a source (in memory as written; from a file once stored in one).
 */
export class DocSegment {
	readonly fileCount: number;
	readonly unitCount: number;
	readonly termCount: number;
	/** The terms, their counts and where their postings are. */
	readonly table: TermDict;
	private source: PostingSource;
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

	/** Over its buffer, and its postings as `source` reads them (as many bytes as the buffer says). */
	constructor(
		readonly buffer: ArrayBuffer,
		source: PostingSource,
	) {
		if (buffer.byteLength < HEADER_WORDS * 4 || new Uint32Array(buffer, 0, 1)[0] !== MAGIC)
			throw new Error("not a Jet files index (or another version)");
		const s = sectionsOf(buffer);
		if (s.version !== LAYOUT_VERSION) throw new Error("not a Jet files index (or another version)");
		if (source.byteLength !== s.postingBytes) throw new Error("not this files segment's postings");
		this.fileCount = s.files;
		this.unitCount = s.units;
		this.termCount = s.terms;
		this.source = source;
		const t = s.tables();
		// Through the source it reads from now, whichever that is.
		this.table = new TermDict(this.termCount, t.dict, { skip: (pos) => this.source.skip(pos) });
		this.unitLen = t.unitLen;
		this.unitFile = t.unitFile;
		this.unitNo = t.unitNo;
		this.unitKind = t.unitKind;
		this.fileFirst = t.fileFirst;
		this.fileId = t.fileId;
		this.fileKind = t.fileKind;
		this.fileMtime = t.fileMtime;
		this.fileSize = t.fileSize;
		this.pages = t.fileCount;
		this.fileLen = t.fileLen;
		this.stats = t.stats;
		this.fileLangs = t.fileLangs;
	}

	/** A segment as written, its postings read in memory. */
	static of(bytes: SegmentBytes): DocSegment {
		return new DocSegment(bytes.head, memoryPostings(bytes.postings));
	}

	/** Where its postings are read from. */
	get postings(): PostingSource {
		return this.source;
	}

	/** Read its postings from `source` from now on (the same bytes, kept elsewhere). */
	usePostings(source: PostingSource): void {
		if (source.byteLength !== this.source.byteLength) throw new Error("not this files segment's postings");
		this.source = source;
	}

	/** Call `fn(unit, tf)` for each posting of term `t`. */
	forPostings(t: number, fn: (unit: number, tf: number) => void): void {
		const from = this.table.postingStart(t);
		const to = this.table.postingEnd(t);
		const at: PostingAt = { pos: this.source.read(from, to), unit: -1, tf: 0 };
		const p = this.source.bytes;
		const end = at.pos + to - from;
		while (at.pos < end) {
			readPosting(p, at);
			fn(at.unit, at.tf);
		}
	}
}

/** A segment to merge, with the files (by index in it) left out: not changed while the merge runs. */
export type DocMergePart = { seg: DocSegment; dead: Uint8Array | null };

/**
 * Merge segments into one, in steps (as `buildSteps`): their live files in order. A part without dead
 * files has its postings copied as bytes, with only the first value of each list rewritten; a part with
 * dead files has the lists that need it re-encoded without them. The result is identical to a build
 * of the same live files.
 */
export const mergeSteps = function* (parts: readonly DocMergePart[], chunk = 50_000): Generator<void, SegmentBytes> {
	let work = 0;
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
			work += (seg.fileFirst[f + 1] as number) - (seg.fileFirst[f] as number) + 1;
			if (work >= chunk) {
				work = 0;
				yield;
			}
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
			work += (seg.fileFirst[f + 1] as number) - (seg.fileFirst[f] as number) + 1;
			if (work >= chunk) {
				work = 0;
				yield;
			}
		}
	fileFirst[F] = nu;
	let size = 0;
	for (const { seg } of parts) size += seg.postings.byteLength;
	const w = new Bytes(size + 64);
	const dict = new DictWriter();
	// Which terms of each part are endings, per part and term: -1, not one; -2, one; then the merged ending
	// it is, once written. A term is an ending or not by its spelling alone, so the first part holding it
	// says.
	const endingAt: Int32Array[] = [];
	const step = cheap(chunk);
	for (const { seg } of parts) {
		const at = new Int32Array(seg.termCount).fill(-1);
		for (let e = 0; e < seg.table.endingCount; e++) {
			at[seg.table.ending(e)] = -2;
			if (e % step === step - 1) yield;
		}
		endingAt.push(at);
	}
	const endings = new EndingRun(parts.reduce((n, { seg }) => n + seg.table.endingCount, 0));
	// Each part read by a cursor of its own, its postings in order by a reader of its own: queries between
	// steps read the segments through their own readers and move nothing here.
	const readers = parts.map(({ seg }) => seg.postings.inOrder());
	const cursors = parts.map(({ seg }, i) => seg.table.cursor(readers[i] as PostingSource));
	const union = new TermUnion(cursors);
	const at = { pos: 0, value: 0 };
	// The fewest units shared along the terms left out since the last written: what the next shares with it.
	let gone = Number.POSITIVE_INFINITY;
	while (union.next()) {
		const top = union.top as DictCursor;
		const held = union.holders;
		const start = w.length;
		let df = 0;
		let prev = -1;
		for (let k = 0; k < held.length; k++) {
			const i = held[k] as number;
			const c = cursors[i] as DictCursor;
			const m = remap[i] as Int32Array;
			const reader = readers[i] as PostingSource;
			const from = reader.read(c.postingStart, c.postingEnd);
			const p = reader.bytes;
			const end = from + c.postingEnd - c.postingStart;
			work += end - from;
			if (clean[i]) {
				// Byte copy: the first value carries the gap from the previous part's last unit.
				at.pos = from;
				firstValue(p, at);
				const first = m[at.value >>> 1] as number;
				w.varint((first - prev - 1) * 2 + (at.value & 1));
				w.copy(p, at.pos, end);
				df += c.df;
				// Where the list ends, for the gap to the next part's list: none for the last part holding the term.
				if (k + 1 < held.length) prev = m[lastUnit(p, from, end)] as number;
				continue;
			}
			const r = { pos: from, unit: -1, tf: 0 };
			while (r.pos < end) {
				readPosting(p, r);
				const n = m[r.unit] as number;
				if (n < 0) continue;
				writePosting(w, n - prev - 1, r.tf);
				prev = n;
				df++;
			}
		}
		if (!df) {
			// Every posting was a dead file's: the term is gone, as a build would not have it.
			w.length = start;
			gone = Math.min(gone, union.shared);
			continue;
		}
		if ((endingAt[held[0] as number] as Int32Array)[top.t] !== -1) {
			const e = endings.add(dict.size, top.units, top.length);
			for (let k = 0; k < held.length; k++)
				(endingAt[held[k] as number] as Int32Array)[(cursors[held[k] as number] as DictCursor).t] = e;
		}
		dict.addFrom(top, Math.min(gone, union.shared), df, w.length - start);
		gone = Number.POSITIVE_INFINITY;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	// Each part's endings in its order, as merged endings (a term every posting of was dropped has none);
	// merged, the order a build of the same files gives the same terms.
	const lists: Int32Array[] = [];
	for (let i = 0; i < parts.length; i++) {
		const { table } = (parts[i] as DocMergePart).seg;
		const at = endingAt[i] as Int32Array;
		const list = new Int32Array(table.endingCount);
		let n = 0;
		for (let e = 0; e < table.endingCount; e++) {
			const j = at[table.ending(e)] as number;
			if (j >= 0) list[n++] = j;
			if (e % step === step - 1) yield;
		}
		lists.push(list.subarray(0, n));
	}
	const packed = yield* endings.packed(lists, dict.size, chunk);
	return yield* writeSteps(
		{
			dict: dict.finish(packed),
			terms: dict.size,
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
		chunk,
	);
};

/** Merge segments at once. */
export const mergeDocSegments = (parts: readonly DocMergePart[]): SegmentBytes => run(mergeSteps(parts));

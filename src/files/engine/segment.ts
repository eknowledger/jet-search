import { detectLanguages } from "../../engine/language";
import { Bytes, U32 } from "./bytes";
import { EndingRun, mergeEndings, sortEndings } from "./endings";
import { BLOCK, type DictSections, DictWriter, endingSteps, TermDict, unionDicts } from "./dict";
import { run, sortedOrder, unitKeys } from "./steps";

/**
 * The files index: segments of units. A unit is one page, slide, sheet block or chapter slice of a
 * file, or the file's meta unit (its name, folders and properties). Postings point at units; a file's
 * units are contiguous, so a file's score is summed from its pages in the same pass. Segments hold file
 * ids, never paths: a rename touches only the files table. Pure: runs in the worker and in tests.
 *
 * One ArrayBuffer of sections at 8-byte-aligned offsets recorded in the header (as the notes index):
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

const MAGIC = 0x31434f44; // "DOC1"
/** 3: the term dictionary in blocks, read from the bytes, with the terms a lookup by ending finds. */
const VERSION = 3;
const HEADER_WORDS = 32;
/**
 * Header words before the section offsets: magic, version, files, units, terms, postings bytes, text
 * bytes, counts bytes, endings bytes, terms held 255 times or more.
 */
const HEAD = 10;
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
} as const;
/** Stats: body (and OCR) unit length sum and count, meta unit length sum and count, file length sum and count. */
const STATS = 6;

/** One posting value: the unit gap with the "tf over one" bit, then the rest of tf when there is one. */
const writePosting = (w: Bytes, gap: number, tf: number): void => {
	if (tf > 1) {
		w.varint(gap * 2 + 1);
		w.varint(tf - 2);
	} else w.varint(gap * 2);
};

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

export const write = (t: Tables): ArrayBuffer => {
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
		t.terms,
		t.postings.byteLength,
		t.dict.text.byteLength,
		t.dict.counts.byteLength,
		t.dict.endings.byteLength,
		t.dict.dfOver.length / 2,
	]);
	offsets.forEach((o, i) => (head[HEAD + i] = o));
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
	const keys = unitKeys(names);
	const order = yield* sortedOrder(keys, chunk);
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
	const dict = new DictWriter();
	const terms: string[] = [];
	work = 0;
	for (let k = 0; k < T; k++) {
		const id = order[k] as number;
		terms.push(names[id] as string);
		const from = w.length;
		let prev = -1;
		for (let j = start[k] as number, end = start[k + 1] as number; j < end; j++) {
			const unit = sUnit[j] as number;
			writePosting(w, unit - prev - 1, sTf[j] as number);
			prev = unit;
		}
		const at = keys.starts[id] as number;
		dict.addUnits(keys.units, at, (keys.ends[id] as number) - at, df[k] as number, w.length - from);
		work += (start[k + 1] as number) - (start[k] as number) + 1;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	const sorted = {
		units: keys.units,
		starts: Uint32Array.from(order, (i) => keys.starts[i] as number),
		ends: Uint32Array.from(order, (i) => keys.ends[i] as number),
	};
	const endings = yield* endingSteps(terms, sorted, chunk);
	return write({ dict: dict.finish(endings), terms: T, postings: w.view(), ...fileTables(files) });
};

/** Build a segment from files at once. */
export const buildDocSegment = (files: readonly DocFileInput[]): ArrayBuffer => run(buildSteps(files));

/** A segment read from its buffer: typed-array views, and its terms read from the bytes as they are touched. */
export class DocSegment {
	readonly fileCount: number;
	readonly unitCount: number;
	readonly termCount: number;
	/** The terms, their counts and where their postings are. */
	readonly table: TermDict;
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

	constructor(readonly buffer: ArrayBuffer) {
		const head = new Uint32Array(buffer, 0, HEADER_WORDS);
		if (head[0] !== MAGIC || head[1] !== VERSION) throw new Error("not a Jet files index (or another version)");
		const F = head[2] as number;
		const U = head[3] as number;
		const T = head[4] as number;
		const o = (i: number): number => head[HEAD + i] as number;
		this.fileCount = F;
		this.unitCount = U;
		this.termCount = T;
		this.postings = new Uint8Array(buffer, o(S.postings), head[5]);
		this.table = new TermDict(
			T,
			{
				text: new Uint8Array(buffer, o(S.dictText), head[6]),
				dfs: new Uint8Array(buffer, o(S.dictDfs), T),
				dfOver: new Uint32Array(buffer, o(S.dictDfOver), (head[9] as number) * 2),
				counts: new Uint8Array(buffer, o(S.dictCounts), head[7]),
				blocks: new Uint32Array(buffer, o(S.dictBlocks), (Math.ceil(T / BLOCK) + 1) * 3),
				endings: new Uint8Array(buffer, o(S.endings), head[8]),
			},
			this.postings,
		);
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

	/** Call `fn(unit, tf)` for each posting of term `t`. */
	forPostings(t: number, fn: (unit: number, tf: number) => void): void {
		const p = this.postings;
		let pos = this.table.postingStart(t);
		const end = this.table.postingEnd(t);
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
	let pos = seg.table.postingStart(t);
	const end = seg.table.postingEnd(t);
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
	const dict = new DictWriter();
	// Each part's endings by term, and gathered (reversed) as the terms go by. Of two parts (most merges)
	// each one's, merged in their order after; of more, every merged one once, sorted after: a sort costs
	// less than merging many runs.
	const endingAt = parts.map(({ seg }) => {
		const at = new Int32Array(seg.termCount).fill(-1);
		for (let j = 0; j < seg.table.endingCount; j++) at[seg.table.ending(j)] = j;
		return at;
	});
	const few = parts.length <= 2;
	let gathered = 0;
	const runs = few
		? parts.map(({ seg }) => new EndingRun(seg.table.endingCount))
		: [new EndingRun(parts.reduce((n, { seg }) => n + seg.table.endingCount, 0))];
	let work = 0;
	const held: number[] = [];
	let skipped = false;
	for (const view of unionDicts(
		parts.map((p) => p.seg.table),
		held,
	)) {
		const start = w.length;
		let df = 0;
		let prev = -1;
		for (let k = 0; k < held.length; k += 2) {
			const i = held[k] as number;
			const t = held[k + 1] as number;
			const { seg } = parts[i] as DocMergePart;
			const m = remap[i] as Int32Array;
			const p = seg.postings;
			let pos = seg.table.postingStart(t);
			const end = seg.table.postingEnd(t);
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
				df += seg.table.df(t);
				// Where the list ends, for the gap to the next part's list: none for the last part holding the term.
				if (k + 2 < held.length) prev = m[lastUnit(seg, t)] as number;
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
			skipped = true;
			continue;
		}
		if (!few) {
			if (((endingAt[held[0] as number] as Int32Array)[held[1] as number] as number) >= 0)
				(runs[0] as EndingRun).add(gathered++, dict.size, view);
		} else
			for (let k = 0; k < held.length; k += 2) {
				const j = (endingAt[held[k] as number] as Int32Array)[held[k + 1] as number] as number;
				if (j >= 0) (runs[held[k] as number] as EndingRun).add(j, dict.size, view);
			}
		// What it shares with the term given before is what it shares with the one written before, unless
		// a term between them was left out.
		dict.addUnits(view.codes, view.from, view.length, df, w.length - start, skipped ? -1 : view.shared);
		skipped = false;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	// The same order a build of the same files gives the same terms.
	const endings = few ? yield* mergeEndings(runs, chunk) : yield* sortEndings(runs[0] as EndingRun, gathered, chunk);
	return write({
		dict: dict.finish(endings),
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
	});
};

/** Merge segments at once. */
export const mergeDocSegments = (parts: readonly DocMergePart[]): ArrayBuffer => run(mergeSteps(parts));

import { tokenize } from "./analyzer";
import { FIELDS, type NoteInput, WEIGHTS } from "./fields";
import { detectLanguages } from "./language";
import { TermArray } from "./terms";
import { ByteWriter, readVarint } from "./varint";

/**
 * Index v4: one ArrayBuffer of sections, each read through a typed-array view at
 * an 8-byte-aligned offset recorded in the header. Loading creates views; postings are not parsed.
 *
 *   terms     sorted, one string (UTF-8 on disk) + code-unit offsets; df per term
 *   body      per term: (doc-id gap, count) as varints
 *   meta      per term, sparse: (doc id, precomputed field score, in-name flag) for name, aliases, headings, tags,
 *             folder and links (Jade's trick: the per-field BM25 is done at build time)
 *   docs      path, normalized name, modified time, body length, inbound links, languages (a bit per
 *             language with word forms the note can be in)
 *   averages  field lengths, so a delta segment scores with its base's statistics
 */

export const K1 = 1.2;
/** Length normalization: body (BM25's usual 0.75) and the short fields (0.5). */
export const B_BODY = 0.75;
export const B_META = 0.5;
const MAGIC = 0x3454454a; // "JET4"
const VERSION = 2;
const HEADER_WORDS = 32;

/** BM25 saturation of a count `tf` in a field `len` long, where the average is `avg`. */
export const sat = (tf: number, len: number, avg: number, b: number): number =>
	(tf * (K1 + 1)) / (tf + K1 * (1 - b + (b * len) / Math.max(1, avg)));

/** Average lengths: one per meta field, then the body's. */
export type Averages = Float32Array;

export const averagesOf = (notes: readonly NoteInput[]): Averages => {
	const avg = new Float32Array(FIELDS.length + 1);
	if (!notes.length) return avg.fill(1);
	for (const n of notes) {
		FIELDS.forEach((f, i) => (avg[i] = (avg[i] as number) + n.fields[f].length));
		avg[FIELDS.length] = (avg[FIELDS.length] as number) + n.fields.body.length;
	}
	for (let i = 0; i < avg.length; i++) avg[i] = Math.max(1, (avg[i] as number) / notes.length);
	return avg;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Strings packed as one: code-unit offsets (n + 1) and the UTF-8 bytes of the whole. */
const pack = (strings: readonly string[]): { offsets: Uint32Array; bytes: Uint8Array } => {
	const offsets = new Uint32Array(strings.length + 1);
	let at = 0;
	strings.forEach((s, i) => {
		offsets[i] = at;
		at += s.length;
	});
	offsets[strings.length] = at;
	return { offsets, bytes: encoder.encode(strings.join("")) };
};

type TermBuild = { docs: number[]; tf: number[]; metaDocs: number[]; meta: number[]; inName: number[]; df: number };
/** One note's row in the docs table. */
type DocRow = { path: string; name: string; mtime: number; bodyLen: number; inLinks: number; langs: number };

const newTerm = (): TermBuild => ({ docs: [], tf: [], metaDocs: [], meta: [], inName: [], df: 0 });

/**
 * Build a segment from notes. `averages`: the statistics to score field lengths against (a delta
 * segment passes its base's, so scores stay comparable); by default, this segment's own.
 */
export const buildSegment = (
	notes: readonly NoteInput[],
	inbound: (name: string) => number,
	averages: Averages = averagesOf(notes),
): ArrayBuffer => {
	const table = new Map<string, TermBuild>();
	const entry = (t: string): TermBuild => {
		let e = table.get(t);
		if (!e) table.set(t, (e = newTerm()));
		return e;
	};
	const langs: number[] = [];
	notes.forEach((n, d) => {
		const meta = new Map<string, number>();
		FIELDS.forEach((f, i) => {
			const list = n.fields[f];
			if (!list.length) return;
			const counts = new Map<string, number>();
			for (const t of list) counts.set(t, (counts.get(t) ?? 0) + 1);
			for (const [t, c] of counts)
				meta.set(t, (meta.get(t) ?? 0) + WEIGHTS[f] * sat(c, list.length, averages[i] as number, B_META));
		});
		const body = new Map<string, number>();
		for (const t of n.fields.body) body.set(t, (body.get(t) ?? 0) + 1);
		langs.push(detectLanguages(body));
		for (const [t, c] of body) {
			const e = entry(t);
			e.docs.push(d);
			e.tf.push(c);
		}
		const name = new Set(n.fields.name);
		for (const [t, s] of meta) {
			const e = entry(t);
			e.metaDocs.push(d);
			e.meta.push(s);
			e.inName.push(name.has(t) ? 1 : 0);
		}
		for (const t of new Set([...body.keys(), ...meta.keys()])) entry(t).df++;
	});
	const docs = notes.map((n, d) => ({
		path: n.path,
		// The name as typed words (no compound parts), for the exact-name boost.
		name: tokenize(nameOf(n.path)).join(" "),
		mtime: n.mtime,
		bodyLen: n.fields.body.length,
		inLinks: n.inLinks ?? inbound(nameOf(n.path)),
		langs: langs[d] as number,
	}));
	return writeSegment(table, docs, averages);
};

/** A segment to merge: its live notes are those not marked in `dead`; `path` gives a note's current path. */
export type MergePart = { seg: Segment; dead: Uint8Array | null; path: (d: number) => string };

/**
 * Merge segments into one: their live notes, in order, with postings decoded and
 * re-encoded under new ids. Field scores keep the values their segment computed; the averages of the
 * result are the parts' averages weighted by their live notes.
 */
export const mergeSegments = (parts: readonly MergePart[]): ArrayBuffer => {
	const table = new Map<string, TermBuild>();
	const docs: DocRow[] = [];
	const averages = new Float32Array(FIELDS.length + 1);
	for (const { seg, dead, path } of parts) {
		const remap = new Int32Array(seg.docCount).fill(-1);
		let live = 0;
		for (let d = 0; d < seg.docCount; d++) {
			if (dead?.[d]) continue;
			remap[d] = docs.length;
			docs.push({
				path: path(d),
				name: seg.names[d] as string,
				mtime: seg.mtime[d] as number,
				bodyLen: seg.bodyLen[d] as number,
				inLinks: seg.inLinks[d] as number,
				langs: seg.langs[d] as number,
			});
			live++;
		}
		for (let i = 0; i < averages.length; i++)
			averages[i] = (averages[i] as number) + (seg.averages[i] as number) * live;
		const terms = seg.terms;
		for (let t = 0; t < seg.termCount; t++) {
			const term = terms[t] as string;
			let e = table.get(term);
			const before = e ? e.docs.length + e.metaDocs.length : 0;
			const seen: number[] = [];
			seg.forBody(t, (d, tf) => {
				const n = remap[d] as number;
				if (n < 0) return;
				e ??= newTerm();
				e.docs.push(n);
				e.tf.push(tf);
				seen.push(n);
			});
			for (let k = seg.metaOff[t] as number, end = seg.metaOff[t + 1] as number; k < end; k++) {
				const n = remap[seg.metaDocs[k] as number] as number;
				if (n < 0) continue;
				e ??= newTerm();
				e.metaDocs.push(n);
				e.meta.push(seg.metaScore[k] as number);
				e.inName.push(seg.metaInName[k] as number);
				seen.push(n);
			}
			if (!e) continue;
			if (!before) table.set(term, e);
			e.df += new Set(seen).size;
		}
	}
	const total = docs.length || 1;
	for (let i = 0; i < averages.length; i++) averages[i] = Math.max(1, (averages[i] as number) / total);
	return writeSegment(table, docs, averages);
};

/** Write the sections of a segment from its postings table and docs. */
const writeSegment = (table: Map<string, TermBuild>, docs: readonly DocRow[], averages: Averages): ArrayBuffer => {
	const terms = [...table.keys()].sort();
	const T = terms.length;
	const D = docs.length;
	const termPack = pack(terms);
	const df = new Uint32Array(T);
	const bodyOff = new Uint32Array(T + 1);
	const metaOff = new Uint32Array(T + 1);
	const w = new ByteWriter();
	let metaCount = 0;
	for (const t of terms) metaCount += (table.get(t) as TermBuild).metaDocs.length;
	const metaDocs = new Uint32Array(metaCount);
	const metaScore = new Float32Array(metaCount);
	const metaInName = new Uint8Array(metaCount);
	let m = 0;
	terms.forEach((t, i) => {
		const e = table.get(t) as TermBuild;
		df[i] = e.df;
		bodyOff[i] = w.length;
		let prev = -1;
		for (let k = 0; k < e.docs.length; k++) {
			const doc = e.docs[k] as number;
			w.varint(doc - prev - 1);
			w.varint(e.tf[k] as number);
			prev = doc;
		}
		metaOff[i] = m;
		for (let k = 0; k < e.metaDocs.length; k++) {
			metaDocs[m] = e.metaDocs[k] as number;
			metaInName[m] = e.inName[k] as number;
			metaScore[m++] = e.meta[k] as number;
		}
	});
	bodyOff[T] = w.length;
	metaOff[T] = m;
	const body = w.bytes();
	const paths = pack(docs.map((n) => n.path));
	const names = pack(docs.map((n) => n.name));
	const mtime = Float64Array.from(docs.map((n) => n.mtime));
	const bodyLen = Uint32Array.from(docs.map((n) => n.bodyLen));
	const inLinks = Uint32Array.from(docs.map((n) => n.inLinks));
	const langs = Uint32Array.from(docs.map((n) => n.langs));
	const sections: ArrayBufferView[] = [
		termPack.offsets,
		termPack.bytes,
		df,
		bodyOff,
		body,
		metaOff,
		metaDocs,
		metaScore,
		mtime,
		bodyLen,
		inLinks,
		paths.offsets,
		paths.bytes,
		names.offsets,
		names.bytes,
		averages,
		metaInName,
		langs,
	];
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
		D,
		T,
		metaCount,
		body.byteLength,
		termPack.bytes.byteLength,
		paths.bytes.byteLength,
		names.bytes.byteLength,
	]);
	offsets.forEach((o, i) => (head[9 + i] = o));
	const bytes = new Uint8Array(buf);
	sections.forEach((s, i) => bytes.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), offsets[i]));
	return buf;
};

const nameOf = (path: string): string => (path.split("/").pop() ?? path).replace(/\.md$/i, "").toLowerCase();

/** A segment read from its buffer: typed-array views, with strings decoded on first use. */
export class Segment {
	readonly docCount: number;
	readonly termCount: number;
	readonly df: Uint32Array;
	readonly bodyOff: Uint32Array;
	readonly body: Uint8Array;
	readonly metaOff: Uint32Array;
	readonly metaDocs: Uint32Array;
	readonly metaScore: Float32Array;
	readonly mtime: Float64Array;
	readonly bodyLen: Uint32Array;
	readonly inLinks: Uint32Array;
	readonly averages: Float32Array;
	/** Per meta posting: 1 when the term is in the note's name (for the title boost). */
	readonly metaInName: Uint8Array;
	/** Per note: the languages with word forms it can be in, a bit each (see `languageBit`). */
	readonly langs: Uint32Array;
	private readonly termOffsets: Uint32Array;
	private readonly termBytes: Uint8Array;
	private readonly pathOffsets: Uint32Array;
	private readonly pathBytes: Uint8Array;
	private readonly nameOffsets: Uint32Array;
	private readonly nameBytes: Uint8Array;
	private termList: string[] | null = null;
	private termTable: TermArray | null = null;
	private pathList: string[] | null = null;
	private nameList: string[] | null = null;

	constructor(readonly buffer: ArrayBuffer) {
		const head = new Uint32Array(buffer, 0, HEADER_WORDS);
		if (head[0] !== MAGIC || head[1] !== VERSION) throw new Error("not a Jet index (or another version)");
		const [D, T, M, bodyBytes, termBytes, pathBytes, nameBytes] = [
			head[2],
			head[3],
			head[4],
			head[5],
			head[6],
			head[7],
			head[8],
		] as number[];
		const o = (i: number): number => head[9 + i] as number;
		this.docCount = D as number;
		this.termCount = T as number;
		this.termOffsets = new Uint32Array(buffer, o(0), (T as number) + 1);
		this.termBytes = new Uint8Array(buffer, o(1), termBytes);
		this.df = new Uint32Array(buffer, o(2), T);
		this.bodyOff = new Uint32Array(buffer, o(3), (T as number) + 1);
		this.body = new Uint8Array(buffer, o(4), bodyBytes);
		this.metaOff = new Uint32Array(buffer, o(5), (T as number) + 1);
		this.metaDocs = new Uint32Array(buffer, o(6), M);
		this.metaScore = new Float32Array(buffer, o(7), M);
		this.mtime = new Float64Array(buffer, o(8), D);
		this.bodyLen = new Uint32Array(buffer, o(9), D);
		this.inLinks = new Uint32Array(buffer, o(10), D);
		this.pathOffsets = new Uint32Array(buffer, o(11), (D as number) + 1);
		this.pathBytes = new Uint8Array(buffer, o(12), pathBytes);
		this.nameOffsets = new Uint32Array(buffer, o(13), (D as number) + 1);
		this.nameBytes = new Uint8Array(buffer, o(14), nameBytes);
		this.averages = new Float32Array(buffer, o(15), FIELDS.length + 1);
		this.metaInName = new Uint8Array(buffer, o(16), M);
		this.langs = new Uint32Array(buffer, o(17), D);
	}

	/** The sorted terms (decoded once). */
	get terms(): string[] {
		return (this.termList ??= unpack(this.termBytes, this.termOffsets));
	}

	/** The terms with their counts, as word expansion reads them. */
	get table(): TermArray {
		return (this.termTable ??= new TermArray(this.terms, this.df));
	}

	get paths(): string[] {
		return (this.pathList ??= unpack(this.pathBytes, this.pathOffsets));
	}

	/** Each note's name as its terms joined by spaces, for title boosts. */
	get names(): string[] {
		return (this.nameList ??= unpack(this.nameBytes, this.nameOffsets));
	}

	/** Call `fn(doc, tf)` for each body posting of term `t`. */
	/** Like forBody, stopping (and answering true) once `fn` answers true. */
	someBody(t: number, fn: (doc: number) => boolean): boolean {
		const end = this.bodyOff[t + 1] as number;
		const at = { pos: this.bodyOff[t] as number };
		let doc = -1;
		while (at.pos < end) {
			doc += readVarint(this.body, at) + 1;
			readVarint(this.body, at);
			if (fn(doc)) return true;
		}
		return false;
	}

	forBody(t: number, fn: (doc: number, tf: number) => void): void {
		const end = this.bodyOff[t + 1] as number;
		const at = { pos: this.bodyOff[t] as number };
		let doc = -1;
		while (at.pos < end) {
			doc += readVarint(this.body, at) + 1;
			fn(doc, readVarint(this.body, at));
		}
	}
}

const unpack = (bytes: Uint8Array, offsets: Uint32Array): string[] => {
	const all = decoder.decode(bytes);
	const out: string[] = [];
	for (let i = 0; i + 1 < offsets.length; i++) out.push(all.slice(offsets[i], offsets[i + 1]));
	return out;
};

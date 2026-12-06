import { DictWriter, endingSteps } from "./dict";
import { LAYOUT_VERSION, MAGIC, type SegmentBytes, STATS, sectionsOf, type Tables, writeSteps } from "./segment";

/**
 * Segments of the earlier layouts rewritten in the current one, from their own bytes: the postings,
 * units and files are copied as they are. Nothing is read again, so text and OCR results stay. Pure.
 *
 * Layout 2 (index version 6), as it was written: a header of 32 words (magic, version, files, units,
 * terms, postings bytes, term bytes, then the 18 section offsets), the terms as one UTF-8 string with
 * code-unit offsets, df and posting offsets per term, then the sections the current layout keeps (its
 * stats as now: body, meta and file length sums and counts). Its terms are put in the dictionary.
 *
 * Layout 3 (index version 7): the current header and sections, the postings among them. They are moved
 * out of the buffer, their bytes as they are.
 */

export const OLD_VERSION = 2;
/** The layout before this one: the current sections, the postings among them. */
export const POSTINGS_INSIDE = 3;
export const OLD_HEADER_WORDS = 32;
/** Header words before layout 2's section offsets. */
export const OLD_HEAD = 7;
/** Where layout 2 kept each section's offset: header word `OLD_HEAD` onwards, in this order. */
export const OLD = {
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

/** The layout a segment's buffer is written in (0: not a files segment). */
export const segmentVersion = (buf: ArrayBuffer): number => {
	if (buf.byteLength < OLD_HEADER_WORDS * 4) return 0;
	const head = new Uint32Array(buf, 0, 2);
	return head[0] === MAGIC ? (head[1] as number) : 0;
};

/** Whether a segment is in an earlier layout, which `upgradeSteps` rewrites. */
export const upgradable = (buf: ArrayBuffer): boolean => {
	const v = segmentVersion(buf);
	return v === OLD_VERSION || v === POSTINGS_INSIDE;
};

/** Whether a segment is in the current layout. */
export const current = (buf: ArrayBuffer): boolean => segmentVersion(buf) === LAYOUT_VERSION;

/**
 * The UTF-8 bytes `b` from `at` decoded into code units `out[from, to)`, as `TextDecoder` decodes the
 * text `TextEncoder` wrote. Returns where the bytes read end; throws when they do not make those units.
 * `TextEncoder` writes a lone surrogate as U+FFFD, but no term holds one (the analyzer keeps letters and
 * digits), so the terms decode to the very code units they were.
 */
const decodeUnits = (b: Uint8Array, at: number, out: Uint16Array, from: number, to: number): number => {
	let p = at;
	let k = from;
	while (k < to) {
		const x = b[p++] as number;
		if (x < 0x80) out[k++] = x;
		else if (x < 0xe0) out[k++] = ((x & 0x1f) << 6) | ((b[p++] as number) & 0x3f);
		else if (x < 0xf0) {
			out[k++] = ((x & 0x0f) << 12) | (((b[p] as number) & 0x3f) << 6) | ((b[p + 1] as number) & 0x3f);
			p += 2;
		} else {
			const c =
				(((x & 0x07) << 18) |
					(((b[p] as number) & 0x3f) << 12) |
					(((b[p + 1] as number) & 0x3f) << 6) |
					((b[p + 2] as number) & 0x3f)) -
				0x10000;
			p += 3;
			out[k++] = 0xd800 | (c >> 10);
			out[k++] = 0xdc00 | (c & 0x3ff);
		}
	}
	if (k !== to || p > b.length) throw new Error("a files index term cut short");
	return p;
};

/** A segment of an earlier layout in the current one, in steps of about `chunk` code units or bytes. */
export const upgradeSteps = function* (buf: ArrayBuffer, chunk = 50_000): Generator<void, SegmentBytes> {
	if (!upgradable(buf)) throw new Error("not a Jet files index of an earlier layout");
	if (segmentVersion(buf) === POSTINGS_INSIDE) {
		const s = sectionsOf(buf);
		return yield* writeSteps({ ...s.tables(), postings: s.postings() }, chunk);
	}
	return yield* fromLayout2(buf, chunk);
};

/** A layout 2 segment in the current layout: its terms decoded straight into code units, held once. */
const fromLayout2 = function* (buf: ArrayBuffer, chunk: number): Generator<void, SegmentBytes> {
	const head = new Uint32Array(buf, 0, OLD_HEADER_WORDS);
	const F = head[2] as number;
	const U = head[3] as number;
	const T = head[4] as number;
	const o = (i: number): number => head[OLD_HEAD + i] as number;
	// Term t is code units `units[offsets[t], offsets[t + 1])`.
	const offsets = new Uint32Array(buf, o(OLD.termOffsets), T + 1);
	const df = new Uint32Array(buf, o(OLD.df), T);
	const postingOff = new Uint32Array(buf, o(OLD.postingOff), T + 1);
	const text = new Uint8Array(buf, o(OLD.termBytes), head[6]);
	const units = new Uint16Array(offsets[T] as number);
	const dict = new DictWriter();
	let p = 0;
	let work = 0;
	for (let t = 0; t < T; t++) {
		const from = offsets[t] as number;
		const to = offsets[t + 1] as number;
		p = decodeUnits(text, p, units, from, to);
		dict.addUnits(
			units,
			from,
			to - from,
			df[t] as number,
			(postingOff[t + 1] as number) - (postingOff[t] as number),
		);
		work += to - from + 1;
		if (work >= chunk) {
			work = 0;
			yield;
		}
	}
	if (p !== text.length) throw new Error("a files index with more term bytes than terms");
	const keys = { units, starts: offsets.subarray(0, T), ends: offsets.subarray(1) };
	const endings = yield* endingSteps(keys, null, chunk);
	const tables: Tables = {
		dict: dict.finish(endings),
		terms: T,
		postings: new Uint8Array(buf, o(OLD.postings), head[5]),
		unitLen: new Uint32Array(buf, o(OLD.unitLen), U),
		unitFile: new Uint32Array(buf, o(OLD.unitFile), U),
		unitNo: new Uint32Array(buf, o(OLD.unitNo), U),
		unitKind: new Uint8Array(buf, o(OLD.unitKind), U),
		fileFirst: new Uint32Array(buf, o(OLD.fileFirst), F + 1),
		fileId: new Uint32Array(buf, o(OLD.fileId), F),
		fileKind: new Uint8Array(buf, o(OLD.fileKind), F),
		fileMtime: new Float64Array(buf, o(OLD.fileMtime), F),
		fileSize: new Float64Array(buf, o(OLD.fileSize), F),
		fileCount: new Uint32Array(buf, o(OLD.fileCount), F),
		fileLen: new Uint32Array(buf, o(OLD.fileLen), F),
		stats: new Float64Array(buf, o(OLD.stats), STATS),
		fileLangs: new Uint32Array(buf, o(OLD.fileLangs), F),
	};
	return yield* writeSteps(tables, chunk);
};

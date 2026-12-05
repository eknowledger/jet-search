import { DictWriter, endingSteps } from "./dict";
import { type Tables, write } from "./segment";
import { unitKeys } from "./steps";

/**
 * Segments of the previous layout (2) rewritten in the current one, from their own bytes: the postings,
 * units and files are copied as they are, the terms are put in the dictionary. Nothing is read again,
 * so text and OCR results stay. Pure.
 *
 * Layout 2, as it was written: a header of 32 words (magic, version, files, units, terms, postings bytes,
 * term bytes, then the 18 section offsets), the terms as one UTF-8 string with code-unit offsets, df and
 * posting offsets per term, then the sections the current layout keeps.
 */

const MAGIC = 0x31434f44; // "DOC1"
const OLD_VERSION = 2;
const HEAD_WORDS = 32;
/** Where layout 2 kept each section's offset: header word 7 onwards, in this order. */
const OLD = {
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
/** Stats in layout 2, as now: body, meta and file length sums and counts. */
const STATS = 6;
/** Terms put in the dictionary per step. */
const TERM_STEP = 20_000;

/** The layout a segment's buffer is written in (0: not a files segment). */
export const segmentVersion = (buf: ArrayBuffer): number => {
	if (buf.byteLength < HEAD_WORDS * 4) return 0;
	const head = new Uint32Array(buf, 0, 2);
	return head[0] === MAGIC ? (head[1] as number) : 0;
};

/** Whether a segment is in the previous layout, which `upgradeSteps` rewrites. */
export const upgradable = (buf: ArrayBuffer): boolean => segmentVersion(buf) === OLD_VERSION;

/** A layout 2 segment in the current layout, in steps of about `chunk` terms or comparisons. */
export const upgradeSteps = function* (buf: ArrayBuffer, chunk = 50_000): Generator<void, ArrayBuffer> {
	if (!upgradable(buf)) throw new Error("not a Jet files index of the previous layout");
	const head = new Uint32Array(buf, 0, HEAD_WORDS);
	const F = head[2] as number;
	const U = head[3] as number;
	const T = head[4] as number;
	const o = (i: number): number => head[7 + i] as number;
	const offsets = new Uint32Array(buf, o(OLD.termOffsets), T + 1);
	const df = new Uint32Array(buf, o(OLD.df), T);
	const postingOff = new Uint32Array(buf, o(OLD.postingOff), T + 1);
	const all = new TextDecoder().decode(new Uint8Array(buf, o(OLD.termBytes), head[6]));
	yield;
	const terms: string[] = [];
	const dict = new DictWriter();
	for (let t = 0; t < T; t++) {
		const term = all.slice(offsets[t], offsets[t + 1]);
		terms.push(term);
		dict.add(term, df[t] as number, (postingOff[t + 1] as number) - (postingOff[t] as number));
		if (t % TERM_STEP === TERM_STEP - 1) yield;
	}
	const endings = yield* endingSteps(terms, unitKeys(terms), chunk);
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
	return write(tables);
};

/**
 * A file page's vectors by meaning, with the model Jet already has for notes: the page's word pieces
 * are cut into blocks of at most 256, and each block's vector is the mean of its pieces' rows, as for a
 * note, but only the first 128 numbers (the model's table is ordered by how much each column carries),
 * normalized and kept as int8 (unit length × 127): 128 bytes a block. Pure.
 */
import type { MeaningModel } from "../../meaning/model";
import { tokenize } from "../../meaning/tokenizer";

/** Numbers kept per block vector. */
export const FILE_DIMS = 128;
/** Word pieces per block, at most. */
export const BLOCK_PIECES = 256;
/** Pieces of a question read, at most (as for notes). */
export const QUERY_PIECES = 64;
/** Blocks per page, at most (a page's block number is one byte): about 65,000 pieces. */
export const MAX_BLOCKS = 255;
/** Text tokenized in one go: a long page is read in slices of this many characters. */
export const SLICE_CHARS = 4000;

/** The numbers of a block vector for this model. */
export const dimsOf = (m: MeaningModel): number => Math.min(FILE_DIMS, m.dim);

/** Where a slice of text may end: at a space near `at`, so no word is cut in two. */
const cutAt = (text: string, at: number): number => {
	if (at >= text.length) return text.length;
	const sp = text.lastIndexOf(" ", at);
	const nl = text.lastIndexOf("\n", at);
	const cut = Math.max(sp, nl);
	return cut > at - 400 ? cut + 1 : at;
};

/**
 * A text's known word pieces, in slices (so the caller may pause between them), at most `limit`.
 * Splitting at white space does not change the pieces: the tokenizer splits there anyway.
 */
export const pieceSlices = function* (
	m: MeaningModel,
	text: string,
	limit = MAX_BLOCKS * BLOCK_PIECES,
): Generator<number[]> {
	let left = limit;
	for (let at = 0; at < text.length && left > 0;) {
		const end = cutAt(text, at + SLICE_CHARS);
		const ids = tokenize(text.slice(at, end), m.vocab, m.unk, Infinity).filter((id) => id !== m.unk);
		at = end;
		if (!ids.length) continue;
		const take = ids.length > left ? ids.slice(0, left) : ids;
		left -= take.length;
		yield take;
	}
};

/** The unit-length vector (first `d` numbers) of pieces `ids[a..b)`, as int8, written at `out[o..o+d)`. */
const blockInto = (
	m: MeaningModel,
	d: number,
	ids: ArrayLike<number>,
	a: number,
	b: number,
	out: Int8Array,
	o: number,
): void => {
	const v = new Float32Array(d);
	const D = m.dim;
	for (let i = a; i < b; i++) {
		const id = ids[i] as number;
		const s = m.scales[id] ?? 0;
		const r = id * D;
		for (let j = 0; j < d; j++) v[j] = (v[j] as number) + (m.table[r + j] ?? 0) * s;
	}
	let n = 0;
	for (let j = 0; j < d; j++) n += (v[j] as number) ** 2;
	n = Math.sqrt(n) || 1;
	for (let j = 0; j < d; j++) out[o + j] = Math.max(-127, Math.min(127, Math.round(((v[j] as number) / n) * 127)));
};

/**
 * A page's block vectors from its known pieces: as few blocks of at most 256 pieces as cover it, all of
 * about the same size (so no block is a short tail). Empty when the page has no known piece.
 */
export const pageBlocks = (m: MeaningModel, ids: ArrayLike<number>): Int8Array => {
	const d = dimsOf(m);
	const len = Math.min(ids.length, MAX_BLOCKS * BLOCK_PIECES);
	if (!len) return new Int8Array(0);
	const count = Math.ceil(len / BLOCK_PIECES);
	const out = new Int8Array(count * d);
	for (let k = 0; k < count; k++) {
		const a = Math.floor((k * len) / count);
		const b = Math.floor(((k + 1) * len) / count);
		blockInto(m, d, ids, a, b, out, k * d);
	}
	return out;
};

/** A page's block vectors from its text, in one go (tests and the offline measurement). */
export const textBlocks = (m: MeaningModel, text: string): Int8Array => {
	const all: number[] = [];
	for (const s of pieceSlices(m, text)) for (const id of s) all.push(id);
	return pageBlocks(m, all);
};

/** A search's vector (first `d` numbers, unit length, float), or null when no piece of it is known. */
export const queryVector = (m: MeaningModel, text: string): Float32Array | null => {
	const ids = tokenize(text, m.vocab, m.unk, QUERY_PIECES).filter((id) => id !== m.unk);
	if (!ids.length) return null;
	const d = dimsOf(m);
	const v = new Float32Array(d);
	for (const id of ids) {
		const s = m.scales[id] ?? 0;
		const r = id * m.dim;
		for (let j = 0; j < d; j++) v[j] = (v[j] as number) + (m.table[r + j] ?? 0) * s;
	}
	let n = 0;
	for (let j = 0; j < d; j++) n += (v[j] as number) ** 2;
	n = Math.sqrt(n) || 1;
	for (let j = 0; j < d; j++) v[j] = (v[j] as number) / n;
	return v;
};

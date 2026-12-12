import type { Bytes } from "./bytes";

/**
 * How the files index writes a term's postings: per unit holding it, in order, varint(gap * 2 + (tf > 1))
 * where the gap is the units passed since the one before (the first: since -1), then varint(tf - 2) when
 * tf is over one. Everything that reads or writes postings goes through here, but the query's posting
 * loop, which reads them as `readPosting` does with locals of its own (a test holds the two together). Pure.
 */

/** One posting: the gap from the unit before (less one) with the "tf over one" bit, then the rest of tf. */
export const writePosting = (w: Bytes, gap: number, tf: number): void => {
	if (tf > 1) {
		w.varint(gap * 2 + 1);
		w.varint(tf - 2);
	} else w.varint(gap * 2);
};

/** A place in a posting list, and the posting read there: its unit (from -1 before the first) and tf. */
export type PostingAt = { pos: number; unit: number; tf: number };

/** Read the posting at `at.pos` into `at` (its unit counted from `at.unit`), and move past it. */
export const readPosting = (p: Uint8Array, at: PostingAt): void => {
	let pos = at.pos;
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
	at.unit += (v >>> 1) + 1;
	at.tf = tf;
	at.pos = pos;
};

/** Where the one posting at `pos` ends (its value, and its count when the value's low bit says so). */
export const skipPosting = (p: Uint8Array, pos: number): number => {
	let b = p[pos++] as number;
	const more = b & 1;
	while (b & 0x80) b = p[pos++] as number;
	if (more) while ((p[pos++] as number) & 0x80);
	return pos;
};

/** The first value of a list at `pos`, and where it ends: for a merge that rewrites only that value. */
export const firstValue = (p: Uint8Array, at: { pos: number; value: number }): void => {
	let pos = at.pos;
	let b = p[pos++] as number;
	let v = b & 0x7f;
	for (let sh = 7; b & 0x80; sh += 7) v |= ((b = p[pos++] as number) & 0x7f) << sh;
	at.value = v >>> 0;
	at.pos = pos;
};

/** The last unit of the list `[from, to)` (gaps summed, counts skipped). */
export const lastUnit = (p: Uint8Array, from: number, to: number): number => {
	let pos = from;
	let u = -1;
	while (pos < to) {
		let b = p[pos++] as number;
		let v = b & 0x7f;
		for (let sh = 7; b & 0x80; sh += 7) v |= ((b = p[pos++] as number) & 0x7f) << sh;
		v >>>= 0;
		if (v & 1) while ((p[pos++] as number) & 0x80);
		u += (v >>> 1) + 1;
	}
	return u;
};

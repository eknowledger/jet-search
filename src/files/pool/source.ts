import type { ByteSource } from "../readers/types";
import { ByteReadError } from "./bytes";

/**
 * A synchronous byte source over a file the extraction worker has not read: ranged requests to the
 * file's resource URL, in blocks of 64 KB kept in a small cache, so a reader that walks a large file
 * (a PDF's objects) holds only what it touches. Measured in an Obsidian extraction worker: a synchronous
 * XMLHttpRequest with a `Range` header is honoured (status 200, no Content-Range), about 0.3 ms a read
 * on a 192 MB file, and the renderer's memory does not grow. Every reply is checked by its length; a
 * reply of the whole file (the range ignored) is kept and served from memory.
 */

/** One ranged read: `length` bytes from `offset` (a reply of any length; the source checks it). */
export type RangeRead = (url: string, offset: number, length: number) => Uint8Array;

/** A ranged read by synchronous XMLHttpRequest (allowed in workers). Throws `ByteReadError`. */
export const xhrRange: RangeRead = (url, offset, length) => {
	const x = new XMLHttpRequest();
	try {
		x.open("GET", url, false);
		x.responseType = "arraybuffer";
		x.setRequestHeader("Range", `bytes=${offset}-${offset + length - 1}`);
		x.send();
	} catch (e) {
		throw new ByteReadError("unreadable", e instanceof Error ? e.message : "request failed");
	}
	if (x.status !== 200 && x.status !== 206 && x.status !== 0)
		throw new ByteReadError("unreadable", `status ${x.status}`);
	return new Uint8Array(x.response as ArrayBuffer);
};

/**
 * Measured on PDFs of 8 to 200 MB: blocks of 256 KB fetched up to twice the file (each small object pulled in
 * the pictures around it); 64 KB blocks fetch it about once, in about twice as many reads, with the same time.
 */
export const BLOCK_BYTES = 64 * 1024;
const CACHED_BLOCKS = 32;

export type SourceOptions = {
	block?: number;
	blocks?: number;
	/** Bytes read so far (the heartbeat). */
	onRead?: (bytes: number) => void;
};

export const rangeSource = (get: RangeRead, url: string, size: number, o: SourceOptions = {}): ByteSource => {
	const B = o.block ?? BLOCK_BYTES;
	const max = o.blocks ?? CACHED_BLOCKS;
	const cache = new Map<number, Uint8Array>();
	let whole: Uint8Array | null = null;
	let fetched = 0;
	/** `length` bytes at `offset` from the file (offset + length <= size), checked. */
	const fetch = (offset: number, length: number): Uint8Array => {
		const got = get(url, offset, length);
		fetched += got.length;
		o.onRead?.(fetched);
		if (got.length === length) return got;
		if (got.length === size) {
			// The range was not applied: the whole file came back; it is kept.
			whole = got;
			return got.subarray(offset, offset + length);
		}
		throw new ByteReadError("changing", `range ${offset}+${length}: ${got.length} bytes`);
	};
	const block = (i: number): Uint8Array => {
		const hit = cache.get(i);
		if (hit) {
			cache.delete(i);
			cache.set(i, hit);
			return hit;
		}
		const off = i * B;
		const b = fetch(off, Math.min(B, size - off));
		if (whole) return b;
		cache.set(i, b);
		while (cache.size > max) cache.delete(cache.keys().next().value as number);
		return b;
	};
	return {
		size,
		read(offset, length) {
			const start = Math.max(0, Math.floor(offset));
			const end = Math.min(size, start + Math.max(0, Math.floor(length)));
			if (end <= start) return new Uint8Array(0);
			if (whole) return whole.subarray(start, end);
			const first = Math.floor(start / B);
			const last = Math.floor((end - 1) / B);
			if (first === last) {
				const b = block(first);
				return whole
					? (whole as Uint8Array).subarray(start, end)
					: b.subarray(start - first * B, end - first * B);
			}
			// A long read goes straight to the file, past the cache.
			if (last - first >= 4) return fetch(start, end - start);
			const out = new Uint8Array(end - start);
			for (let i = first; i <= last; i++) {
				const b = block(i);
				if (whole) return (whole as Uint8Array).subarray(start, end);
				const from = Math.max(start, i * B);
				const to = Math.min(end, (i + 1) * B);
				out.set(b.subarray(from - i * B, to - i * B), from - start);
			}
			return out;
		},
	};
};

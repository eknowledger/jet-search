/**
 * Reading a file's bytes in the extraction worker from the address discovery gave (the vault adapter's
 * resource URL), without ever holding more than the file itself: the reply is streamed into a buffer of
 * the listed size. Where a stream is missing, the file is read in ranges.
 *
 * Obsidian's resource handler honours a `Range` header but answers status 200 with no
 * `Content-Range` (and no length): nothing in the headers says whether the range was applied, so every
 * reply is checked by its length. A reply of the whole file to a ranged request is used as the whole file.
 */

/** The part of `fetch` used here (the worker's own, or a test's). */
export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export type ByteErrorCode =
	/** Could not be fetched: gone, locked, no permission, no handler. */
	| "unreadable"
	/** More or fewer bytes than the listed size: the file is changing. */
	| "changing";

export class ByteReadError extends Error {
	readonly code: ByteErrorCode;
	constructor(code: ByteErrorCode, message?: string) {
		super(message ?? code);
		this.name = "ByteReadError";
		this.code = code;
	}
}

/** Ranges are this long when a file is read in ranges. */
export const RANGE_BYTES = 8 * 1024 * 1024;

const get = async (fetch: FetchLike, url: string, headers?: Record<string, string>): Promise<Response> => {
	let res: Response;
	try {
		res = await fetch(url, headers ? { headers } : undefined);
	} catch (e) {
		throw new ByteReadError("unreadable", e instanceof Error ? e.message : "fetch failed");
	}
	// Status 0 is what some local handlers give for a good reply.
	if (!res.ok && res.status !== 0) throw new ByteReadError("unreadable", `status ${res.status}`);
	return res;
};

/**
 * `len` bytes from `off`, checked by length. When the handler ignored the range and sent the whole file
 * (its length is the file's size), `whole` holds it.
 */
export const readRange = async (
	fetch: FetchLike,
	url: string,
	off: number,
	len: number,
	size: number,
): Promise<{ bytes: Uint8Array; whole: Uint8Array | null }> => {
	if (len <= 0) return { bytes: new Uint8Array(0), whole: null };
	const res = await get(fetch, url, { Range: `bytes=${off}-${off + len - 1}` });
	const buf = new Uint8Array(await res.arrayBuffer());
	if (buf.length === len) return { bytes: buf, whole: off === 0 && len === size ? buf : null };
	// The range was not applied: the whole file came back.
	if (buf.length === size) return { bytes: buf.subarray(off, off + len), whole: buf };
	throw new ByteReadError("changing", `range ${off}+${len}: ${buf.length} bytes`);
};

export type ReadOptions = {
	/** Called as bytes arrive (the heartbeat). */
	onProgress?: (bytes: number) => void;
	/** Read in ranges even when the reply streams (tests; handlers whose stream is slow). */
	ranges?: boolean;
	rangeBytes?: number;
};

/** The whole file, `size` bytes, streamed or read in ranges. Throws `ByteReadError`. */
export const readWhole = async (
	fetch: FetchLike,
	url: string,
	size: number,
	o: ReadOptions = {},
): Promise<Uint8Array> => {
	if (!o.ranges) {
		const res = await get(fetch, url);
		const reader = res.body?.getReader();
		if (!reader) {
			const buf = new Uint8Array(await res.arrayBuffer());
			if (buf.length !== size) throw new ByteReadError("changing", `${buf.length} bytes, listed ${size}`);
			o.onProgress?.(buf.length);
			return buf;
		}
		const out = new Uint8Array(size);
		let at = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (at + value.length > size) {
				void reader.cancel().catch(() => undefined);
				throw new ByteReadError("changing", `more than the listed ${size} bytes`);
			}
			out.set(value, at);
			at += value.length;
			o.onProgress?.(at);
		}
		if (at !== size) throw new ByteReadError("changing", `${at} bytes, listed ${size}`);
		return out;
	}
	const step = o.rangeBytes ?? RANGE_BYTES;
	const out = new Uint8Array(size);
	for (let off = 0; off < size; off += step) {
		const len = Math.min(step, size - off);
		const r = await readRange(fetch, url, off, len, size);
		if (r.whole) {
			o.onProgress?.(size);
			return r.whole;
		}
		out.set(r.bytes, off);
		o.onProgress?.(off + len);
	}
	// A file that grew at its end is not seen here; its new stat re-queues it.
	return out;
};

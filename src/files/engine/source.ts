import { skipPosting } from "./postings";

/**
 * Where a segment's postings are read from: its bytes in memory, or a file read a list at a time as a
 * query needs it. Everything reads postings through this and never knows which it has. Pure.
 */
export type PostingSource = {
	/** Bytes the postings take. */
	readonly byteLength: number;
	/**
	 * Make the postings bytes `[from, to)` readable: they are `bytes[at, at + to - from)` for the `at` this
	 * returns, until the next read of this source (file sources share one buffer: until the next read of
	 * any). No view is made: a merge reads millions of lists.
	 */
	read(from: number, to: number): number;
	/** What the last read made readable is in. */
	readonly bytes: Uint8Array;
	/** Where the one posting at `pos` ends: a term held once has no stored length, its posting says. */
	skip(pos: number): number;
	/**
	 * A reader of its own for reading every list in order from the start (a merge): reading through it
	 * moves nothing a query reads, nor the other way round.
	 */
	inOrder(): PostingSource;
	/** Let go of what reading holds until the next read: for an index left alone a while. */
	rest(): void;
	/** Let go of the file: nothing is read after this. */
	close(): void;
};

/** The postings bytes `[from, to)` of `source` as a view, good as long as a read's bytes are. */
export const readView = (source: PostingSource, from: number, to: number): Uint8Array => {
	const at = source.read(from, to);
	return source.bytes.subarray(at, at + to - from);
};

/** Postings in memory, read where they are. */
export const memoryPostings = (bytes: Uint8Array): PostingSource => {
	const source: PostingSource = {
		byteLength: bytes.byteLength,
		bytes,
		read: (from) => from,
		skip: (pos) => skipPosting(bytes, pos),
		inOrder: () => source,
		rest() {},
		close() {},
	};
	return source;
};

/** A file of postings, read at a byte position as a synchronous access handle reads one. */
export type PostingFile = {
	/** Read into `into` from byte `at`: the bytes read. */
	read(into: Uint8Array, at: number): number;
	close(): void;
};

/** Bytes one posting takes at most: a value and a count, varints of five bytes each. */
const MAX_POSTING = 10;
/**
 * Bytes read around a posting skipped: a block's terms held once lie mostly side by side, short lists
 * between, so one read serves a block or more and the lists of those terms too. On an index of 1,400
 * files (40 MiB), 4 KB took typing's reads from about 15 a query to 4 (256 bytes: 15), and a read this
 * small costs what one of a single posting does.
 */
const NEAR_BYTES = 4096;
/** Bytes a merge reads ahead in a file: a read per few hundred lists, a small buffer per part. */
const IN_ORDER_BYTES = 256 * 1024;
/** A read buffer's first size: most lists a query reads are far smaller. */
const READ_MIN = 16 * 1024;
/**
 * A read buffer grows to the longest list in steps of this, so it holds at most this much more than
 * that list (grown to a power of two, a list a little over one would nearly double it).
 */
const READ_STEP = 64 * 1024;
const EMPTY = new Uint8Array(0);

/**
 * The one buffer file sources read lists into, grown to the longest list read (in steps of 64 KB) and
 * let go at rest. One for all segments: a query reads one list at a time.
 */
export class ReadBuffer {
	private buf: Uint8Array | null = null;

	/** Room for `n` bytes from the start of `bytes`, which the next `take` reuses. */
	take(n: number): void {
		if (this.buf && this.buf.length >= n) return;
		this.buf = new Uint8Array(n <= READ_MIN ? READ_MIN : Math.ceil(n / READ_STEP) * READ_STEP);
	}

	/** The buffer (empty at rest). */
	get bytes(): Uint8Array {
		return this.buf ?? EMPTY;
	}

	/** Bytes held now. */
	get byteLength(): number {
		return this.buf?.byteLength ?? 0;
	}

	rest(): void {
		this.buf = null;
	}
}

/** Fill `into` from the file at byte `at`; a file shorter than its postings is not read as if whole. */
const fill = (file: PostingFile, into: Uint8Array, at: number): void => {
	if (file.read(into, at) !== into.length) throw new Error("a files index postings file cut short");
};

/**
 * Postings read from a file as lists are needed: each list into the shared `buffer`, each posting
 * skipped from a few hundred bytes read around it.
 */
export const filePostings = (file: PostingFile, byteLength: number, buffer: ReadBuffer): PostingSource => {
	let near: Uint8Array | null = null;
	let nearAt = 0;
	let nearEnd = 0;
	/** What the last read is in: the bytes around the last skip, or the shared buffer. */
	let last: Uint8Array = buffer.bytes;
	return {
		byteLength,
		get bytes() {
			return last;
		},
		read(from, to) {
			// A list among the bytes read for a skip (a term held once is read so): no read of its own.
			if (near && from >= nearAt && to <= nearEnd) {
				last = near;
				return from - nearAt;
			}
			buffer.take(to - from);
			last = buffer.bytes;
			fill(file, last.subarray(0, to - from), from);
			return 0;
		},
		skip(pos) {
			if (!near || pos < nearAt || Math.min(byteLength, pos + MAX_POSTING) > nearEnd) {
				near ??= new Uint8Array(NEAR_BYTES);
				nearAt = pos;
				nearEnd = Math.min(byteLength, pos + NEAR_BYTES);
				fill(file, near.subarray(0, nearEnd - nearAt), pos);
			}
			return nearAt + skipPosting(near, pos - nearAt);
		},
		inOrder: () => fileInOrder(file, byteLength),
		rest() {
			buffer.rest();
			near = null;
			last = buffer.bytes;
		},
		close() {
			file.close();
		},
	};
};

/** A file read in order through a window of its own, read ahead and grown to the longest list. */
const fileInOrder = (file: PostingFile, byteLength: number): PostingSource => {
	let win = new Uint8Array(0);
	let at = 0;
	let end = 0;
	/** Bytes `[from, to)` in the window. */
	const have = (from: number, to: number): void => {
		if (from >= at && to <= end) return;
		const n = Math.min(byteLength - from, Math.max(IN_ORDER_BYTES, to - from));
		if (n > win.length) win = new Uint8Array(Math.max(n, IN_ORDER_BYTES));
		fill(file, win.subarray(0, n), from);
		at = from;
		end = from + n;
	};
	const source: PostingSource = {
		byteLength,
		get bytes() {
			return win;
		},
		read(from, to) {
			have(from, to);
			return from - at;
		},
		skip(pos) {
			have(pos, Math.min(byteLength, pos + MAX_POSTING));
			return at + skipPosting(win, pos - at);
		},
		inOrder: () => fileInOrder(file, byteLength),
		rest() {},
		close() {},
	};
	return source;
};

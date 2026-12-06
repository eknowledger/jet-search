import type { PostingFile } from "../../src/files/engine/source";

/** A file of postings in memory, read as a synchronous access handle reads one, counting reads and bytes. */
export const countingFile = (bytes: Uint8Array) => {
	const file = {
		reads: 0,
		bytesRead: 0,
		closed: false,
		read(into: Uint8Array, at: number): number {
			if (file.closed) throw new Error("read after close");
			const n = Math.max(0, Math.min(into.length, bytes.length - at));
			into.set(bytes.subarray(at, at + n));
			file.reads++;
			file.bytesRead += n;
			return n;
		},
		close() {
			file.closed = true;
		},
	};
	return file satisfies PostingFile;
};

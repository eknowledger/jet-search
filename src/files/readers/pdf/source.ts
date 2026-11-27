/**
 * Random access to the bytes of a file, so a large PDF (a scan of hundreds of megabytes) is read by ranges: only the
 * objects the text needs are read, never the images.
 */
export type ByteSource = {
	/** Length of the file in bytes. */
	readonly size: number;
	/** The bytes in [offset, offset + length), cut at the end of the file. */
	read(offset: number, length: number): Uint8Array;
};

/** A source over bytes already in memory (no copies). */
export const memorySource = (b: Uint8Array): ByteSource => ({
	size: b.length,
	read: (o, n) => b.subarray(o, Math.min(b.length, o + n)),
});

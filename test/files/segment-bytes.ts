import type { SegmentBytes } from "../../src/files/engine/segment";
import { type PostingSource, readView } from "../../src/files/engine/source";

/** A segment's bytes, its buffer and its postings, to compare whole. */
export const bytes = (b: SegmentBytes | { head: ArrayBuffer; postings: PostingSource }): Uint8Array[] => [
	new Uint8Array(b.head),
	b.postings instanceof Uint8Array ? b.postings : readView(b.postings, 0, b.postings.byteLength),
];

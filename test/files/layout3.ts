import { type DocSegment, MAGIC, sectionsOf } from "../../src/files/engine/segment";
import { readView } from "../../src/files/engine/source";
import { POSTINGS_INSIDE } from "../../src/files/engine/upgrade";

/**
 * A segment written again in the layout before this one (3), as index version 7 wrote it: for tests of
 * the upgrade. The header and sections of now (a header of 48 words: magic, version, files, units, terms,
 * then each section's offset and byte length), the postings among the sections, fifth.
 */
export const asLayout3 = (seg: DocSegment): ArrayBuffer => {
	const d = sectionsOf(seg.buffer).tables().dict;
	const sections: ArrayBufferView[] = [
		d.text,
		d.counts,
		d.blocks,
		d.endings,
		readView(seg.postings, 0, seg.postings.byteLength),
		seg.unitLen,
		seg.unitFile,
		seg.unitNo,
		seg.unitKind,
		seg.fileFirst,
		seg.fileId,
		seg.fileKind,
		seg.fileMtime,
		seg.fileSize,
		seg.pages,
		seg.fileLen,
		seg.stats,
		seg.fileLangs,
		d.dfs,
		d.dfOver,
		d.heads,
	];
	const WORDS = 48;
	let size = WORDS * 4;
	const at: number[] = [];
	for (const s of sections) {
		size = (size + 7) & ~7;
		at.push(size);
		size += s.byteLength;
	}
	const out = new ArrayBuffer((size + 7) & ~7);
	const head = new Uint32Array(out, 0, WORDS);
	head.set([MAGIC, POSTINGS_INSIDE, seg.fileCount, seg.unitCount, seg.termCount]);
	const bytes = new Uint8Array(out);
	sections.forEach((s, i) => {
		head[5 + 2 * i] = at[i] as number;
		head[5 + 2 * i + 1] = s.byteLength;
		bytes.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), at[i]);
	});
	return out;
};

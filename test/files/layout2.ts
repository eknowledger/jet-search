import { DocSegment, MAGIC } from "../../src/files/engine/segment";
import { readView } from "../../src/files/engine/source";
import { OLD, OLD_HEAD, OLD_HEADER_WORDS, OLD_VERSION } from "../../src/files/engine/upgrade";

/**
 * A segment written again in the previous layout (2), as that version wrote it: for tests of the upgrade.
 * A header of 32 words (magic, version, files, units, terms, postings bytes, term bytes, then the section
 * offsets), the terms as one UTF-8 string with code-unit offsets, df and posting offsets per term, then
 * the postings, units and files as the current layout keeps them.
 */
export const asLayout2 = (buf: ArrayBuffer): ArrayBuffer => {
	const seg = new DocSegment(buf);
	const T = seg.termCount;
	const terms = Array.from({ length: T }, (_, t) => seg.table.term(t));
	const offsets = new Uint32Array(T + 1);
	for (let t = 0; t < T; t++) offsets[t + 1] = (offsets[t] as number) + (terms[t] as string).length;
	const text = new TextEncoder().encode(terms.join(""));
	const df = Uint32Array.from(terms, (_, t) => seg.table.df(t));
	const postingOff = Uint32Array.from({ length: T + 1 }, (_, t) =>
		t < T ? seg.table.postingStart(t) : seg.postings.byteLength,
	);
	const sections: ArrayBufferView[] = [];
	sections[OLD.termOffsets] = offsets;
	sections[OLD.termBytes] = text;
	sections[OLD.df] = df;
	sections[OLD.postingOff] = postingOff;
	sections[OLD.postings] = readView(seg.postings, 0, seg.postings.byteLength);
	sections[OLD.unitLen] = seg.unitLen;
	sections[OLD.unitFile] = seg.unitFile;
	sections[OLD.unitNo] = seg.unitNo;
	sections[OLD.unitKind] = seg.unitKind;
	sections[OLD.fileFirst] = seg.fileFirst;
	sections[OLD.fileId] = seg.fileId;
	sections[OLD.fileKind] = seg.fileKind;
	sections[OLD.fileMtime] = seg.fileMtime;
	sections[OLD.fileSize] = seg.fileSize;
	sections[OLD.fileCount] = seg.pages;
	sections[OLD.fileLen] = seg.fileLen;
	sections[OLD.stats] = seg.stats;
	sections[OLD.fileLangs] = seg.fileLangs;
	let size = OLD_HEADER_WORDS * 4;
	const at: number[] = [];
	for (const s of sections) {
		size = (size + 7) & ~7;
		at.push(size);
		size += s.byteLength;
	}
	const out = new ArrayBuffer((size + 7) & ~7);
	const head = new Uint32Array(out, 0, OLD_HEADER_WORDS);
	head.set([MAGIC, OLD_VERSION, seg.fileCount, seg.unitCount, T, seg.postings.byteLength, text.byteLength]);
	head.set(at, OLD_HEAD);
	const bytes = new Uint8Array(out);
	sections.forEach((s, i) => bytes.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), at[i]));
	return out;
};

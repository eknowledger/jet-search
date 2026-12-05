import { DocSegment } from "../../src/files/engine/segment";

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
	const sections: ArrayBufferView[] = [
		offsets,
		text,
		df,
		postingOff,
		seg.postings,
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
	];
	let size = 32 * 4;
	const at: number[] = [];
	for (const s of sections) {
		size = (size + 7) & ~7;
		at.push(size);
		size += s.byteLength;
	}
	const out = new ArrayBuffer((size + 7) & ~7);
	new Uint32Array(out, 0, 32).set([
		0x31434f44,
		2,
		seg.fileCount,
		seg.unitCount,
		T,
		seg.postings.byteLength,
		text.byteLength,
		...at,
	]);
	const bytes = new Uint8Array(out);
	sections.forEach((s, i) => bytes.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), at[i]));
	return out;
};

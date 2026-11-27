/**
 * The zip-based Office formats share one entry: the zip is opened under the context's limits and its parts
 * say what it is (Word, Excel, PowerPoint, OpenDocument, EPUB), whatever the extension claims. Also the unit
 * helpers these readers share: unit 0, slices, sheet blocks, the final result.
 */

import { metaText, UnitSink, fileMeta, type Doc, type DocUnit } from "../common/doc";
import { openZipFor } from "../common/parts";
import { ZipError, type Zip } from "../common/zip";
import { ReadError, type FileReadResult, type ReadContext } from "../types";
import { docxFromZip } from "./docx";
import { epubFromZip } from "./epub";
import { odfFromZip } from "./odf";
import { pptxFromZip } from "./pptx";
import { xlsxFromZip } from "./xlsx";

export type ZipKind = "docx" | "xlsx" | "pptx" | "odf" | "epub";

/** What a zip holds, from its parts. */
export const sniffZipKind = (zip: Zip): ZipKind | null => {
	if (zip.get("META-INF/container.xml") && !zip.get("content.xml")) return "epub";
	if (zip.get("mimetype") && zip.get("content.xml")) return "odf";
	if (zip.get("[Content_Types].xml")) {
		const keys = [...zip.entries.keys()];
		if (zip.get("word/document.xml") || keys.some((k) => k.startsWith("word/"))) return "docx";
		if (keys.some((k) => k.startsWith("xl/"))) return "xlsx";
		if (keys.some((k) => k.startsWith("ppt/"))) return "pptx";
	}
	return null;
};

/** Reads any zip-based Office file by what it holds. */
export const readOfficeZip = async (bytes: Uint8Array, ctx: ReadContext): Promise<FileReadResult> => {
	checkDeadline(ctx);
	const zip = await openZipFor(bytes, ctx);
	switch (sniffZipKind(zip)) {
		case "docx":
			return docxFromZip(zip, ctx);
		case "xlsx":
			return xlsxFromZip(zip, ctx);
		case "pptx":
			return pptxFromZip(zip, ctx);
		case "odf":
			return odfFromZip(zip, ctx);
		case "epub":
			return epubFromZip(zip, ctx);
		default:
			throw new ZipError("unknown zip kind", "kind");
	}
};

/** Refuses to start a read whose deadline has already passed. */
export const checkDeadline = (ctx: ReadContext): void => {
	if (performance.now() > ctx.deadline) throw new ReadError("timeout", "deadline passed");
};

// --- unit helpers ---

/** A sink with unit 0 (the searchable properties, headings and `extraMeta` lines) already added. */
export const startSink = (doc: Doc, ctx: ReadContext, extraMeta: readonly string[] = []): UnitSink => {
	const sink = new UnitSink(ctx);
	const mt = metaText(doc, extraMeta);
	if (mt.trim()) sink.add("properties", mt, undefined, 0);
	return sink;
};

/** Adds a text, cut into slices labelled "label, part k" when long. */
export const addSliced = (sink: UnitSink, label: string, text: string, extra?: string): boolean =>
	sink.addSliced(label, text, (k) => (k === 1 ? label : `${label}, part ${k}`), extra);

export const finish = (doc: Doc, sink: UnitSink, kind: string, count?: number): FileReadResult => ({
	kind,
	meta: fileMeta(doc.meta, count),
	units: sink.units,
	flags: doc.truncated || sink.truncated ? ["truncated"] : [],
});

/** Rows a sheet block holds at least, with at least BLOCK_MIN characters; a block closes anyway at BLOCK_MAX. */
const BLOCK_ROWS = 25;
const BLOCK_MIN = 1000;
const BLOCK_MAX = 3000;

/**
 * Adds a sheet unit as blocks of rows, cut at row boundaries (the newline at the cut is dropped, so joining the
 * blocks with "\n" keeps the words). Label: the sheet name for a one-block sheet, else "name, rows a-b".
 */
export const addSheetBlocks = (sink: UnitSink, u: DocUnit, name: string): boolean => {
	const a = u.anchors;
	const text = u.text;
	if (!a || a.off.length === 0 || text.length <= BLOCK_MAX) return addSliced(sink, name, text);
	const blocks: { from: number; to: number; r0: number; r1: number }[] = [];
	let b0 = 0;
	let rows = 1;
	const n = a.off.length;
	for (let k = 1; k < n; k++) {
		if (a.row[k] === a.row[k - 1]) continue;
		const chars = a.off[k]! - 1 - a.off[b0]!;
		if ((rows >= BLOCK_ROWS && chars >= BLOCK_MIN) || chars >= BLOCK_MAX) {
			blocks.push({ from: a.off[b0]!, to: a.off[k]! - 1, r0: a.row[b0]!, r1: a.row[k - 1]! });
			b0 = k;
			rows = 1;
		} else rows++;
	}
	blocks.push({ from: a.off[b0]!, to: text.length, r0: a.row[b0]!, r1: a.row[n - 1]! });
	if (blocks.length === 1) return addSliced(sink, name, text);
	if (blocks[0]!.from > 0) blocks[0]!.from = 0;
	for (const b of blocks)
		if (!addSliced(sink, `${name}, rows ${b.r0}-${b.r1}`, text.slice(b.from, b.to))) return false;
	return true;
};

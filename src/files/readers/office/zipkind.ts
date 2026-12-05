/**
 * The zip-based Office formats share one entry: the zip is opened under the context's limits and its parts
 * say what it is (Word, Excel, PowerPoint, OpenDocument, EPUB), whatever the extension claims. Also the unit
 * helpers these readers share: unit 0, slices, sheet blocks, the final result.
 */

import { budgetFor, chargeInflated, inflatedFor, LimitError, linkContext } from "../common/budget";
import { isCfb, openCfb, type Cfb } from "../common/cfb";
import { guard, metaText, UnitSink, fileMeta, type Doc, type DocUnit } from "../common/doc";
import { isZip, openZipFor } from "../common/parts";
import { fromByteSource, ZipError, type Zip, type ZipSource } from "../common/zip";
import { ReadError, type ByteSource, type FileReader, type FileReadResult, type ReadContext } from "../types";
import { docxFromZip } from "./docx";
import { gunzip, isGzip, metafileText } from "./metafile";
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

/** Reads any zip-based Office file by what it holds, from its bytes or a source (read by ranges). */
export const readOfficeZip = async (bytes: Uint8Array | ZipSource, ctx: ReadContext): Promise<FileReadResult> => {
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

/** A zip-based Office file read by ranges: its parts are fetched as they are read, the file is never held whole. */
export const readOfficeSource = (src: ByteSource, ctx: ReadContext): Promise<FileReadResult> =>
	guard(src, ctx, () => readOfficeZip(fromByteSource(src), ctx));

/** Contexts of documents read from inside another one: they never open embedded documents themselves (depth 1). */
const EMBEDDED = new WeakSet<ReadContext>();

/** Embedded documents larger than this (stored size) are not opened. */
const EMBED_MAX_BYTES = 16 << 20;
/** Most embedded documents read from one file, and most stored bytes of them in total. */
const EMBED_MAX_COUNT = 16;
const EMBED_MAX_TOTAL = 48 << 20;

const EMBED_NAME = /^(word|xl|ppt)\/embeddings\/[^/]+\.(docx|docm|xlsx|xlsm|pptx|pptm|bin|doc|xls|ppt)$/i;

/**
 * Readers for embedded legacy documents (Word, Excel, PowerPoint 97 to 2003, also wrapped as OLE objects): none
 * by default, since the legacy readers are off by default; `setEmbeddedLegacyReaders` turns them on with the
 * legacy formats. An OLE object that wraps a modern Office file (a "Package" stream) is always read.
 */
let legacyReaders: readonly FileReader[] = [];
export const setEmbeddedLegacyReaders = (readers: readonly FileReader[]): void => {
	legacyReaders = readers;
};

/** The legacy reader for a compound file, by the stream that names its format. */
const legacyFor = (cfb: Cfb): FileReader | undefined => {
	const want = cfb.byName("WordDocument")
		? "doc"
		: cfb.byName("Workbook") || cfb.byName("Book")
			? "xls"
			: cfb.byName("PowerPoint Document")
				? "ppt"
				: null;
	return want ? legacyReaders.find((r) => r.id === want) : undefined;
};

const fromInner = (zip: Zip, ctx: ReadContext): Promise<FileReadResult> => {
	switch (sniffZipKind(zip)) {
		case "docx":
			return docxFromZip(zip, ctx);
		case "xlsx":
			return xlsxFromZip(zip, ctx);
		case "pptx":
			return pptxFromZip(zip, ctx);
		default:
			throw new ZipError("unknown zip kind", "kind");
	}
};

/**
 * The text of the Office documents embedded in an Office file (a workbook behind a chart, a document pasted
 * as an object), one level deep: [name, text] in part order. All of them share one inflate budget with the
 * outer file: what the outer zip has produced plus what each inner zip produces never passes the context's
 * `maxInflatedBytes`. Damaged embedded documents, or ones above their caps, are skipped; the deadline still
 * applies.
 */
export const embeddedTexts = async (zip: Zip, ctx: ReadContext): Promise<[string, string][]> => {
	if (EMBEDDED.has(ctx)) return [];
	const out: [string, string][] = [];
	let count = 0;
	let stored = 0;
	for (const [name, en] of zip.entries) {
		if (!EMBED_NAME.test(name) || en.csize > EMBED_MAX_BYTES) continue;
		if (++count > EMBED_MAX_COUNT || (stored += en.csize) > EMBED_MAX_TOTAL) break;
		checkDeadline(ctx);
		const shared = inflatedFor(ctx);
		const left = shared.max - shared.used;
		if (left <= 1 << 16) break; // the file's inflate budget is spent
		const inner: ReadContext = {
			ext: name.slice(name.lastIndexOf(".") + 1).toLowerCase(),
			deadline: ctx.deadline,
			limits: {
				...ctx.limits,
				maxInputBytes: Math.min(EMBED_MAX_BYTES * 4, ctx.limits.maxInputBytes),
				maxInflatedBytes: Math.min(64 << 20, left),
				maxOutputChars: Math.min(1 << 20, ctx.limits.maxOutputChars),
				maxUnits: 500,
			},
		};
		EMBEDDED.add(inner);
		linkContext(inner, ctx); // everything the inner read inflates, at any depth, comes out of the same counter
		try {
			let bytes = await zip.bytes(en, { maxOut: Math.min(EMBED_MAX_BYTES * 4, left) });
			if (bytes.length > inner.limits.maxInputBytes) continue;
			// the inner caps from what is left now, after the entry itself was inflated
			const now = shared.max - shared.used;
			if (now <= 0) break;
			inner.limits = { ...inner.limits, maxInflatedBytes: Math.min(64 << 20, now) };
			let r: FileReadResult | null = null;
			if (isCfb(bytes)) {
				// an OLE object or a legacy file: a wrapped modern file ("Package"), else a legacy reader when on
				const cfb = openCfb(bytes, EMBED_MAX_BYTES * 4, budgetFor(inner));
				const pkg = cfb.stream(cfb.byName("Package"));
				if (pkg && isZip(pkg)) bytes = pkg;
				else {
					const reader = legacyFor(cfb);
					if (!reader) continue;
					r = await reader.read(bytes, inner);
				}
			}
			if (!r) {
				r = await fromInner(await openZipFor(bytes, inner), inner);
			}
			const text = r.units.map((u) => (u.extra ? u.text + "\n" + u.extra : u.text)).join("\n");
			if (text.trim()) out.push([name.slice(name.lastIndexOf("/") + 1), text]);
		} catch (e) {
			if (e instanceof ReadError && e.code === "timeout") throw e;
			if ((e instanceof ZipError || e instanceof LimitError) && e.code === "time") throw e;
			// a damaged embedded document, or one above its caps: skipped
		}
	}
	return out;
};

const PICTURE_NAME = /^(word|xl|ppt)\/(media|embeddings)\/[^/]+\.(emf|wmf|emz|wmz)$/i;
const PICTURE_MAX_COUNT = 200;

/**
 * The text drawn in the EMF and WMF pictures of an Office file (charts and diagrams pasted as pictures), each
 * distinct line once, under the outer read's inflate budget and deadline. Damaged pictures are skipped.
 */
/** Alt text an app fills in with the picture's own file name ("image2.png"): no word anyone reads on the page. */
export const pictureFileName = (s: string): boolean =>
	/^[^\\/\n]{1,200}\.(?:png|jpe?g|gif|bmp|tiff?|emf|wmf|emz|wmz|svg|heic|webp)$/i.test(s.trim());

export const pictureText = async (zip: Zip, ctx: ReadContext): Promise<string> => {
	const seen = new Set<string>();
	let count = 0;
	const budget = budgetFor(ctx);
	for (const [name, en] of zip.entries) {
		if (!PICTURE_NAME.test(name) || en.csize > EMBED_MAX_BYTES) continue;
		if (++count > PICTURE_MAX_COUNT) break;
		checkDeadline(ctx);
		const shared = inflatedFor(ctx);
		const left = shared.max - shared.used;
		if (left <= 1 << 16) break;
		try {
			const bytes = await zip.bytes(en, { maxOut: Math.min(EMBED_MAX_BYTES * 4, left) });
			// .emz, .wmz: decompressed once, charged to the shared counter; gzip inside gzip is not opened
			let raw = bytes;
			if (isGzip(bytes)) {
				// what is left now, after the entry itself was inflated (never the value read before it)
				const cap = Math.min(64 << 20, shared.max - shared.used);
				if (cap <= 0) break;
				try {
					raw = gunzip(bytes, cap) ?? new Uint8Array(0);
				} finally {
					chargeInflated(shared, raw === bytes ? cap : raw.length); // a picture that hit its cap is charged the cap
				}
				if (isGzip(raw)) continue;
			}
			const t = metafileText(raw, budget);
			for (const line of t.split("\n")) if (line.trim()) seen.add(line);
		} catch (e) {
			if (e instanceof ReadError && e.code === "timeout") throw e;
			if ((e instanceof ZipError || e instanceof LimitError) && e.code === "time") throw e;
			// a damaged picture: skipped
		}
	}
	return [...seen].join("\n");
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
 * Sheet text past this many characters (all sheets so far) never reaches the result: the output cap, plus a
 * character for each unit (a cut drops the newline or space it falls on), plus one block, so the block the cap
 * falls in closes as it would. A reader stops reading sheets at the first row past it.
 */
export const sheetCharsNeeded = (ctx: ReadContext): number =>
	ctx.limits.maxOutputChars + ctx.limits.maxUnits + BLOCK_MAX;

/**
 * Adds a sheet unit as blocks of rows, cut at row boundaries (the newline at the cut is dropped, so joining the
 * blocks with "\n" keeps the words). Label: the sheet name for a one-block sheet, else "name, rows a-b".
 */
export const addSheetBlocks = (sink: UnitSink, u: DocUnit, name: string): boolean => {
	const a = u.anchors;
	const text = u.text;
	// the plain values of the cells before `to` not taken yet (blocks come in order), searched with them
	let pi = 0;
	const plainIn = (to: number): string | undefined => {
		const p = u.plain;
		if (!p) return undefined;
		const out: string[] = [];
		while (pi < p.size && p.cellAt(pi) < to) out.push(p.text(pi++));
		return out.length ? out.join(" ") : undefined;
	};
	if (!a || a.off.length === 0 || text.length <= BLOCK_MAX) return addSliced(sink, name, text, plainIn(Infinity));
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
	if (blocks.length === 1) return addSliced(sink, name, text, plainIn(Infinity));
	if (blocks[0]!.from > 0) blocks[0]!.from = 0;
	for (const b of blocks)
		if (!addSliced(sink, `${name}, rows ${b.r0}-${b.r1}`, text.slice(b.from, b.to), plainIn(b.to + 1)))
			return false;
	return true;
};

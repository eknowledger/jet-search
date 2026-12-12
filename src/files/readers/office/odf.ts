/**
 * OpenDocument text, spreadsheet and presentation (.odt, .ods, .odp, .odg and templates; flat .fodt, .fods,
 * .fodp). Text documents give one "document" unit cut into slices; spreadsheets give one unit per sheet, in
 * blocks of rows, the sheet names in unit 0; presentations one unit per slide. Tracked changes, styles,
 * scripts, images and note citations are skipped.
 */

import { CapError, guard, isCap, newDoc, type Doc, type DocUnit } from "../common/doc";
import { FlatText } from "../common/flat";
import { scanEntry } from "../common/parts";
import { SheetText } from "../common/sheet";
import { attr, XmlScanner, type XmlHandlers } from "../common/xml";
import type { Zip } from "../common/zip";
import { decodeFile } from "../enc/encoding";
import type { FileReader, FileReadResult, ReadContext } from "../types";
import {
	addSheetBlocks,
	addSliced,
	checkDeadline,
	finish,
	readOfficeSource,
	readOfficeZip,
	sheetCharsNeeded,
	startSink,
} from "./zipkind";

type OdfKind = "odt" | "ods" | "odp" | "odg";

const SKIP_ELEMENTS = new Set([
	"text:tracked-changes",
	"office:automatic-styles",
	"office:font-face-decls",
	"office:scripts",
	"text:sequence-decls",
	"text:table-of-content-source",
	"draw:image",
	"office:forms",
	"dc:creator",
	"dc:date",
	"meta:date-string",
	"meta:creator-initials",
	"text:note-citation",
]);

/**
 * The content's handlers, and the units once it is read. Text gathers in flat pieces (a long document is
 * hundreds of thousands of runs), a sheet's cells with their positions. Sheet text past `needed` characters
 * (all sheets so far) never reaches the result: from the first row past it no text is kept, but the rest is
 * still read for the sheet names (unit 0) and counted against the cell cap, as before.
 */
const handlers = (
	kind: OdfKind,
	needed = Infinity,
): { h: XmlHandlers; finish: () => DocUnit[]; sheets: () => number } => {
	const units: DocUnit[] = [];
	const tableNames: string[] = [];
	let cur: { ref: string; label?: string } = {
		ref: kind === "ods" ? "sheet" : kind === "odp" ? "slide" : "document",
	};
	/** The current unit's text (text, slides, drawings), and a sheet's cells. */
	const body = new FlatText();
	const cells = new SheetText();
	let para = "";
	let skip = 0;
	// spreadsheet state
	let row = 0;
	let col = 0;
	let cellVal = "";
	let cellAttr = "";
	let inCell = false;
	let cellType = "";
	let cellRep = 1;
	let rowRep = 1;
	const maxCells = 5e6;
	let total = 0;
	let sheetName: string | undefined;
	let slideN = 0;
	/** Sheet text so far, of the sheets already ended; and whether the sheets are past what the result holds. */
	let before = 0;
	let full = false;
	/** The sheet has text (kept or not), and the sheets ended with text: the count when sheets have no names. */
	let filled = false;
	let filledSheets = 0;
	const add = (s: string): void => {
		if (kind !== "ods") body.push(s);
		else {
			filled = true;
			if (!full) cells.text(s);
		}
	};
	const flushPara = (): void => {
		if (inCell) cellVal += (cellVal && para ? "\n" : "") + para;
		else {
			add(para);
			add("\n");
		}
		para = "";
	};
	const endSheet = (): void => {
		if (filled) filledSheets++;
		filled = false;
		if (cells.length) {
			before += cells.length;
			units.push({ ref: sheetName ?? "", ...cells.take() });
		}
		cur = { ref: "" };
	};
	const closeCell = (): void => {
		if (kind === "ods" && inCell) {
			inCell = false;
			if (!cellVal) cellVal = cellAttr; // the displayed text wins; the stored value is the fallback
			if (cellVal && cellType !== "void") {
				if (total++ > maxCells) throw new CapError("cells");
				filled = true;
				if (!full) {
					const startsRow = cells.startsRow(row);
					const at = cells.add(row, col, cellVal);
					// The first cell of a row past what the result can hold: the block before it closes.
					if (startsRow && before + at > needed) full = true;
				}
			}
			col += cellRep - 1;
		} else if (kind !== "ods") add("\t");
	};
	const h: XmlHandlers = {
		open(n, a, sc) {
			if (skip) {
				skip++;
				return;
			}
			if (SKIP_ELEMENTS.has(n)) {
				skip = 1;
				return;
			}
			switch (n) {
				case "text:s":
					para += " ".repeat(Math.min(+(attr(a, "text:c") || 1), 1000));
					break;
				case "text:tab":
					para += "\t";
					break;
				case "text:line-break":
					para += "\n";
					break;
				case "table:table":
					if (kind === "ods") {
						sheetName = attr(a, "table:name");
						if (sheetName && !tableNames.includes(sheetName) && tableNames.length < 10000)
							tableNames.push(sheetName);
						row = 0;
					}
					break;
				case "table:table-row":
					if (kind === "ods") {
						rowRep = +(attr(a, "table:number-rows-repeated") || 1);
						col = 0;
						row++;
					}
					break;
				case "table:table-cell": {
					if (kind !== "ods") break;
					cellRep = +(attr(a, "table:number-columns-repeated") || 1);
					cellType = attr(a, "office:value-type") || "";
					cellVal = "";
					cellAttr = "";
					const sv = attr(a, "office:string-value");
					const v = attr(a, "office:value");
					const dv = attr(a, "office:date-value");
					if (sv != null) cellAttr = sv;
					else if (dv != null) cellAttr = dv.replace("T", " ");
					else if (v != null) cellAttr = v;
					inCell = true;
					col++;
					if (sc) closeCell(); // the scanner's close of a self-closing cell then finds no open cell
					break;
				}
				case "table:covered-table-cell":
					if (kind === "ods") col += +(attr(a, "table:number-columns-repeated") || 1);
					break;
				case "draw:page":
					if (kind === "odp") {
						slideN++;
						// what came before the slide is not its text
						body.take();
						cur = { ref: "slide " + String(slideN) };
						const nm = attr(a, "draw:name");
						if (nm !== undefined) cur.label = nm;
					}
					break;
				case "text:note-body":
					para += " ";
					break;
			}
		},
		close(n) {
			if (skip) {
				skip--;
				return;
			}
			switch (n) {
				case "text:p":
				case "text:h":
					flushPara();
					break;
				case "table:table-cell":
					if (kind === "ods" && !inCell) break;
					closeCell();
					break;
				case "table:table-row":
					if (kind === "ods") row += (rowRep || 1) - 1;
					else add("\n");
					break;
				case "table:table":
					if (kind === "ods") endSheet();
					break;
				case "draw:page":
					if (kind === "odp") {
						units.push({ ...cur, text: body.take() });
						cur = { ref: "" };
					}
					break;
			}
		},
		text(t) {
			if (!skip) para += t;
		},
	};
	return {
		h,
		finish: () => {
			if (kind === "odt" || kind === "odg") {
				const text = body.take();
				if (text.trim()) units.push({ ...cur, text });
			}
			if (kind === "ods" && tableNames.length) units.unshift({ ref: "sheet names", text: tableNames.join("\n") });
			return units;
		},
		sheets: () => filledSheets,
	};
};

/** `sheets`: the spreadsheet's sheets with text, counted when they have no names. */
const toOdfResult = (doc: Doc, kind: OdfKind, ctx: ReadContext, sheets = 0): FileReadResult => {
	const names = kind === "ods" ? doc.units.filter((u) => u.ref === "sheet names" && !u.anchors) : [];
	const body = doc.units.filter((u) => !names.includes(u));
	const sink = startSink(
		doc,
		ctx,
		names.map((u) => u.text),
	);
	let count: number | undefined;
	if (kind === "ods") count = names[0] ? names[0].text.split("\n").length : sheets;
	if (kind === "odp") count = body.length;
	let n = 0;
	for (const u of body) {
		n++;
		let ok = true;
		if (kind === "ods") ok = addSheetBlocks(sink, u, u.ref);
		else if (kind === "odp") {
			if (u.text.trim()) ok = sink.add(u.ref, u.text, undefined, n);
		} else ok = addSliced(sink, u.ref, u.text);
		if (!ok) break;
	}
	return finish(doc, sink, "odf", count);
};

/** A flat (single XML file) OpenDocument file. */
export const extractFlatOdf = (
	xml: string,
	deadline?: number,
	needed?: number,
): { doc: Doc; kind: OdfKind; sheets: number } => {
	const mt = /office:mimetype="([^"]+)"/.exec(xml.slice(0, 4000));
	const m = mt ? mt[1]! : "";
	const kind: OdfKind = /spreadsheet/.test(m) ? "ods" : /presentation/.test(m) ? "odp" : "odt";
	const doc = newDoc(kind);
	const { h, finish: done, sheets } = handlers(kind, needed);
	const sc = new XmlScanner(h, { deadline });
	try {
		for (let i = 0; i < xml.length; i += 1 << 20) sc.write(xml.slice(i, i + (1 << 20)));
	} catch (e) {
		if (!isCap(e)) throw e;
		doc.truncated = true;
	}
	sc.end();
	doc.units = done();
	return { doc, kind, sheets: sheets() };
};

export const odfFromZip = async (zip: Zip, ctx: ReadContext): Promise<FileReadResult> => {
	const mtEntry = zip.get("mimetype");
	const mt = mtEntry ? new TextDecoder().decode(await zip.bytes(mtEntry)).trim() : "";
	const kind: OdfKind = /spreadsheet/.test(mt)
		? "ods"
		: /presentation/.test(mt)
			? "odp"
			: /graphics/.test(mt)
				? "odg"
				: "odt";
	const doc = newDoc(kind);
	const me = zip.get("meta.xml");
	if (me) {
		let cur: string | null = null;
		const meta = doc.meta;
		await scanEntry(zip, me, {
			open(n) {
				cur = n;
			},
			close() {
				cur = null;
			},
			text(t) {
				if (cur === "dc:title") meta.title = String(meta.title ?? "") + t;
				else if (cur === "dc:creator") meta.creator = String(meta.creator ?? "") + t;
				else if (cur === "meta:keyword")
					meta.keywords = (meta.keywords ? String(meta.keywords) + ", " : "") + t;
				else if (cur === "dc:subject") meta.subject = t;
			},
		});
	}
	const content = zip.get("content.xml");
	if (!content) throw new Error("no content part");
	const { h, finish: done, sheets } = handlers(kind, sheetCharsNeeded(ctx));
	try {
		await scanEntry(zip, content, h);
	} catch (e) {
		if (isCap(e)) doc.truncated = true;
		else throw e;
	}
	doc.units = done();
	return toOdfResult(doc, kind, ctx, sheets());
};

/** Flat OpenDocument files: one XML file, no zip. */
export const flatOdfReader: FileReader = {
	id: "odf",
	version: 1,
	exts: ["fodt", "fods", "fodp"],
	read: (bytes, ctx) =>
		guard(bytes, ctx, () => {
			checkDeadline(ctx);
			const d = decodeFile(bytes);
			if (!d) throw new Error("binary");
			const { doc, kind, sheets } = extractFlatOdf(d.text, ctx.deadline, sheetCharsNeeded(ctx));
			return toOdfResult(doc, kind, ctx, sheets);
		}),
};

const FLAT = new Set(flatOdfReader.exts);

/** OpenDocument text, sheets, slides and drawings: zipped, or flat (by the extension). */
export const odfReader: FileReader = {
	id: "odf",
	version: 1,
	exts: ["odt", "ods", "odp", "odg", "ott", "ots", "otp", ...flatOdfReader.exts],
	read: (bytes, ctx) =>
		FLAT.has(ctx.ext.toLowerCase())
			? flatOdfReader.read(bytes, ctx)
			: guard(bytes, ctx, () => readOfficeZip(bytes, ctx)),
	// A flat file is one XML text: read whole from its source.
	readSource: (src, ctx) =>
		FLAT.has(ctx.ext.toLowerCase()) ? flatOdfReader.read(src.read(0, src.size), ctx) : readOfficeSource(src, ctx),
};

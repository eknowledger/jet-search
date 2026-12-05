/**
 * Excel (.xlsx, .xlsm, .xltx, .xltm). Every sheet, hidden ones too, as blocks of rows: cell values with a tab
 * between cells and a newline per row, numbers and dates as the cell shows them. The sheet names (also of
 * empty, hidden and chart sheets) go to unit 0; then comments and threaded comments, drawing text boxes, chart
 * text and the defined names.
 */

import { CapError, guard, isCap, newDoc, type DocUnit } from "../common/doc";
import { coreProps, extraProps, officeDocument, readRels, scanEntry } from "../common/parts";
import { PlainValues, SheetText, StringTable } from "../common/sheet";
import { attr } from "../common/xml";
import type { Zip } from "../common/zip";
import type { FileReader, FileReadResult, ReadContext } from "../types";
import { BUILTIN_DATE, builtinFormat, formatCell, isDateFmt, serialToIso } from "./numfmt";
import {
	addSheetBlocks,
	addSliced,
	embeddedTexts,
	finish,
	pictureText,
	readOfficeSource,
	readOfficeZip,
	sheetCharsNeeded,
	startSink,
} from "./zipkind";

const colNum = (s: string): number => {
	let n = 0;
	for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
	return n;
};

const EXTRA_PARTS: [RegExp, string][] = [
	[/^xl\/(comments\d*|threadedComments\/[^/]+)\.xml$/, "comments"],
	[/^xl\/drawings\/drawing\d*\.xml$/, "drawings"],
	[/^xl\/charts\/chart\d*\.xml$/, "charts"],
];

type Sheet = { name: string | undefined; state: string; rid: string | undefined };

export const xlsxFromZip = async (zip: Zip, ctx: ReadContext): Promise<FileReadResult> => {
	const doc = newDoc("xlsx");
	const maxCells = 5e6;
	doc.meta = await coreProps(zip);
	const wbPath = await officeDocument(zip, "xl/workbook.xml");
	const rels = await readRels(zip, wbPath);
	const wbEntry = zip.get(wbPath);
	if (!wbEntry) throw new Error("no workbook part");
	const sheets: Sheet[] = [];
	let d1904 = false;
	await scanEntry(zip, wbEntry, {
		open(n, a) {
			if (n === "sheet")
				sheets.push({ name: attr(a, "name"), state: attr(a, "state") || "visible", rid: attr(a, "r:id") });
			else if (n === "workbookPr") d1904 = attr(a, "date1904") === "1" || attr(a, "date1904") === "true";
		},
	});
	// shared strings (phonetic runs left out)
	const sst = new StringTable();
	const ssEntry = [...rels.values()].find((r) => r.type.endsWith("/sharedStrings"));
	const ssPart = ssEntry ? zip.get(ssEntry.target) : undefined;
	if (ssPart) {
		let inT = false;
		let cur = "";
		let phon = 0;
		await scanEntry(zip, ssPart, {
			open(n, _a, sc) {
				if (n === "si") cur = "";
				else if (n === "rPh") phon = sc ? 0 : 1;
				else if (n === "t") inT = !sc;
			},
			close(n) {
				if (n === "si") sst.add(cur);
				else if (n === "rPh") phon = 0;
				else if (n === "t") inT = false;
			},
			text(t) {
				if (inT && !phon) cur += t;
			},
		});
	}
	sst.seal();
	// styles: the format of every cell style, and which ones are dates
	let dateXf: Set<number> | null = null;
	const xfCode: (string | undefined)[] = [];
	const st = [...rels.values()].find((r) => r.type.endsWith("/styles"));
	const stPart = st ? zip.get(st.target) : undefined;
	if (stPart) {
		const custom = new Map<number, string>();
		const dates = new Set<number>();
		dateXf = dates;
		let inXfs = false;
		let idx = 0;
		await scanEntry(zip, stPart, {
			open(n, a) {
				if (n === "numFmt") custom.set(+(attr(a, "numFmtId") ?? NaN), attr(a, "formatCode") || "");
				else if (n === "cellXfs") {
					inXfs = true;
					idx = 0;
				} else if (n === "xf" && inXfs) {
					const id = +(attr(a, "numFmtId") ?? NaN);
					const code = custom.get(id);
					if (BUILTIN_DATE.has(id) || (code !== undefined && isDateFmt(code))) dates.add(idx);
					xfCode[idx] = code !== undefined ? code : builtinFormat(id);
					idx++;
				}
			},
			close(n) {
				if (n === "cellXfs") inXfs = false;
			},
		});
	}
	let totalCells = 0;
	// Sheet text past `needed` (all sheets so far) never reaches the result: reading stops there.
	const needed = sheetCharsNeeded(ctx);
	let before = 0;
	let full = false;
	for (const sh of sheets) {
		if (full) break;
		const rel = sh.rid === undefined ? undefined : rels.get(sh.rid);
		const part = rel ? zip.get(rel.target) : undefined;
		if (!part) continue;
		const cells = new SheetText();
		let r = 0;
		let c = 0;
		let t = "";
		let s = -1;
		let inV = false;
		let inIs = false;
		let inT = false;
		let v = "";
		let isT = "";
		let trunc = false;
		const plain = new PlainValues();
		/** Adds a cell with text; its offset, or -1 for an empty one. */
		const emit = (val: string): number => {
			if (!val) return -1;
			if (totalCells++ > maxCells) {
				trunc = true;
				throw new CapError("cells");
			}
			const startsRow = cells.startsRow(r);
			const at = cells.add(r, c, val);
			// The first cell of a row past what the result can hold: the block before it closes, nothing after counts.
			if (startsRow && before + at > needed) {
				full = true;
				throw new CapError("output");
			}
			return at;
		};
		try {
			await scanEntry(zip, part, {
				open(n, a, sc) {
					switch (n) {
						case "c": {
							const ref = attr(a, "r");
							t = attr(a, "t") || "n";
							s = +(attr(a, "s") || -1);
							v = "";
							isT = "";
							if (ref) {
								let k = 0;
								while (k < ref.length && ref.charCodeAt(k) > 64) k++;
								c = colNum(ref.slice(0, k));
								r = +ref.slice(k);
							} else c++;
							break;
						}
						case "row": {
							const rr = attr(a, "r");
							if (rr) r = +rr;
							else r++;
							c = 0;
							break;
						}
						case "v":
							inV = !sc;
							break;
						case "is":
							inIs = !sc;
							break;
						case "t":
							inT = !sc && inIs;
							break;
					}
				},
				close(n) {
					switch (n) {
						case "v":
							inV = false;
							break;
						case "t":
							inT = false;
							break;
						case "is":
							inIs = false;
							break;
						case "c": {
							let val = "";
							let alt = "";
							if (t === "s") val = sst.get(+v);
							else if (t === "inlineStr") val = isT;
							else if (t === "str") val = v;
							else if (t === "n") {
								val = v.length > 15 ? String(+Number(v).toPrecision(15)) : v;
								const code = s >= 0 ? xfCode[s] : undefined;
								if (code) {
									const f = formatCell(code, parseFloat(v), d1904);
									if (f != null) {
										// the cell as it shows; the plain number or ISO date is searched, not shown twice
										const iso = dateXf?.has(s) ? serialToIso(parseFloat(v), d1904) : null;
										alt = iso || val;
										val = f.trim() || alt;
										if (val === alt) alt = "";
									} else if (dateXf?.has(s)) {
										const iso = serialToIso(parseFloat(v), d1904);
										if (iso) val = iso;
									}
								}
							}
							const at = emit(val);
							if (alt && at >= 0) {
								plain.add(at, alt);
							}
							break;
						}
					}
				},
				text(x) {
					if (inV) v += x;
					else if (inT) isT += x;
				},
			});
		} catch (e) {
			if (!isCap(e)) throw e;
			doc.truncated = true;
		}
		if (cells.length) {
			before += cells.length;
			const u: DocUnit = {
				ref: sh.name ?? "",
				hidden: sh.state !== "visible",
				...cells.take(),
				truncated: trunc,
			};
			if (plain.size) {
				plain.seal();
				u.plain = plain;
			}
			doc.units.push(u);
		}
		if (trunc) doc.truncated = true;
	}
	// notes, threaded comments, drawing text boxes, chart text
	for (const [re, label] of EXTRA_PARTS) {
		let o = "";
		let t = false;
		let strc = 0;
		let inV = false;
		for (const k of zip.entries.keys()) {
			if (!re.test(k)) continue;
			try {
				await scanEntry(zip, zip.get(k)!, {
					open(n, _a, sc) {
						if (n === "t" || n === "a:t" || n === "text") t = !sc;
						else if (n === "c:strCache") strc++;
						else if (n === "c:v") inV = !sc;
					},
					close(n) {
						if (n === "t" || n === "a:t" || n === "text") {
							t = false;
							o += n === "text" || n === "a:t" ? "\n" : "";
						} else if (n === "c:strCache") strc--;
						else if (n === "c:v") {
							inV = false;
							o += "\n";
						}
					},
					text(x) {
						if (t || (inV && strc > 0)) o += x;
					},
				});
			} catch {
				doc.warnings.push("skipped damaged part " + k);
			}
		}
		if (o.trim()) doc.units.push({ ref: label, text: o });
	}
	// every sheet name, also of empty, hidden and chart sheets
	const names = sheets.map((x) => x.name).filter((x): x is string => !!x);
	// defined names (the ones Excel makes for itself start with "_")
	let defined = "";
	try {
		await scanEntry(zip, wbEntry, {
			open(n, a) {
				const name = n === "definedName" ? attr(a, "name") : undefined;
				if (n === "definedName" && !(name || "_").startsWith("_")) defined += String(name) + "\n";
			},
		});
	} catch (e) {
		if (!isCap(e)) throw e;
		doc.truncated = true;
	}
	for (const [name, text] of await embeddedTexts(zip, ctx)) doc.units.push({ ref: "embedded " + name, text });
	const pictures = await pictureText(zip, ctx);
	if (pictures) doc.units.push({ ref: "text in pictures", text: pictures });
	// sheet names and defined names are short and name the workbook's parts: unit 0, never cut off by the output cap
	const sink = startSink(
		doc,
		ctx,
		[names.join("\n"), defined, ...(await extraProps(zip))].filter((x) => x),
	);
	for (const u of doc.units) {
		const ok = u.anchors ? addSheetBlocks(sink, u, u.ref) : addSliced(sink, u.ref, u.text);
		if (!ok) break;
	}
	return finish(doc, sink, "xlsx", sheets.length);
};

export const xlsxReader: FileReader = {
	id: "xlsx",
	version: 3,
	exts: ["xlsx", "xlsm", "xltx", "xltm"],
	read: (bytes, ctx) => guard(bytes, ctx, () => readOfficeZip(bytes, ctx)),
	readSource: (src, ctx) => readOfficeSource(src, ctx),
};

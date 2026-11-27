/**
 * Legacy Excel (.xls, BIFF5 and BIFF8).
 * Cells: LABELSST (the shared string table, glued over CONTINUE records), LABEL, RSTRING, NUMBER, RK, MULRK,
 * FORMULA (with its STRING result), BOOLERR. Numbers read as the cell shows them (number formats from XF,
 * FORMAT and the built-ins; dates as text); 8-bit strings in the workbook code page (CODEPAGE record).
 * Also: every sheet name (hidden and chart sheets too), defined names, the text of comments and text boxes (TXO).
 * Bounded: the deadline, the cell count, the output characters, a record walk that stays inside the stream.
 */

import { budgetFor, LimitError, makeBudget, type Budget } from "../../common/budget";
import { isCfb, openCfb } from "../../common/cfb";
import { guardSync, newDoc, toResult, type Doc, type DocUnit } from "../../common/doc";
import { cpToLabel } from "../../enc/encoding";
import type { FileReader } from "../../types";
import { BUILTIN_DATE, builtinFormat, formatCell, isDateFmt, serialToIso } from "../numfmt";

const u16 = (b: Uint8Array, o: number): number => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number): number =>
	((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0;
const f64 = (b: Uint8Array, o: number): number => new DataView(b.buffer, b.byteOffset + o, 8).getFloat64(0, true);

const rk = (v: number): number => {
	let x: number;
	if (v & 2) x = v >> 2;
	else {
		const b = new DataView(new ArrayBuffer(8));
		b.setUint32(4, v & 0xfffffffc, true);
		x = b.getFloat64(0, true);
	}
	return v & 1 ? x / 100 : x;
};
const num = (x: number): string => (Number.isInteger(x) ? String(x) : String(+x.toPrecision(15)));
const d16 = new TextDecoder("utf-16le");
const ERR: Record<number, string> = {
	0: "#NULL!",
	7: "#DIV/0!",
	15: "#VALUE!",
	23: "#REF!",
	29: "#NAME?",
	36: "#NUM!",
	42: "#N/A",
};

type Sheet = {
	off: number;
	hidden: boolean;
	type: number;
	name: string;
	text?: string;
	offs?: number[];
	rows?: number[];
	cols?: number[];
	boxes?: string[];
};

/** Thrown inside the cell walk when the output cap is reached: the workbook read so far is kept. */
class OutputFull extends Error {}

export type XlsOptions = { budget?: Budget; maxChars?: number; maxCells?: number };

export const extractXls = (u8: Uint8Array, opt: XlsOptions = {}): Doc => {
	const budget = opt.budget ?? makeBudget();
	const CAP = opt.maxChars ?? budget.L.textBytes;
	let outChars = 0;
	let cells = 0;
	const maxCells = opt.maxCells ?? 20e6;
	const cfb = openCfb(u8, undefined, budget);
	const doc = newDoc("xls");
	const ent = cfb.byName("Workbook") ?? cfb.byName("Book");
	if (!ent) throw new Error("no Workbook stream");
	const wb = cfb.stream(ent)!;
	if (wb.length < 8 || u16(wb, 0) !== 0x0809) throw new Error("not a BIFF workbook");
	const biff = u16(wb, 4) >= 0x0600 ? 8 : 5;
	let cpLabel = "windows-1252";
	let d1904 = false;
	const dec8 = (): TextDecoder => {
		try {
			return new TextDecoder(cpLabel);
		} catch {
			return new TextDecoder("windows-1252");
		}
	};
	let d8 = dec8();
	const sheets: Sheet[] = [];
	const sst: string[] = [];
	const fmtCodes = new Map<number, string>();
	const xfFmt: number[] = [];
	const names: string[] = [];
	/** A BIFF record header; CONTINUE records are glued only where a caller asks for it. */
	const rec = (p: number): { id: number; len: number; off: number } => ({
		id: u16(wb, p),
		len: u16(wb, p + 2),
		off: p + 4,
	});
	/** XLUnicodeString: the character count (1 or 2 bytes), flags, the characters. */
	const readXlStr = (d: Uint8Array, start: number, cchBytes: number): [string, number] => {
		let p = start;
		const cch = cchBytes === 1 ? (d[p] ?? 0) : u16(d, p);
		p += cchBytes;
		const fl = d[p++] ?? 0;
		if (fl & 1) {
			const end = p + cch * 2;
			return [d16.decode(d.subarray(p, Math.min(end, d.length))), end];
		}
		const end = p + cch;
		return [d8.decode(d.subarray(p, Math.min(end, d.length))), end];
	};
	const readSst = (chunks: Uint8Array[]): void => {
		let ci = 0;
		let pos = 8;
		let cur = chunks[0]!;
		const total = u32(chunks[0]!, 4);
		const need = (): void => {
			while (pos >= cur.length && ci + 1 < chunks.length) {
				ci++;
				cur = chunks[ci]!;
				pos = 0;
			}
		};
		for (let k = 0; k < total && k < 5e6; k++) {
			budget.tick();
			need();
			if (pos >= cur.length) break;
			need();
			const cch = u16(cur, pos);
			pos += 2;
			need();
			const fl = cur[pos++] ?? 0;
			let runs = 0;
			let ext = 0;
			if (fl & 8) {
				need();
				runs = u16(cur, pos);
				pos += 2;
			}
			if (fl & 4) {
				need();
				ext = u32(cur, pos);
				pos += 4;
			}
			let s = "";
			let left = cch;
			let hi = fl & 1;
			while (left > 0) {
				if (pos >= cur.length) {
					ci++;
					if (ci >= chunks.length) break;
					cur = chunks[ci]!;
					pos = 0;
					hi = (cur[pos++] ?? 0) & 1;
				}
				const avail = Math.min(left, hi ? (cur.length - pos) >> 1 : cur.length - pos);
				if (avail <= 0) {
					if (pos >= cur.length) continue;
					break;
				}
				s += hi ? d16.decode(cur.subarray(pos, pos + avail * 2)) : d8.decode(cur.subarray(pos, pos + avail));
				pos += hi ? avail * 2 : avail;
				left -= avail;
			}
			let skip = runs * 4 + ext;
			while (skip > 0) {
				if (pos >= cur.length) {
					ci++;
					if (ci >= chunks.length) break;
					cur = chunks[ci]!;
					pos = 0;
				}
				const t = Math.min(skip, cur.length - pos);
				pos += t;
				skip -= t;
			}
			budget.charge(s.length);
			sst.push(s);
		}
	};
	// ---- globals ----
	let p = 0;
	let sstChunks: Uint8Array[] = [];
	let inSst = false;
	let bofSeen = 0;
	while (p + 4 <= wb.length) {
		const r = rec(p);
		const d = wb.subarray(r.off, r.off + r.len);
		p = r.off + r.len;
		budget.tick();
		if (inSst && r.id !== 0x003c) {
			readSst(sstChunks);
			inSst = false;
		}
		if (r.id === 0x0809) {
			if (++bofSeen > 1) break;
		} else if (r.id === 0x0042) {
			// BIFF8 compressed strings are always Latin-1 (cp1252); only BIFF5 strings use the workbook code page
			const cp = u16(d, 0);
			const l = biff === 5 && cp !== 1200 && cp !== 1201 ? cpToLabel(cp) : null;
			if (l) {
				cpLabel = l;
				d8 = dec8();
			}
		} else if (r.id === 0x0022) d1904 = u16(d, 0) === 1;
		else if (r.id === 0x0085) {
			const off = u32(d, 0);
			const state = d[4] ?? 0;
			const type = d[5] ?? 0;
			const name = biff === 8 ? readXlStr(d, 6, 1)[0] : d8.decode(d.subarray(7, 7 + (d[6] ?? 0)));
			sheets.push({ off, hidden: (state & 3) !== 0, type, name });
			if (sheets.length > budget.L.maxEntries) throw new LimitError("entries", "too many sheets");
		} else if (r.id === 0x00fc) {
			sstChunks = [d];
			inSst = true;
		} else if (r.id === 0x003c && inSst) sstChunks.push(d);
		else if (r.id === 0x041e) {
			const id = u16(d, 0);
			const code = biff === 8 ? readXlStr(d, 2, 2)[0] : d8.decode(d.subarray(3, 3 + (d[2] ?? 0)));
			fmtCodes.set(id, code);
		} else if (r.id === 0x00e0) xfFmt.push(u16(d, 2));
		else if (r.id === 0x0018 && biff === 8 && d.length >= 14) {
			// NAME: built-in names (print area, filter...) have the flag 0x20
			const fl = u16(d, 0);
			const cch = d[3] ?? 0;
			if (!(fl & 0x20) && cch) {
				const hi = (d[14] ?? 0) & 1;
				const s = hi ? d16.decode(d.subarray(15, 15 + cch * 2)) : d8.decode(d.subarray(15, 15 + cch));
				if (s && !s.startsWith("_")) names.push(s);
			}
		} else if (r.id === 0x000a) break;
	}
	if (inSst) readSst(sstChunks);
	const code = (ixfe: number): string | null => {
		const id = xfFmt[ixfe];
		if (id == null) return null;
		return fmtCodes.has(id) ? fmtCodes.get(id)! : (builtinFormat(id) ?? null);
	};
	const isDate = (ixfe: number): boolean => {
		const id = xfFmt[ixfe];
		return (
			id != null &&
			((BUILTIN_DATE.has(id) && !fmtCodes.has(id)) || (fmtCodes.has(id) && isDateFmt(fmtCodes.get(id)!)))
		);
	};
	const shown = (ixfe: number, v: number): string => {
		const c = code(ixfe);
		const raw = num(v);
		if (!c || /^general$/i.test(c)) return raw;
		let f: string | null = null;
		try {
			f = formatCell(c, v, d1904);
		} catch {
			// an odd format code: the raw number
		}
		if (f != null) {
			const iso = isDate(ixfe) ? serialToIso(v, d1904) : null;
			const alt = iso ?? raw;
			return f === alt ? f : f + " " + alt;
		}
		if (isDate(ixfe)) {
			const iso = serialToIso(v, d1904);
			if (iso) return iso;
		}
		return raw;
	};
	// ---- worksheets ----
	const seenOff = new Set<number>();
	try {
		for (const sh of sheets) {
			if (seenOff.has(sh.off) || sh.off >= wb.length) continue;
			seenOff.add(sh.off);
			const isSheet = sh.type === 0 || sh.type === 2; // a worksheet, or a chart sheet (text boxes only)
			if (!isSheet) continue;
			let text = "";
			let last = -1;
			const off: number[] = [];
			const rows: number[] = [];
			const cols: number[] = [];
			let pending: [number, number] | null = null;
			let depth = 0;
			let txoLeft = 0;
			let txoBuf = "";
			const boxes: string[] = [];
			sh.text = text;
			sh.offs = off;
			sh.rows = rows;
			sh.cols = cols;
			sh.boxes = boxes;
			const emit = (r: number, c: number, v: string | undefined): void => {
				if (v === "" || v == null) return;
				if (++cells > maxCells) throw new LimitError("entries", "too many cells");
				outChars += v.length + 1;
				if (outChars > CAP) throw new OutputFull("output budget exceeded");
				if (last === r) text += "\t";
				else {
					if (last >= 0) text += "\n";
					last = r;
				}
				off.push(text.length);
				rows.push(r + 1);
				cols.push(c + 1);
				text += v;
				sh.text = text;
			};
			let q = sh.off;
			while (q + 4 <= wb.length) {
				const r = rec(q);
				const d = wb.subarray(r.off, Math.min(wb.length, r.off + r.len));
				q = r.off + r.len;
				budget.tick();
				switch (r.id) {
					case 0x0809:
						depth++;
						break;
					case 0x00fd:
						emit(u16(d, 0), u16(d, 2), sst[u32(d, 6)]);
						break;
					case 0x0203:
						emit(u16(d, 0), u16(d, 2), shown(u16(d, 4), f64(d, 6)));
						break;
					case 0x027e:
						emit(u16(d, 0), u16(d, 2), shown(u16(d, 4), rk(u32(d, 6))));
						break;
					case 0x00bd: {
						const row = u16(d, 0);
						const c0 = u16(d, 2);
						const c1 = u16(d, d.length - 2);
						for (let c = c0, o = 4; c <= c1 && o + 6 <= d.length - 2; c++, o += 6)
							emit(row, c, shown(u16(d, o), rk(u32(d, o + 2))));
						break;
					}
					case 0x0204: {
						const row = u16(d, 0);
						const col = u16(d, 2);
						const s = biff === 8 ? readXlStr(d, 6, 2)[0] : d8.decode(d.subarray(8, 8 + u16(d, 6)));
						emit(row, col, s);
						break;
					}
					case 0x00d6:
						emit(u16(d, 0), u16(d, 2), readXlStr(d, 6, 2)[0]);
						break;
					case 0x0205:
						if (d[7] === 0) emit(u16(d, 0), u16(d, 2), d[6] ? "TRUE" : "FALSE");
						else emit(u16(d, 0), u16(d, 2), ERR[d[6] ?? -1] ?? "");
						break;
					case 0x0006:
						if (d[12] === 0xff && d[13] === 0xff) {
							if (d[6] === 0) pending = [u16(d, 0), u16(d, 2)];
							else if (d[6] === 1) emit(u16(d, 0), u16(d, 2), d[8] ? "TRUE" : "FALSE");
						} else emit(u16(d, 0), u16(d, 2), shown(u16(d, 4), f64(d, 6)));
						break;
					case 0x0207:
						if (pending) {
							emit(pending[0], pending[1], readXlStr(d, 0, 2)[0]);
							pending = null;
						}
						break;
					case 0x01b6: // TXO: the text of a comment or a text box follows in CONTINUE records
						txoLeft = d.length >= 12 ? u16(d, 10) : 0;
						txoBuf = "";
						break;
					case 0x003c:
						if (txoLeft > 0 && d.length > 1) {
							const hi = (d[0] ?? 0) & 1;
							const n = Math.min(txoLeft, hi ? (d.length - 1) >> 1 : d.length - 1);
							txoBuf += hi ? d16.decode(d.subarray(1, 1 + n * 2)) : d8.decode(d.subarray(1, 1 + n));
							txoLeft -= n;
							if (txoLeft <= 0 && txoBuf.trim()) boxes.push(txoBuf);
						}
						break;
				}
				if (r.id === 0x000a) {
					depth--;
					if (depth <= 0) break;
				}
			}
		}
	} catch (e) {
		if (!(e instanceof OutputFull)) throw e;
		doc.truncated = true;
	}
	// ---- units ----
	doc.units.push({
		ref: "sheet names",
		text: sheets
			.map((s) => s.name)
			.filter(Boolean)
			.join("\n"),
	});
	for (const sh of sheets) {
		if (!sh.text && !sh.boxes?.length) continue;
		doc.units.push({
			ref: sh.name,
			label: sh.name,
			hidden: sh.hidden,
			text: sh.text ?? "",
			anchors: {
				off: Uint32Array.from(sh.offs ?? []),
				row: Uint32Array.from(sh.rows ?? []),
				col: Uint16Array.from(sh.cols ?? []),
			},
		});
		if (sh.boxes?.length)
			doc.units.push({
				ref: "comments and text boxes",
				text: sh.boxes
					.map((b) => b.split("\0").join(""))
					.filter((b) => b.trim())
					.join("\n"),
			});
	}
	if (names.length) doc.units.push({ ref: "defined names", text: names.join("\n") });
	doc.meta.count = sheets.length;
	return doc;
};

/**
 * A sheet unit cut into blocks of about a page: a block closes at a row boundary once it holds 25 rows and
 * 1,000 characters, or 3,000 characters. The line end between two blocks is dropped (the words are the same).
 */
export const sheetBlocks = (u: DocUnit): DocUnit[] => {
	const a = u.anchors;
	if (!a || a.off.length === 0) return [u];
	const out: { text: string; r0: number; r1: number }[] = [];
	let start = 0;
	let nRows = 1;
	for (let i = 1; i < a.off.length; i++) {
		if (a.row[i] === a.row[i - 1]) continue;
		const chars = a.off[i]! - 1 - a.off[start]!;
		if ((nRows >= 25 && chars >= 1000) || chars >= 3000) {
			out.push({ text: u.text.slice(a.off[start], a.off[i]! - 1), r0: a.row[start]!, r1: a.row[i - 1]! });
			start = i;
			nRows = 1;
		} else nRows++;
	}
	out.push({ text: u.text.slice(a.off[start]), r0: a.row[start]!, r1: a.row[a.off.length - 1]! });
	if (out.length === 1) return [u];
	return out.map((b) => ({ ref: `${u.ref}, rows ${b.r0}-${b.r1}`, text: b.text, hidden: u.hidden }));
};

/** Legacy Excel: sheet names in unit 0, then each sheet in blocks of about a page, comments, defined names. */
export const xlsReader: FileReader = {
	id: "xls",
	version: 1,
	exts: ["xls", "xlt"],
	sniff: isCfb,
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			const doc = extractXls(bytes, { budget: budgetFor(ctx) });
			const units: DocUnit[] = [];
			for (const u of doc.units) {
				if (u.anchors) {
					if (u.text) units.push(...sheetBlocks(u));
				} else units.push(u);
			}
			doc.units = units;
			return toResult(doc, ctx, "xls", {
				slice: true,
				toMeta: (u) => u.ref === "sheet names" || u.ref === "defined names",
				count: typeof doc.meta.count === "number" ? doc.meta.count : undefined,
			});
		}),
};

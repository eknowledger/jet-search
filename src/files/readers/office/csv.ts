/**
 * CSV and TSV: the delimiter is sniffed, fields are read as RFC 4180 (quoted fields may span lines). The text
 * is the cell values, a tab between cells and a line per row, like a sheet; it is cut into blocks of rows of
 * about a page, labelled by their row numbers.
 */

import { budgetFor } from "../common/budget";
import { guardSync, UnitSink } from "../common/doc";
import type { FileReader } from "../types";
import { decodeOrThrow, encodingFlags, finish } from "./text";

/** The most consistent of comma, tab, semicolon and bar over the first 20 lines. */
export const sniffDelimiter = (s: string): string => {
	const head = s.slice(0, 20000).split("\n").slice(0, 20);
	let best = ",";
	let score = -1;
	for (const d of [",", "\t", ";", "|"]) {
		const counts = head.map((l) => l.split(d).length - 1).filter((c) => c > 0);
		if (counts.length < 2) continue;
		const mode = counts.sort((a, b) => a - b)[counts.length >> 1]!;
		const sc = mode * counts.filter((c) => c === mode).length;
		if (sc > score) {
			score = sc;
			best = d;
		}
	}
	return best;
};

/** The rows of a delimited text. */
export const csvRows = function* (s: string, delim = sniffDelimiter(s)): Generator<string[]> {
	const n = s.length;
	let i = 0;
	let row: string[] = [];
	let f = "";
	const dc = delim.charCodeAt(0);
	while (i < n) {
		const c = s.charCodeAt(i);
		if (c === 34 && f === "") {
			// a quoted field
			i++;
			let st = i;
			for (;;) {
				const q = s.indexOf('"', i);
				if (q < 0) {
					f = s.slice(st);
					i = n;
					break;
				}
				if (s.charCodeAt(q + 1) === 34) {
					f += s.slice(st, q + 1);
					i = q + 2;
					st = i;
					continue;
				}
				f += s.slice(st, q);
				i = q + 1;
				break;
			}
			continue;
		}
		if (c === dc) {
			row.push(f);
			f = "";
			i++;
			continue;
		}
		if (c === 10 || c === 13) {
			row.push(f);
			f = "";
			if (c === 13 && s.charCodeAt(i + 1) === 10) i++;
			i++;
			if (row.length > 1 || row[0] !== "") yield row;
			row = [];
			continue;
		}
		// fast path: copy up to the next special character
		let j = i + 1;
		while (j < n) {
			const e = s.charCodeAt(j);
			if (e === dc || e === 10 || e === 13) break;
			j++;
		}
		f += s.slice(i, j);
		i = j;
	}
	if (f !== "" || row.length) {
		row.push(f);
		yield row;
	}
};

export type CsvText = { text: string; off: number[]; rows: number[]; cols: number[]; truncated: boolean };

/** The values as sheet-like text, with the offset, row and column of every cell. */
export const extractCsv = (s: string, { maxCells = 5e6 }: { maxCells?: number } = {}): CsvText => {
	let text = "";
	let r = 0;
	let cells = 0;
	const off: number[] = [];
	const rows: number[] = [];
	const cols: number[] = [];
	for (const row of csvRows(s)) {
		r++;
		for (let c = 0; c < row.length; c++) {
			const v = row[c]!;
			if (!v) continue;
			if (++cells > maxCells) return { text, off, rows, cols, truncated: true };
			text += text && off.length && rows[rows.length - 1] === r ? "\t" : text ? "\n" : "";
			off.push(text.length);
			rows.push(r);
			cols.push(c + 1);
			text += v;
		}
	}
	return { text, off, rows, cols, truncated: false };
};

/** Blocks of rows: closed at a row boundary once a block holds 25 rows and 1,000 characters, or 3,000 characters. */
export const rowBlocks = (
	text: string,
	off: readonly number[],
	rows: readonly number[],
): { text: string; r0: number; r1: number }[] => {
	const out: { text: string; r0: number; r1: number }[] = [];
	if (!off.length) return out;
	let bStart = 0;
	let bRow0 = rows[0]!;
	let nRows = 1;
	for (let k = 1; k < off.length; k++) {
		if (rows[k] === rows[k - 1]) continue;
		const chars = off[k]! - 1 - off[bStart]!;
		if ((nRows >= 25 && chars >= 1000) || chars >= 3000) {
			out.push({ text: text.slice(off[bStart], off[k]! - 1), r0: bRow0, r1: rows[k - 1]! });
			bStart = k;
			bRow0 = rows[k]!;
			nRows = 1;
		} else nRows++;
	}
	out.push({ text: text.slice(off[bStart]), r0: bRow0, r1: rows[rows.length - 1]! });
	return out;
};

/** Comma- and tab-separated tables. */
export const csvReader: FileReader = {
	id: "csv",
	version: 1,
	exts: ["csv", "tsv"],
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			budgetFor(ctx).check();
			const d = decodeOrThrow(bytes);
			const t = extractCsv(d.text);
			const sink = new UnitSink(ctx);
			const blocks = rowBlocks(t.text, t.off, t.rows);
			for (const b of blocks) {
				const label = blocks.length === 1 ? "table" : `rows ${b.r0}-${b.r1}`;
				if (!sink.addSliced(label, b.text, (k) => (k === 1 ? label : `${label}, part ${k}`))) break;
			}
			return finish("csv", sink, encodingFlags(d), t.truncated ? ["truncated"] : []);
		}),
};

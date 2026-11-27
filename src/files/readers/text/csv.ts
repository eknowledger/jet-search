import { type FileReader, type FileUnit, ReadError, type ReadFlag } from "../types";
import { pastDeadline, result, textOf } from "./common";

/** Rows per unit: a block of a sheet, with the header's words in every block. */
export const ROWS_PER_UNIT = 25;
/** Number cells kept per unit, at most, and only those of 4 characters or more (ids, years, codes). */
const NUMBERS_PER_UNIT = 64;
const NUMBER = /^[-+]?[\d.,']+%?$/;

/** The delimiter of a csv: the commonest of comma, semicolon and tab in its first line. */
const delimiterOf = (text: string, ext: string): string => {
	if (ext === "tsv") return "\t";
	const end = text.indexOf("\n");
	const first = text.slice(0, end < 0 ? 4096 : Math.min(end, 4096));
	let best = ",";
	let most = 0;
	for (const d of [",", ";", "\t", "|"]) {
		const n = first.split(d).length - 1;
		if (n > most) {
			most = n;
			best = d;
		}
	}
	return best;
};

/** Rows of cells, quotes as RFC 4180 has them; calls `row` for each, stopping when it answers false. */
const parse = (text: string, d: string, row: (cells: string[]) => boolean): void => {
	let cells: string[] = [];
	let cell = "";
	let quoted = false;
	const dc = d.charCodeAt(0);
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (quoted) {
			if (c === 34) {
				if (text.charCodeAt(i + 1) === 34) {
					cell += '"';
					i++;
				} else quoted = false;
			} else cell += text[i];
			continue;
		}
		if (c === 34 && cell === "") quoted = true;
		else if (c === dc) {
			cells.push(cell);
			cell = "";
		} else if (c === 10 || c === 13) {
			if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
			cells.push(cell);
			cell = "";
			if (!row(cells)) return;
			cells = [];
		} else cell += text[i];
	}
	if (cell !== "" || cells.length) {
		cells.push(cell);
		row(cells);
	}
};

/** Comma- and tab-separated tables: blocks of 25 rows, each with the header's words; long number cells only. */
export const csvTableReader: FileReader = {
	id: "csv",
	version: 1,
	exts: ["csv", "tsv"],
	read(bytes, ctx) {
		const flags: ReadFlag[] = [];
		const text = textOf(bytes, ctx, flags);
		const d = delimiterOf(text, ctx.ext);
		const units: FileUnit[] = [];
		let header: string[] | null = null;
		let lines: string[] = [];
		let numbers = 0;
		let first = 1;
		let rowNo = 0;
		let out = 0;
		let stop = false;
		let cut = false;
		const flush = (): boolean => {
			if (!lines.length) return true;
			let body = lines.join("\n");
			const full = out + body.length > ctx.limits.maxOutputChars;
			if (full) {
				body = body.slice(0, Math.max(0, ctx.limits.maxOutputChars - out));
				cut = true;
			}
			const unit: FileUnit = {
				n: units.length + 1,
				label: first === rowNo ? `row ${first}` : `rows ${first}–${rowNo}`,
				text: body,
				...(header?.length ? { extra: header.join(" ") } : {}),
			};
			units.push(unit);
			out += body.length;
			lines = [];
			numbers = 0;
			if (full || ctx.onUnit?.(unit) === false) return false;
			return units.length < ctx.limits.maxUnits && out < ctx.limits.maxOutputChars;
		};
		parse(text, d, (cells) => {
			if (!header) {
				header = cells.map((c) => c.trim()).filter(Boolean);
				return true;
			}
			rowNo++;
			if (rowNo % 1000 === 0 && pastDeadline(ctx)) {
				if (!units.length && !lines.length) throw new ReadError("timeout");
				stop = true;
				return false;
			}
			const kept: string[] = [];
			for (const raw of cells) {
				const c = raw.trim();
				if (!c) continue;
				if (NUMBER.test(c)) {
					if (c.length >= 4 && numbers < NUMBERS_PER_UNIT) {
						kept.push(c);
						numbers++;
					}
				} else kept.push(c);
			}
			if (kept.length) lines.push(kept.join(" · "));
			if (rowNo % ROWS_PER_UNIT === 0) {
				if (!flush()) {
					stop = true;
					return false;
				}
				first = rowNo + 1;
			}
			return true;
		});
		if (!stop) flush();
		if (stop || cut) flags.push("truncated");
		const head = header as string[] | null;
		if (head?.length) units.unshift({ n: 0, label: "columns", text: head.join(" ") });
		return result("csv", { meta: { count: units.filter((u) => u.n > 0).length }, units, flags });
	},
};

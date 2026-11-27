/**
 * BibTeX: one record per entry: its citation key, then the value of every field (title, author, journal, year,
 * URL, DOI, abstract, address, school ...), braces and accent commands removed; the fields that only hold file
 * paths or bookkeeping (file, owner, timestamp, date-added ...) are left out. Field names and the comment,
 * string and preamble entries are left out. Entries are grouped into units of about a page.
 */

import { budgetFor } from "../common/budget";
import { guardSync, UnitSink } from "../common/doc";
import type { FileReader } from "../types";
import { addGroups, decodeOrThrow, encodingFlags, finish } from "./text";

/** Fields that hold file paths or bookkeeping, not words a user searches for. */
const DROP = new Set([
	"file",
	"pdf",
	"owner",
	"timestamp",
	"date-added",
	"date-modified",
	"creationdate",
	"modificationdate",
	"bdsk-file-1",
	"bdsk-file-2",
	"bdsk-file-3",
	"__markedentry",
]);

export type BibRecord = { type: string; key: string; text: string };

const MONTHS: Record<string, string> = {
	jan: "January",
	feb: "February",
	mar: "March",
	apr: "April",
	may: "May",
	jun: "June",
	jul: "July",
	aug: "August",
	sep: "September",
	oct: "October",
	nov: "November",
	dec: "December",
};

/** Braces and accent commands removed, spaces collapsed. */
const clean = (v: string): string =>
	v
		.replace(/[{}]/g, "")
		.replace(/\\["'`^~]\{?(.)\}?/g, "$1")
		.replace(/\s+/g, " ")
		.trim();

/** `@type{key, field = {value} | "value" | 123, ...}` records. */
export const bibRecords = (s: string): BibRecord[] => {
	const out: BibRecord[] = [];
	/** @string macros, by lower-case name; month names are built in. */
	const strings = new Map<string, string>();
	/** One value at `p`: {braced}, "quoted" or a bare word (a number, or a macro that is expanded). */
	const value = (p0: number): [string, number] => {
		const c = s[p0];
		if (c === "{") {
			let d = 0;
			let j = p0;
			for (; j < s.length; j++) {
				if (s[j] === "{") d++;
				else if (s[j] === "}") {
					d--;
					if (d === 0) break;
				}
			}
			return [s.slice(p0 + 1, j), j + 1];
		}
		if (c === '"') {
			let j = p0 + 1;
			while (j < s.length && !(s[j] === '"' && s[j - 1] !== "\\")) j++;
			return [s.slice(p0 + 1, j), j + 1];
		}
		const mm = /[^,}#\s]+/y;
		mm.lastIndex = p0;
		const x = mm.exec(s);
		const v = x ? x[0] : "";
		return [strings.get(v.toLowerCase()) ?? MONTHS[v.toLowerCase()] ?? v, p0 + v.length];
	};
	/** `name = value # value ...` at `p`, or null. */
	const field = (p0: number): { name: string; value: string; end: number } | null => {
		const f = /\s*([A-Za-z][\w-]*)\s*=\s*/y;
		f.lastIndex = p0;
		const fm = f.exec(s);
		if (!fm) return null;
		let [v, p] = value(f.lastIndex);
		for (;;) {
			const cat = /\s*#\s*/y;
			cat.lastIndex = p;
			if (!cat.exec(s) || cat.lastIndex === p) break;
			const [w, q] = value(cat.lastIndex);
			if (q === cat.lastIndex) break; // nothing after the "#"
			v += w;
			p = q;
		}
		const comma = /\s*,?/y;
		comma.lastIndex = p;
		comma.exec(s);
		return { name: fm[1]!, value: v, end: comma.lastIndex };
	};
	// "@type{" or "@type(", then the key (no comma, no space; it may be empty, as in "@misc{," from some
	// exporters) and a comma: scanned by hand, as a regex with spaces around an optional key backtracks badly
	const re = /@(\w+)\s*[{(]/g;
	const space = (i: number): boolean => {
		const c = s.charCodeAt(i); // the characters of \s, without a regex per character
		return (
			c === 32 ||
			(c >= 9 && c <= 13) ||
			c === 0xa0 ||
			c === 0x1680 ||
			(c >= 0x2000 && c <= 0x200a) ||
			c === 0x2028 ||
			c === 0x2029 ||
			c === 0x202f ||
			c === 0x205f ||
			c === 0x3000 ||
			c === 0xfeff
		);
	};
	let m: RegExpExecArray | null;
	while ((m = re.exec(s))) {
		const type = m[1]!;
		if (/^string$/i.test(type)) {
			const f = field(re.lastIndex);
			if (f) {
				strings.set(f.name.toLowerCase(), f.value);
				re.lastIndex = f.end;
			}
			continue;
		}
		if (/^(comment|preamble)$/i.test(type)) continue;
		let q = re.lastIndex;
		while (space(q)) q++;
		const k0 = q;
		// a key has no comma, space or "@" and at most 256 characters; anything else is not an entry head
		while (q < s.length && q - k0 < 256 && s[q] !== "," && s[q] !== "@" && !space(q)) q++;
		const key = s.slice(k0, q);
		while (space(q)) q++;
		if (s[q] !== ",") {
			re.lastIndex = q; // no head starts inside what was just scanned: search on from here, never twice
			continue;
		}
		let p = q + 1;
		re.lastIndex = p;
		const fields: string[] = [];
		for (;;) {
			const f = field(p);
			if (!f) break;
			p = f.end;
			if (!DROP.has(f.name.toLowerCase())) fields.push(clean(f.value));
		}
		out.push({ type, key, text: fields.length ? [key, ...fields].filter((x) => x).join("\n") : "" });
		re.lastIndex = Math.max(re.lastIndex, p);
	}
	return out;
};

/** BibTeX bibliographies. */
export const bibReader: FileReader = {
	id: "bib",
	version: 1,
	exts: ["bib"],
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			const budget = budgetFor(ctx);
			budget.check();
			const d = decodeOrThrow(bytes);
			const recs = bibRecords(d.text).filter((r) => r.text.trim());
			budget.check();
			const sink = new UnitSink(ctx);
			const name = (x: BibRecord): string => x.key || "@" + x.type.toLowerCase();
			addGroups(sink, recs, (a, b) => (a === b ? name(a) : `${name(a)} to ${name(b)}`));
			return finish("bib", sink, encodingFlags(d));
		}),
};

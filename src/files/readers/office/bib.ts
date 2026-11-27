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

/** `@type{key, field = {value} | "value" | 123, ...}` records. */
export const bibRecords = (s: string): BibRecord[] => {
	const out: BibRecord[] = [];
	const re = /@(\w+)\s*[{(]\s*([^,\s]*)\s*,/g; // the key may be empty ("@misc{," from some exporters)
	let m: RegExpExecArray | null;
	while ((m = re.exec(s))) {
		const type = m[1]!;
		if (/^(comment|string|preamble)$/i.test(type)) continue;
		let p = re.lastIndex;
		const fields: string[] = [];
		const key = m[2]!;
		for (;;) {
			const f = /\s*([A-Za-z][\w-]*)\s*=\s*/y;
			f.lastIndex = p;
			const fm = f.exec(s);
			if (!fm) break;
			p = f.lastIndex;
			let v: string;
			const c = s[p];
			if (c === "{") {
				let d = 0;
				let j = p;
				for (; j < s.length; j++) {
					if (s[j] === "{") d++;
					else if (s[j] === "}") {
						d--;
						if (d === 0) break;
					}
				}
				v = s.slice(p + 1, j);
				p = j + 1;
			} else if (c === '"') {
				let j = p + 1;
				while (j < s.length && !(s[j] === '"' && s[j - 1] !== "\\")) j++;
				v = s.slice(p + 1, j);
				p = j + 1;
			} else {
				const mm = /[^,}\s]+/y;
				mm.lastIndex = p;
				const x = mm.exec(s);
				v = x ? x[0] : "";
				p += v.length;
			}
			if (!DROP.has(fm[1]!.toLowerCase()))
				fields.push(
					v
						.replace(/[{}]/g, "")
						.replace(/\\["'`^~]\{?(.)\}?/g, "$1")
						.replace(/\s+/g, " ")
						.trim(),
				);
			const comma = /\s*,?/y;
			comma.lastIndex = p;
			comma.exec(s);
			p = comma.lastIndex;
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

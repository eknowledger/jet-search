/**
 * RTF to text: one pass over a byte-preserving view of the file. Escaped bytes (\'xx) are decoded in order with
 * the text, in the code page of the current font (\fcharset) or of the document (\ansicpg, \mac, \pc, \pca);
 * \u characters honour \uc; destinations that hold no body text (font and colour tables, pictures, headers,
 * field instructions, metadata) are skipped; shape text boxes are kept.
 */

import { budgetFor, type Budget } from "../common/budget";
import { guardSync, latin1, newDoc, toResult } from "../common/doc";
import type { FileReader } from "../types";

const SKIP_DEST = new Set([
	"colortbl",
	"stylesheet",
	"info",
	"pict",
	"object",
	"header",
	"footer",
	"headerl",
	"headerr",
	"footerl",
	"footerr",
	"fldinst",
	"themedata",
	"colorschememapping",
	"latentstyles",
	"datastore",
	"listtable",
	"listoverridetable",
	"rsidtbl",
	"generator",
	"xmlnstbl",
	"revtbl",
	"private",
	"blipuid",
	"bkmkstart",
	"bkmkend",
	"sp",
	"nonshppict",
	"wgrffmtfilter",
	"pnseclvl",
	"mmathPr",
	"template",
]);
const SYM = new Map<string, string>([
	["par", "\n"],
	["pard", ""],
	["line", "\n"],
	["tab", "\t"],
	["cell", "\t"],
	["row", "\n"],
	["page", "\n"],
	["sect", "\n"],
	["emdash", "—"],
	["endash", "–"],
	["emspace", " "],
	["enspace", " "],
	["qmspace", " "],
	["bullet", "•"],
	["lquote", "‘"],
	["rquote", "’"],
	["ldblquote", "“"],
	["rdblquote", "”"],
	["~", " "],
	["_", "‑"],
	["-", ""],
]);
const CHARSET_CP = new Map<number, string>([
	[77, "macintosh"],
	[128, "shift_jis"],
	[129, "euc-kr"],
	[134, "gbk"],
	[136, "big5"],
	[161, "windows-1253"],
	[162, "windows-1254"],
	[163, "windows-1258"],
	[177, "windows-1255"],
	[178, "windows-1256"],
	[186, "windows-1257"],
	[204, "windows-1251"],
	[222, "windows-874"],
	[238, "windows-1250"],
]);
const cpLabel = (n: number): string =>
	n === 10000
		? "macintosh"
		: n === 932
			? "shift_jis"
			: n === 936
				? "gbk"
				: n === 949
					? "euc-kr"
					: n === 950
						? "big5"
						: n === 437
							? "ibm437"
							: n === 850
								? "ibm850"
								: n === 65001
									? "utf-8"
									: "windows-" + String(n);
const decoders = new Map<string, TextDecoder>();
const dec = (cp: string): TextDecoder => {
	let d = decoders.get(cp);
	if (!d) {
		try {
			d = new TextDecoder(cp);
		} catch {
			d = new TextDecoder("windows-1252");
		}
		decoders.set(cp, d);
	}
	return d;
};

/** The text of an RTF file, or null when the bytes do not start with "{\rtf". */
export const rtfToText = (u8: Uint8Array, maxChars = 50e6, budget?: Budget): string | null => {
	if (!(u8[0] === 0x7b && u8[1] === 0x5c && u8[2] === 0x72 && u8[3] === 0x74 && u8[4] === 0x66)) return null;
	const s = latin1(u8);
	const n = s.length;
	let out = "";
	let i = 0;
	let depth = 0;
	let skipDepth = -1;
	let uc = 1;
	let docCp = "windows-1252";
	let ucSkip = 0;
	let font = -1;
	let fontTblDepth = -1;
	let defFont = -1;
	const fontCs = new Map<number, number>();
	let defining = -1;
	const stack: [number, number][] = [];
	let pend: number[] = [];
	let pendCp = docCp;
	const curCp = (): string => {
		const cs = fontCs.get(font >= 0 ? font : defFont);
		const l = cs !== undefined ? CHARSET_CP.get(cs) : undefined;
		return l ?? docCp;
	};
	const flush = (): void => {
		if (!pend.length) return;
		out += dec(pendCp).decode(Uint8Array.from(pend));
		pend = [];
	};
	const pushByte = (b: number): void => {
		const cp = curCp();
		if (pend.length && cp !== pendCp) flush();
		pendCp = cp;
		pend.push(b);
	};
	/** True when the pending bytes end with the lead byte of a double-byte character. */
	const openLead = (): boolean => {
		const cp = pendCp;
		if (cp !== "shift_jis" && cp !== "gbk" && cp !== "big5" && cp !== "euc-kr") return false;
		let k = 0;
		while (k < pend.length) {
			const b = pend[k]!;
			if (cp === "shift_jis" ? (b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc) : b >= 0x81 && b <= 0xfe) {
				if (k + 1 >= pend.length) return true;
				k += 2;
			} else k++;
		}
		return false;
	};
	const emit = (t: string): void => {
		if (skipDepth < 0) {
			flush();
			out += t;
		}
	};
	const isAlpha = (e: number): boolean => (e >= 97 && e <= 122) || (e >= 65 && e <= 90);
	const isDigit = (e: number): boolean => e >= 48 && e <= 57;
	while (i < n && out.length < maxChars) {
		budget?.tick();
		const c = s.charCodeAt(i);
		if (c === 123) {
			flush();
			stack.push([uc, font]);
			depth++;
			i++;
			if (s.charCodeAt(i) === 92 && s.charCodeAt(i + 1) === 42) {
				i += 2;
				if (!/^\\(shpinst|shptxt)\b/.test(s.slice(i, i + 10)) && skipDepth < 0) skipDepth = depth;
			}
			continue;
		}
		if (c === 125) {
			flush();
			const t = stack.pop();
			if (t) {
				uc = t[0];
				font = t[1];
			} else uc = 1;
			if (skipDepth === depth) skipDepth = -1;
			if (fontTblDepth === depth) fontTblDepth = -1;
			depth--;
			i++;
			continue;
		}
		if (c === 92) {
			const d = s.charCodeAt(i + 1);
			if (d === 39) {
				const h = parseInt(s.slice(i + 2, i + 4), 16);
				i += 4;
				if (ucSkip > 0) {
					ucSkip--;
					continue;
				}
				if (skipDepth < 0 && !Number.isNaN(h)) pushByte(h);
				continue;
			}
			if (isAlpha(d)) {
				let j = i + 1;
				while (j < n && isAlpha(s.charCodeAt(j))) j++;
				const word = s.slice(i + 1, j);
				let num: number | null = null;
				if (s.charCodeAt(j) === 45 || isDigit(s.charCodeAt(j))) {
					let k = j + 1;
					while (isDigit(s.charCodeAt(k))) k++;
					num = parseInt(s.slice(j, k), 10);
					j = k;
				}
				if (s.charCodeAt(j) === 32) j++;
				i = j;
				if (word !== "f" && word !== "fcharset") flush();
				if (word === "fonttbl") {
					fontTblDepth = depth;
					continue;
				}
				if (fontTblDepth >= 0 && depth >= fontTblDepth) {
					if (word === "f" && num != null) defining = num;
					else if (word === "fcharset" && num != null && defining >= 0) fontCs.set(defining, num);
					continue;
				}
				if (word === "f" && num != null) {
					flush();
					font = num;
					continue;
				}
				if (word === "deff" && num != null) {
					defFont = num;
					continue;
				}
				if (SKIP_DEST.has(word)) {
					if (skipDepth < 0) skipDepth = depth;
					continue;
				}
				if (word === "uc") {
					uc = num ?? 1;
					continue;
				}
				if (word === "u") {
					if (num != null) {
						if (num < 0) num += 65536;
						emit(String.fromCharCode(num));
						ucSkip = uc;
					}
					continue;
				}
				if (word === "ansicpg" && num) {
					docCp = cpLabel(num);
					continue;
				}
				if (word === "mac") {
					docCp = "macintosh";
					continue;
				}
				if (word === "pc") {
					docCp = "ibm437";
					continue;
				}
				if (word === "pca") {
					docCp = "ibm850";
					continue;
				}
				if (word === "bin") {
					// binary data of `num` bytes: skipped, never a step backwards nor past the end
					if (num !== null && num > 0) i += Math.min(num, n - i);
					continue;
				}
				const r = SYM.get(word);
				if (r !== undefined) emit(r);
				continue;
			}
			i += 2;
			if (d === 126) emit(" ");
			else if (d === 95) emit("‑");
			else if (d === 92 || d === 123 || d === 125) {
				if (ucSkip > 0) ucSkip--;
				else emit(String.fromCharCode(d));
			} else if (d === 10 || d === 13) emit("\n");
			continue;
		}
		if (c === 10 || c === 13) {
			i++;
			continue;
		}
		if (ucSkip > 0) {
			ucSkip--;
			i++;
			continue;
		}
		if (skipDepth < 0 && fontTblDepth < 0) {
			if (c < 128) {
				if (pend.length && c >= 0x40 && openLead()) pend.push(c);
				else {
					flush();
					out += s[i]!;
				}
			} else pushByte(c);
		}
		i++;
	}
	flush();
	return out;
};

/** Rich Text: one unit, cut into slices when long. */
export const rtfReader: FileReader = {
	id: "rtf",
	version: 1,
	exts: ["rtf"],
	sniff: (head) => head[0] === 0x7b && head[1] === 0x5c && head[2] === 0x72 && head[3] === 0x74 && head[4] === 0x66,
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () => {
			const budget = budgetFor(ctx);
			budget.check();
			const max = ctx.limits.maxOutputChars;
			const t = rtfToText(bytes, Math.min(50e6, max + 1), budget);
			if (t == null) throw new Error("not rtf");
			const doc = newDoc("rtf");
			doc.units.push({ ref: "document", text: t });
			if (t.length > max) doc.truncated = true;
			return toResult(doc, ctx, "rtf", { slice: true, label: () => "document" });
		}),
};

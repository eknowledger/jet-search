/**
 * The one place that turns bytes into text, the same for text files, HTML, mail, subtitles and the strings of
 * legacy Office files. The order of decisions:
 *   1. a byte-order mark: that encoding;
 *   2. strict UTF-8 validity (with non-ASCII bytes present): UTF-8, since legacy text is almost never valid UTF-8 by chance;
 *   3. a declared charset (HTML meta, XML declaration, mail header, Office code page) that decodes the bytes;
 *   4. the statistical detector (`detect.ts`), loaded on first use.
 */

import { decodeWith, detect, models, sampleForDetection } from "./detect";

const ALIASES = new Map<string, string | null>([
	["ks_c_5601-1987", "euc-kr"],
	["ks_c_5601", "euc-kr"],
	["x-sjis", "shift_jis"],
	["x-euc-jp", "euc-jp"],
	["x-gbk", "gbk"],
	["gb2312", "gbk"],
	["cp936", "gbk"],
	["cp949", "euc-kr"],
	["cp950", "big5"],
	["cp932", "shift_jis"],
	["ms932", "shift_jis"],
	["windows-31j", "shift_jis"],
	["x-mac-roman", "macintosh"],
	["mac", "macintosh"],
	["macroman", "macintosh"],
	["cp1250", "windows-1250"],
	["cp1251", "windows-1251"],
	["cp1252", "windows-1252"],
	["cp1253", "windows-1253"],
	["cp1254", "windows-1254"],
	["cp1255", "windows-1255"],
	["cp1256", "windows-1256"],
	["cp1257", "windows-1257"],
	["cp1258", "windows-1258"],
	["cp866", "ibm866"],
	["cp874", "windows-874"],
	["x-user-defined", "windows-1252"],
	["ascii", "windows-1252"],
	["us-ascii", "windows-1252"],
	["ansi_x3.4-1968", "windows-1252"],
	["utf8", "utf-8"],
	["unicode", "utf-16le"],
	["utf-7", null],
	["unknown-8bit", null],
	["8bit", null],
	["x-unknown", null],
	["default", null],
	["none", null],
	["binary", null],
]);

/** A charset name as found in a file, as a TextDecoder label (null when unknown or meaningless). */
export const normalizeCharset = (cs: string | null | undefined): string | null => {
	if (!cs) return null;
	const c = String(cs)
		.trim()
		.toLowerCase()
		.replace(/^["']|["']$/g, "")
		.split("*")[0]!;
	if (!c) return null;
	if (ALIASES.has(c)) return ALIASES.get(c) ?? null;
	try {
		return new TextDecoder(c).encoding;
	} catch {
		return null;
	}
};

/** A Windows or Outlook code page number as a TextDecoder label (null when unknown). */
export const cpToLabel = (cp: number | string | null | undefined): string | null => {
	const n = Number(cp);
	if (!n) return null;
	if (n === 65001) return "utf-8";
	if (n === 1200) return "utf-16le";
	if (n === 1201) return "utf-16be";
	if (n >= 1250 && n <= 1258) return "windows-" + String(n);
	if (n === 874) return "windows-874";
	if (n === 932 || n === 10001) return "shift_jis";
	if (n === 936) return "gbk";
	if (n === 54936) return "gb18030";
	if (n === 949 || n === 51949 || n === 10003) return "euc-kr";
	if (n === 950 || n === 10002) return "big5";
	if (n === 51932 || n === 20932) return "euc-jp";
	if (n >= 50220 && n <= 50222) return "iso-2022-jp";
	if (n === 20866) return "koi8-r";
	if (n === 21866) return "koi8-u";
	if (n === 866) return "ibm866";
	if (n === 10000) return "macintosh";
	if (n === 10007) return "x-mac-cyrillic";
	if (n >= 28591 && n <= 28599) return "iso-8859-" + String(n - 28590);
	if (n === 28603) return "iso-8859-13";
	if (n === 28605) return "iso-8859-15";
	if (n === 20127 || n === 437 || n === 850) return "windows-1252";
	return null;
};

const hasHigh = (u8: Uint8Array): boolean => {
	for (let i = 0; i < u8.length; i++) if (u8[i]! > 127) return true;
	return false;
};

const hasEsc2022 = (u8: Uint8Array): boolean => {
	const n = Math.min(u8.length, 1 << 16);
	for (let i = 0; i + 2 < n; i++)
		if (
			u8[i] === 0x1b &&
			(u8[i + 1] === 0x24 || u8[i + 1] === 0x28) &&
			(u8[i + 2] === 0x42 || u8[i + 2] === 0x40 || u8[i + 2] === 0x4a || u8[i + 2] === 0x29 || u8[i + 2] === 0x28)
		)
			return true;
	return false;
};

const looksUtf16 = (u8: Uint8Array): "utf-16le" | "utf-16be" | null => {
	const n = Math.min(u8.length & ~1, 2048);
	if (n < 8) return null;
	let ev = 0;
	let od = 0;
	for (let i = 0; i < n; i += 2) {
		if (u8[i] === 0) ev++;
		if (u8[i + 1] === 0) od++;
	}
	if (od > (n / 2) * 0.3 && ev < (n / 2) * 0.02) return "utf-16le";
	if (ev > (n / 2) * 0.3 && od < (n / 2) * 0.02) return "utf-16be";
	return null;
};

/** TextDecoder has no UTF-32: lone surrogates and values past U+10FFFF become U+FFFD. */
const decodeUtf32 = (u8: Uint8Array, le: boolean): string => {
	const n = u8.length >> 2;
	const parts: string[] = [];
	let chunk: number[] = [];
	for (let i = 0; i < n; i++) {
		const o = i * 4;
		let c = le
			? (u8[o]! | (u8[o + 1]! << 8) | (u8[o + 2]! << 16) | (u8[o + 3]! << 24)) >>> 0
			: ((u8[o]! << 24) | (u8[o + 1]! << 16) | (u8[o + 2]! << 8) | u8[o + 3]!) >>> 0;
		if (c > 0x10ffff || (c >= 0xd800 && c < 0xe000)) c = 0xfffd;
		chunk.push(c);
		if (chunk.length === 4096) {
			parts.push(String.fromCodePoint(...chunk));
			chunk = [];
		}
	}
	if (chunk.length) parts.push(String.fromCodePoint(...chunk));
	return parts.join("");
};

export type DecodeHow =
	| "bom"
	| "escape"
	| "nul-pattern"
	| "ascii"
	| "valid-utf8"
	| "declared-lenient"
	| "declared"
	| "detected"
	| "heuristic"
	| "fallback";

export type Decoded = { text: string; encoding: string; how: DecodeHow; confidence?: number | null };

export type DecodeOptions = {
	/** A charset named by the container (may be wrong or unknown). */
	declared?: string | null;
	/** A code page number from an Office file. */
	cp?: number | null;
	/** False where UTF-16 cannot occur (mail, legacy Office strings). */
	allowUtf16?: boolean;
};

const MULTI = /^(shift_jis|euc-jp|euc-kr|gbk|gb18030|big5|iso-2022-jp)$/;
const strict = new TextDecoder("utf-8", { fatal: true });

const detected = (u8: Uint8Array): { label: string; confidence: number | null | undefined } | null => {
	const M = models();
	const d = detect(M, sampleForDetection(u8));
	return d.best && d.kind === "legacy" ? { label: d.best, confidence: d.margin } : null;
};

/** Bytes to text, by the order above. */
export const decodeBytes = (u8: Uint8Array, opts: DecodeOptions = {}): Decoded => {
	if (u8.length >= 4 && u8[0] === 0xff && u8[1] === 0xfe && u8[2] === 0 && u8[3] === 0)
		return { text: decodeUtf32(u8.subarray(4), true), encoding: "utf-32le", how: "bom" };
	if (u8.length >= 4 && u8[0] === 0 && u8[1] === 0 && u8[2] === 0xfe && u8[3] === 0xff)
		return { text: decodeUtf32(u8.subarray(4), false), encoding: "utf-32be", how: "bom" };
	if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf)
		return { text: new TextDecoder("utf-8").decode(u8.subarray(3)), encoding: "utf-8", how: "bom" };
	if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe)
		return { text: new TextDecoder("utf-16le").decode(u8.subarray(2)), encoding: "utf-16le", how: "bom" };
	if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff)
		return { text: new TextDecoder("utf-16be").decode(u8.subarray(2)), encoding: "utf-16be", how: "bom" };
	const high = hasHigh(u8);
	if (!high && hasEsc2022(u8)) {
		try {
			return { text: new TextDecoder("iso-2022-jp").decode(u8), encoding: "iso-2022-jp", how: "escape" };
		} catch {
			// not decodable as ISO-2022-JP: go on
		}
	}
	if (!high) {
		const k = looksUtf16(u8);
		if (k && opts.allowUtf16 !== false)
			return { text: new TextDecoder(k).decode(u8), encoding: k, how: "nul-pattern" };
		return { text: new TextDecoder("utf-8").decode(u8), encoding: "ascii", how: "ascii" };
	}
	const k = looksUtf16(u8);
	if (k && opts.allowUtf16 !== false) return { text: new TextDecoder(k).decode(u8), encoding: k, how: "nul-pattern" };
	try {
		return { text: strict.decode(u8), encoding: "utf-8", how: "valid-utf8" };
	} catch {
		// not valid UTF-8
	}
	const declared = normalizeCharset(opts.declared) ?? cpToLabel(opts.cp);
	if (declared === "utf-8") {
		// declared UTF-8 with a few damaged sequences (a cut, one stray byte): keep UTF-8 when the damage is small
		const t = new TextDecoder("utf-8").decode(u8);
		let bad = 0;
		let hi = 0;
		for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === 0xfffd) bad++;
		for (let i = 0; i < u8.length; i++) if (u8[i]! > 127) hi++;
		if (bad * 10 <= hi) return { text: t, encoding: "utf-8", how: "declared-lenient" };
	}
	if (declared && declared !== "utf-8") {
		try {
			const t = new TextDecoder(declared, { fatal: MULTI.test(declared) }).decode(u8);
			return { text: t, encoding: declared, how: "declared" };
		} catch {
			// the declared label does not decode these bytes: detect
		}
	}
	const r = detected(u8);
	if (r) {
		try {
			return {
				text: decodeWith(models(), r.label, u8),
				encoding: r.label,
				how: "detected",
				confidence: r.confidence,
			};
		} catch {
			// the label cannot decode: the heuristic below
		}
	}
	const g = detectLegacy(u8);
	if (g) return { text: new TextDecoder(g).decode(u8), encoding: g, how: "heuristic" };
	return { text: new TextDecoder("windows-1252").decode(u8), encoding: "windows-1252", how: "fallback" };
};

/** A charset declared inside the bytes: HTML meta, XML declaration, CSS @charset, a Python-style coding line (first 4 KB). */
export const sniffDeclared = (u8: Uint8Array): string | null => {
	let head = "";
	const n = Math.min(u8.length, 4096);
	for (let i = 0; i < n; i++) head += String.fromCharCode(u8[i]! < 128 ? u8[i]! : 63);
	const m =
		/<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_\-:.]+)/i.exec(head) ??
		/^\s*<\?xml[^>]+encoding\s*=\s*["']([A-Za-z0-9_-]+)/i.exec(head) ??
		/^@charset\s+["']([A-Za-z0-9_-]+)/i.exec(head) ??
		/^\s*#\s*(?:-\*-)?\s*(?:coding|encoding)[:=]\s*([A-Za-z0-9_\-.]+)/im.exec(
			head.split("\n").slice(0, 2).join("\n"),
		);
	return m ? (m[1] ?? null) : null;
};

const SIGS = [
	[0x25, 0x50, 0x44, 0x46],
	[0x50, 0x4b, 3, 4],
	[0x89, 0x50, 0x4e, 0x47],
	[0x47, 0x49, 0x46, 0x38],
	[0xff, 0xd8, 0xff],
	[0x7f, 0x45, 0x4c, 0x46],
	[0x4d, 0x5a],
	[0xd0, 0xcf, 0x11, 0xe0],
	[0x1f, 0x8b],
	[0x52, 0x61, 0x72, 0x21],
	[0x37, 0x7a, 0xbc, 0xaf],
];

/** A known binary signature, a NUL byte, or more than 5 % control bytes in the first 8 KB. */
export const looksBinary = (u8: Uint8Array): boolean => {
	for (const s of SIGS) if (s.every((b, i) => u8[i] === b)) return true;
	const n = Math.min(u8.length, 8192);
	let nul = 0;
	let ctl = 0;
	for (let i = 0; i < n; i++) {
		const b = u8[i]!;
		if (b === 0) nul++;
		else if (b < 9 || (b > 13 && b < 32 && b !== 27)) ctl++;
	}
	return nul > 0 || ctl > n * 0.05;
};

// The older guess, kept as the last resort when the detector has no answer: decode a sample with each candidate
// (multi-byte ones strictly), score the share of non-ASCII characters in the candidate's script, punish controls,
// box drawing and rare symbols, and use the share of lower case to tell windows-1251 from KOI8-R and cp866.
const CJKP = "\\u3000-\\u303f\\uff00-\\uffef";
const SC: Record<string, RegExp> = {
	cyr: /\p{Script=Cyrillic}/u,
	ar: /\p{Script=Arabic}/u,
	he: /\p{Script=Hebrew}/u,
	el: /\p{Script=Greek}/u,
	th: /\p{Script=Thai}/u,
	han: new RegExp("[\\p{Script=Han}" + CJKP + "]", "u"),
	jp: new RegExp("[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}" + CJKP + "]", "u"),
	ko: new RegExp("[\\p{Script=Hangul}" + CJKP + "]", "u"),
	lat: /\p{Script=Latin}/u,
};
const CANDS: [string, string][] = [
	["windows-1252", "lat"],
	["windows-1251", "cyr"],
	["koi8-r", "cyr"],
	["ibm866", "cyr"],
	["windows-1256", "ar"],
	["windows-1255", "he"],
	["windows-1253", "el"],
	["windows-874", "th"],
	["gbk", "han"],
	["big5", "han"],
	["shift_jis", "jp"],
	["euc-jp", "jp"],
	["euc-kr", "ko"],
	["windows-1250", "lat"],
	["windows-1254", "lat"],
];
// C1 controls, U+FFFD, box drawing, Latin-1 symbols, typographic marks and the letters eth, thorn and y-acute,
// which only a wrongly decoded 8-bit text produces
const BAD =
	/[\u0080-\u009f\ufffd\u2500-\u259f\u00a1-\u00bf\u00d7\u00f7\u2018-\u201f\u2020-\u2030\u00d0\u00de\u00dd\u00f0\u00fe\u00fd]/u;
const KANA = /\p{Script=Hiragana}|\p{Script=Katakana}/u;
const HAN = /\p{Script=Han}/u;

export const detectLegacy = (u8: Uint8Array): string | null => {
	const sample = u8.subarray(0, 16384);
	let best: string | null = null;
	let bestScore = 0;
	for (const [label, sc] of CANDS) {
		let s: string;
		try {
			s = new TextDecoder(label, { fatal: true }).decode(sample);
		} catch {
			continue;
		}
		let n = 0;
		let inS = 0;
		let bad = 0;
		let lo = 0;
		let up = 0;
		let kana = 0;
		let han = 0;
		const re = SC[sc]!;
		for (const ch of s) {
			if (ch.charCodeAt(0) < 128) continue;
			n++;
			if (re.test(ch)) inS++;
			if (BAD.test(ch)) bad++;
			if (sc === "cyr") {
				if (ch === ch.toLowerCase()) lo++;
				else up++;
			}
			if (KANA.test(ch)) kana++;
			else if (HAN.test(ch)) han++;
		}
		if (!n) return null;
		let sco = inS / n - (2 * bad) / n;
		if (sc === "cyr") sco *= lo / (lo + up || 1);
		if (sc === "jp") sco *= kana / (kana + han || 1) > 0.15 ? 1 : 0.4; // Japanese has kana; Chinese decoded as Shift_JIS has none
		if (sc === "han") sco *= 0.98;
		if (sco > bestScore + 1e-9) {
			bestScore = sco;
			best = label;
		}
	}
	return best;
};

/** What the readers of text-like files use: the decoded text, or null for binary bytes. */
export const decodeFile = (u8: Uint8Array, hint: { charset?: string | null } = {}): Decoded | null => {
	const n = Math.min(u8.length, 8192);
	let nul = false;
	for (let i = 0; i < n; i++)
		if (u8[i] === 0) {
			nul = true;
			break;
		}
	if (nul) {
		const r = decodeBytes(u8, {});
		return /^utf-(16|32)/.test(r.encoding) ? r : null;
	}
	if (looksBinary(u8)) return null;
	const declared = hint.charset ?? sniffDeclared(u8);
	return decodeBytes(u8, { declared });
};

/** True when the encoding was guessed from the bytes rather than marked or declared. */
export const wasDetected = (how: DecodeHow): boolean => how === "detected" || how === "heuristic" || how === "fallback";

/**
 * The encoding API for every text reader: bytes (and a charset the container names, if any) to text.
 * `detected` is true when the encoding was guessed from the bytes (the "encoding-detected" flag).
 */
export const decodeText = (
	bytes: Uint8Array,
	declared?: string | null,
): { text: string; encoding: string; detected: boolean } => {
	const r = decodeBytes(bytes, { declared: declared ?? sniffDeclared(bytes) });
	return { text: r.text, encoding: r.encoding, detected: wasDetected(r.how) };
};

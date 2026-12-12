/**
 * Legacy-encoding detector. Input: bytes that are not valid UTF-8 and have no usable declaration.
 * Decode with every candidate encoding, score the decoded text with character-pair tables of languages (not of
 * encodings: one Russian table serves windows-1251, KOI8-R, cp866, ISO-8859-5 and Mac Cyrillic), keep the
 * cheapest. Multi-byte candidates are decoded leniently: the share of invalid sequences is a penalty, so a
 * damaged file keeps its encoding. Decoders are made per call: a streaming decoder would keep half a character
 * and spoil the next file. Pure functions; the models are built once from the packed data.
 */

import { DOS_TABLES, LANGUAGE_MODELS } from "./models-data";

/** Single-byte encodings TextDecoder knows. */
const WH_SB = [
	"windows-1252",
	"windows-1250",
	"windows-1251",
	"windows-1253",
	"windows-1254",
	"windows-1255",
	"windows-1256",
	"windows-1257",
	"windows-1258",
	"iso-8859-15",
	"iso-8859-2",
	"iso-8859-4",
	"iso-8859-5",
	"iso-8859-6",
	"iso-8859-7",
	"iso-8859-8",
	"iso-8859-13",
	"iso-8859-3",
	"iso-8859-10",
	"iso-8859-14",
	"iso-8859-16",
	"koi8-r",
	"koi8-u",
	"ibm866",
	"macintosh",
	"x-mac-cyrillic",
	"windows-874",
];
const MB = ["gb18030", "big5", "euc-jp", "shift_jis", "euc-kr"];
/** DOS and old Mac code pages TextDecoder lacks: decoded through tables. */
const NOWH = [
	"cp437",
	"cp850",
	"cp852",
	"cp855",
	"cp857",
	"cp858",
	"cp860",
	"cp861",
	"cp862",
	"cp863",
	"cp865",
	"cp869",
	"cp737",
	"cp775",
	"mac_latin2",
	"mac_greek",
	"mac_turkish",
	"mac_iceland",
];

type Script = "lat" | "grk" | "cyr" | "heb" | "arb" | "tha" | "han" | "oth";

const SCRIPT_OF = (c: number): Script =>
	c < 0x250
		? "lat"
		: c >= 0x1e00 && c < 0x1f00
			? "lat"
			: c >= 0x370 && c < 0x400
				? "grk"
				: c >= 0x400 && c < 0x530
					? "cyr"
					: c >= 0x590 && c < 0x600
						? "heb"
						: c >= 0x600 && c < 0x700
							? "arb"
							: c >= 0xe00 && c < 0xe80
								? "tha"
								: (c >= 0x3040 && c < 0x3100) ||
									  (c >= 0x3400 && c < 0xa000) ||
									  (c >= 0xac00 && c < 0xd7b0) ||
									  (c >= 0xf900 && c < 0xfb00)
									? "han"
									: "oth";

type LangModel = { lang: string; map: Map<number, number> };
type Decoder = { kind: "sb"; table: string[] } | { kind: "mb" };

export type Models = {
	langs: Record<string, LangModel[]>;
	unions: Record<string, LangModel[]>;
	dec: Map<string, Decoder>;
};

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const DIGIT = new Map<string, number>([...ALPHABET].map((c, i) => [c, i]));

/** One packed language: "code:script:pairs" (see models-data.ts). */
const unpack = (packed: string): { lang: string; script: string; map: Map<number, number> } => {
	const a = packed.indexOf(":");
	const b = packed.indexOf(":", a + 1);
	const lang = packed.slice(0, a);
	const script = packed.slice(a + 1, b);
	const map = new Map<number, number>();
	let key = 0;
	let i = b + 1;
	while (i < packed.length) {
		let v = 0;
		let mul = 1;
		for (;;) {
			const d = DIGIT.get(packed[i++]!) ?? 0;
			if (d >= 32) {
				v += (d - 32) * mul;
				mul *= 32;
			} else {
				v += d * mul;
				break;
			}
		}
		key += v;
		map.set(key, DIGIT.get(packed[i++]!) ?? 0);
	}
	return { lang, script, map };
};

const TD_OK = new Map<string, boolean>();
const isTextDecoderLabel = (l: string): boolean => {
	let r = TD_OK.get(l);
	if (r === undefined) {
		try {
			new TextDecoder(l);
			r = true;
		} catch {
			r = false;
		}
		TD_OK.set(l, r);
	}
	return r;
};

/**
 * Builds the models. `decodable` tells whether this runtime's TextDecoder knows a label: a single-byte
 * encoding it lacks (Node 22 has no iso-8859-16; Obsidian has them all) is left out of detection, not a failure.
 */
export const buildModels = (decodable: (label: string) => boolean = isTextDecoderLabel): Models => {
	const langs: Record<string, LangModel[]> = {};
	for (const p of LANGUAGE_MODELS) {
		const { lang, script, map } = unpack(p);
		(langs[script] ??= []).push({ lang, map });
	}
	const unions: Record<string, LangModel[]> = {};
	for (const [sc, arr] of Object.entries(langs)) {
		if (arr.length === 1) {
			unions[sc] = arr;
			continue;
		}
		const u = new Map<number, number>();
		for (const { map } of arr)
			for (const [k, q] of map) {
				const o = u.get(k);
				if (o === undefined || q < o) u.set(k, q);
			}
		unions[sc] = [{ lang: sc, map: u }];
	}
	const dec = new Map<string, Decoder>();
	const high = Uint8Array.from({ length: 128 }, (_, i) => 128 + i);
	for (const l of WH_SB)
		if (decodable(l)) dec.set(l, { kind: "sb", table: Array.from(new TextDecoder(l).decode(high)) });
	for (const l of NOWH) dec.set(l, { kind: "sb", table: Array.from(DOS_TABLES[l] ?? "") });
	for (const l of MB) dec.set(l, { kind: "mb" });
	return { langs, unions, dec };
};

let MODELS: Models | null = null;

/** The models, built on the first call (about 20 ms), then kept. */
export const models = (): Models => (MODELS ??= buildModels());

const FLOOR = 56;

/** [best cost in quarter-nats, language]; lower is better. */
const cost = (s: string, langs: readonly LangModel[]): [number, string] => {
	let best = Infinity;
	let bl = "";
	for (const { lang, map } of langs) {
		let sum = 0;
		let prev = 32;
		for (let i = 0; i < s.length; i++) {
			const c = s.charCodeAt(i);
			if (prev > 127 || c > 127) {
				const q = map.get(prev * 65536 + c);
				sum +=
					q === undefined
						? (c >= 0x80 && c < 0xa0) || c === 0xfffd || (prev >= 0x80 && prev < 0xa0) || prev === 0xfffd
							? FLOOR + 16
							: FLOOR
						: q;
			}
			prev = c;
		}
		if (sum < best) {
			best = sum;
			bl = lang;
		}
	}
	return [best, bl];
};

const dominantScript = (s: string): Script => {
	const n: Record<Script, number> = { lat: 0, grk: 0, cyr: 0, heb: 0, arb: 0, tha: 0, han: 0, oth: 0 };
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c > 127) n[SCRIPT_OF(c)]++;
	}
	let b: Script = "oth";
	let m = 0;
	for (const k of Object.keys(n) as Script[])
		if (n[k] > m) {
			m = n[k];
			b = k;
		}
	return b;
};

export type Ranked = {
	enc: string;
	text: string;
	script: Script;
	langs: LangModel[];
	inval: number;
	cost: number;
	pre: boolean;
	lang?: string;
};

export type Detection = {
	kind: "bom" | "nul-pattern" | "binary" | "iso-2022" | "ascii" | "utf8" | "legacy";
	best: string | null;
	margin?: number | null;
	ranked?: Ranked[];
};

export type DetectOptions = {
	max?: number;
	/** Added to an encoding's cost, in nats per non-ASCII byte. */
	prior?: Record<string, number>;
	/** Evidence an encoding needs before it wins, in nats over the whole sample. */
	priorTotal?: Record<string, number>;
	/** A bonus per script. */
	scripts?: Record<string, number> | null;
};

const decodeTable = (table: readonly string[], b: Uint8Array): string => {
	const parts: string[] = [];
	for (let i = 0; i < b.length; i++) {
		const v = b[i]!;
		parts.push(v < 128 ? String.fromCharCode(v) : (table[v - 128] ?? ""));
	}
	return parts.join("");
};

/** bytes -> { kind, best, margin, ranked }. */
export const detect = (M: Models, bytes: Uint8Array, opts: DetectOptions = {}): Detection => {
	const max = opts.max ?? 16384;
	const prior = opts.prior ?? {};
	const priorT = opts.priorTotal ?? {};
	const sb = opts.scripts ?? null;
	const b = bytes.length > max ? bytes.subarray(0, max) : bytes;
	if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { kind: "bom", best: "utf-8" };
	if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return { kind: "bom", best: "utf-16le" };
	if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return { kind: "bom", best: "utf-16be" };
	let high = 0;
	let nul = 0;
	let nulE = 0;
	let nulO = 0;
	let esc = 0;
	for (let i = 0; i < b.length; i++) {
		const v = b[i]!;
		if (v > 127) high++;
		else if (v === 0) {
			nul++;
			if (i & 1) nulO++;
			else nulE++;
		} else if (v === 27) esc++;
	}
	if (nul > 0) {
		if (nul > b.length / 5 && nulO >= nul * 0.9) return { kind: "nul-pattern", best: "utf-16le" };
		if (nul > b.length / 5 && nulE >= nul * 0.9) return { kind: "nul-pattern", best: "utf-16be" };
		return { kind: "binary", best: null };
	}
	if (esc && high === 0) {
		for (let i = 0; i + 2 < b.length; i++)
			if (b[i] === 27 && b[i + 1] === 36 && (b[i + 2] === 64 || b[i + 2] === 66))
				return { kind: "iso-2022", best: "iso-2022-jp" };
	}
	if (high === 0) return { kind: "ascii", best: "ascii" };
	try {
		new TextDecoder("utf-8", { fatal: true }).decode(b, { stream: true });
		return { kind: "utf8", best: "utf-8" };
	} catch {
		// not UTF-8
	}
	const ranked: Ranked[] = [];
	for (const [enc, d] of M.dec) {
		let text: string;
		let inval = 0;
		if (d.kind === "sb") text = decodeTable(d.table, b);
		else {
			text = new TextDecoder(enc).decode(b); // fresh, not streaming, lenient: invalid sequences become U+FFFD
			for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 0xfffd) inval++;
			if (inval > Math.max(2, 0.02 * high)) continue; // not this multi-byte encoding (a cut at the end costs one at most)
		}
		text = (/[\u0300-\u036f]/.test(text) ? text.normalize("NFC") : text).toLowerCase();
		const sc = dominantScript(text);
		const langs = M.langs[sc] ?? M.langs.lat ?? [];
		const r: Ranked = { enc, text, script: sc, langs, inval, cost: 0, pre: langs.length > 1 };
		ranked.push(r);
		if (r.pre) {
			const [q0] = cost(text, M.unions[sc] ?? M.unions.lat ?? []);
			r.cost = q0 / 4 / high;
		} else {
			const [q, lang] = cost(text, langs);
			r.cost = q / 4 / high;
			r.lang = lang;
		}
	}
	if (!ranked.length) return { kind: "legacy", best: null, ranked: [] };
	ranked.sort((a, c) => a.cost - c.cost);
	{
		// the merged tables picked the candidates; the per-language tables rescore the four best
		const seen2 = new Set<string>();
		let k = 0;
		for (const r of ranked) {
			if (!r.pre) continue;
			if (seen2.has(r.text)) continue;
			seen2.add(r.text);
			if (k++ >= 4) break;
			const [q, lang] = cost(r.text, r.langs);
			r.cost = q / 4 / high;
			r.lang = lang;
			r.pre = false;
		}
		for (const r of ranked) if (r.pre) r.cost += 100;
	}
	for (const r of ranked) {
		r.cost += (prior[r.enc] ?? 0) + (priorT[r.enc] ?? 0) / high + (r.inval ? (0.5 * r.inval) / high : 0);
		const bonus = sb?.[r.script];
		if (bonus !== undefined) r.cost -= bonus;
	}
	ranked.sort((a, c) => a.cost - c.cost);
	const out: Ranked[] = [];
	const seen = new Set<string>();
	for (const r of ranked) {
		if (seen.has(r.text)) continue;
		seen.add(r.text);
		out.push(r);
	}
	const first = out[0]!;
	const second = out[1];
	return { kind: "legacy", best: first.enc, margin: second ? second.cost - first.cost : null, ranked: out };
};

/** Decodes a whole file with a label from `detect`: TextDecoder labels directly, the DOS and old Mac pages through the tables. */
export const decodeWith = (M: Models, enc: string, bytes: Uint8Array): string => {
	const d = M.dec.get(enc);
	if (d && d.kind === "sb" && !isTextDecoderLabel(enc)) return decodeTable(d.table, bytes);
	return new TextDecoder(enc).decode(bytes);
};

/**
 * The part of a big file the detector looks at: the whole file up to `max` bytes, else the lines that hold
 * non-ASCII bytes (a long ASCII start says nothing).
 */
export const sampleForDetection = (u8: Uint8Array, max = 16384): Uint8Array => {
	if (u8.length <= max) return u8;
	const head = u8.subarray(0, max);
	let hi = 0;
	for (let i = 0; i < head.length; i++) if (head[i]! > 127) hi++;
	if (hi >= 64) return head;
	const out = new Uint8Array(max);
	let o = 0;
	let i = 0;
	while (i < u8.length && o < max) {
		let j = u8.indexOf(10, i);
		if (j < 0) j = u8.length - 1;
		let has = false;
		for (let k = i; k <= j; k++)
			if (u8[k]! > 127) {
				has = true;
				break;
			}
		if (has) {
			const len = Math.min(j - i + 1, max - o, 2048);
			out.set(u8.subarray(i, i + len), o);
			o += len;
		}
		i = j + 1;
	}
	return o ? out.subarray(0, o) : head;
};

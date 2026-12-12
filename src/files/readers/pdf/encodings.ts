/** Glyph names to text, the 8-bit base encodings, standard font widths, legacy CJK CMap names and PDF text strings. */
import { AGL } from "./agl";
import { STD_WIDTHS } from "./stdwidths";

let AGLMAP: Map<string, string> | null = null;
export const aglLookup = (name: string): string => {
	if (!AGLMAP) {
		AGLMAP = new Map();
		for (const e of AGL.split(",")) {
			const i = e.indexOf(":");
			AGLMAP.set(e.slice(0, i), e.slice(i + 1));
		}
	}
	const h = AGLMAP.get(name);
	if (h === undefined) {
		const dot = name.indexOf(".");
		if (dot > 0) return aglLookup(name.slice(0, dot));
		let m: RegExpExecArray | null;
		if (/^uni([0-9A-F]{4})+$/.exec(name)) {
			let s = "";
			for (let i = 3; i + 4 <= name.length; i += 4) s += String.fromCharCode(parseInt(name.slice(i, i + 4), 16));
			return s;
		}
		if ((m = /^u([0-9A-F]{4,6})$/.exec(name))) return String.fromCodePoint(parseInt(m[1]!, 16));
		if (name.includes("_")) return name.split("_").map(aglLookup).join("");
		// TeX Type 3 fonts name glyphs by the character itself
		if (name.length === 1 && name.charCodeAt(0) >= 32) return name;
		return "";
	}
	return h
		.split("+")
		.map((x) => String.fromCodePoint(parseInt(x, 16)))
		.join("");
};

const table8 = (dec: TextDecoder): string[] => {
	const t: string[] = [];
	const bytes = new Uint8Array(1);
	for (let i = 0; i < 256; i++) {
		bytes[0] = i;
		t.push(i < 32 ? "" : dec.decode(bytes));
	}
	return t;
};
let WINT: string[] | undefined, MACT: string[] | undefined, STDT: string[] | undefined;
/** The 256-entry table of a base encoding: WinAnsi, MacRoman, or Standard for anything else. */
export const baseEnc = (name: string): string[] => {
	if (name === "WinAnsiEncoding") return WINT || (WINT = table8(new TextDecoder("windows-1252")));
	if (name === "MacRomanEncoding") return MACT || (MACT = table8(new TextDecoder("macintosh")));
	if (!STDT) {
		// StandardEncoding: ASCII with ' and ` changed, upper half sparse
		STDT = [];
		for (let i = 0; i < 256; i++) STDT.push(i >= 32 && i < 127 ? String.fromCharCode(i) : "");
		STDT[39] = "’";
		STDT[96] = "‘";
		const up: Record<number, string> = {
			161: "¡",
			162: "¢",
			163: "£",
			164: "⁄",
			165: "¥",
			166: "ƒ",
			167: "§",
			168: "¤",
			169: "'",
			170: "“",
			171: "«",
			172: "‹",
			173: "›",
			174: "ﬁ",
			175: "ﬂ",
			177: "–",
			178: "†",
			179: "‡",
			180: "·",
			182: "¶",
			183: "•",
			184: "‚",
			185: "„",
			186: "”",
			187: "»",
			188: "…",
			189: "‰",
			191: "¿",
			193: "`",
			194: "´",
			195: "ˆ",
			196: "˜",
			197: "¯",
			198: "˘",
			199: "˙",
			200: "¨",
			202: "˚",
			203: "¸",
			205: "˝",
			206: "˛",
			207: "ˇ",
			208: "—",
			225: "Æ",
			227: "ª",
			232: "Ł",
			233: "Ø",
			234: "Œ",
			235: "º",
			241: "æ",
			245: "ı",
			248: "ł",
			249: "ø",
			250: "œ",
			251: "ß",
		};
		for (const k in up) STDT[+k] = up[+k]!;
	}
	return STDT;
};

const STD_CACHE = new Map<string, Map<number, number>>();
/** Widths of the standard text fonts (Times, Helvetica/Arial, Courier and their bold/italic forms) for fonts without /Widths. */
export const stdWidthsFor = (name: string): Map<number, number> | null => {
	const n = name.replace(/^[A-Z]{6}\+/, "").toLowerCase();
	const fam = n.includes("courier")
		? "Courier"
		: /helvetica|arial/.test(n)
			? "Helvetica"
			: /times/.test(n)
				? "Times"
				: null;
	if (!fam) return null;
	const bold = /bold|black|heavy/.test(n),
		it = /italic|oblique/.test(n);
	const key =
		fam === "Times"
			? bold
				? it
					? "Times-BoldItalic"
					: "Times-Bold"
				: it
					? "Times-Italic"
					: "Times-Roman"
			: fam + (bold || it ? "-" + (bold ? "Bold" : "") + (it ? "Oblique" : "") : "");
	let m = STD_CACHE.get(key);
	if (m) return m;
	const src = STD_WIDTHS[key];
	if (!src) return null;
	m = new Map();
	for (const pr of src.split(" ")) {
		const i = pr.indexOf(":");
		m.set(parseInt(pr.slice(0, i), 16), +pr.slice(i + 1));
	}
	STD_CACHE.set(key, m);
	return m;
};

/** Fonts whose letters sit on Latin codes (8-bit Indic and similar): their text comes out as Latin soup. */
export const LEGACY_FONT_RE =
	/(^|[+\-_ ])(Kruti ?Dev|Chanakya|Shusha|Sutonny|Bamini|Shree[- ]?(Dev|Lipi|Tam|Tel|Mal|Kan|Ban|Guj|Pun|Ori)|DevLys|Agra|Aakriti|Akruti|Kiran|Preeti|Himalb|Anmol|Amudham|Vanavil|Saraswati|Satluj|Asees|APS[- ]?(C|Dv)|Walkman|TSCu|TAM[ _]?\w|Shivaji|Susha|Nudi|Baraha|Ravi ?Lipi|Gurbani ?Lipi|Hemant|SolaimanLipi ?Legacy)/i;

/** The text decoder label for a predefined legacy CJK CMap name ("/90ms-RKSJ-H" and the like), or null. */
export const legacyLabel = (name: string): string | null => {
	const e = name.slice(1);
	if (/^(90ms|90msp|90pv|83pv|Add|Ext)-RKSJ-[HV]$|^[HV]$/.test(e)) return "shift_jis";
	if (/^EUC-[HV]$/.test(e)) return "euc-jp";
	if (/^(GBK-EUC|GBKp-EUC|GBpc-EUC|GB-EUC)-[HV]$/.test(e)) return "gbk";
	if (/^GBK2K-[HV]$/.test(e)) return "gb18030";
	if (/^(B5pc|ETen-B5|ETenms-B5|HKscs-B5|CNS-EUC)-[HV]$/.test(e)) return e.startsWith("CNS-EUC") ? "euc-kr" : "big5";
	if (/^(KSC-EUC|KSCms-UHC|KSCms-UHC-HW|KSCpc-EUC)-[HV]$/.test(e)) return "euc-kr";
	return null;
};

/** A PDF text string (ActualText, Alt): UTF-16BE/LE with a byte order mark, UTF-8 with one, else PDFDocEncoding read as Latin-1. */
export const decodeTextString = (b: Uint8Array): string => {
	if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
		let r = "";
		for (let i = 2; i + 1 < b.length; i += 2) r += String.fromCharCode((b[i]! << 8) | b[i + 1]!);
		return r;
	}
	if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) {
		let r = "";
		for (let i = 2; i + 1 < b.length; i += 2) r += String.fromCharCode(b[i]! | (b[i + 1]! << 8));
		return r;
	}
	if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf)
		return new TextDecoder().decode(b.subarray(3));
	let r = "";
	for (let i = 0; i < b.length; i++) r += String.fromCharCode(b[i]!);
	return r;
};

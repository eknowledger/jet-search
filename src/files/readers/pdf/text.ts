/**
 * Content streams to text: the operator interpreter (text state, forms, marked content with ActualText), then layout
 * (runs to lines in the frame of the writing direction, right-to-left lines, vertical stacks, hyphenated breaks).
 * Bounded by operation, character, run and form counts and by the deadline.
 */
import { fontDecode, type Font, type PdfDoc } from "./doc";
import { decodeTextString } from "./encodings";
import { CC, Cmd, EOF, Lexer, Stream, type PdfDict, type PdfObj, type Tok } from "./lexer";

/** Scripts written without spaces between words. */
const NOSPACE_RE =
	/[\u0e00-\u0eff\u0f00-\u0fff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]/;
const SEA_MARK_SPACE =
	/([\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1\u0eb4-\u0ebc\u0ec8-\u0ecd\u102d-\u1030\u1032-\u1037\u1039\u103a\u103d\u103e\u17b7-\u17bd\u17c6-\u17d3]) +(?=[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff])/gu;
const ZW_ONLY = /^[\u200c\u200d]+$/;
/** A space glyph that does not move the pen: a stand-in until its line is cleaned (see `THAI_AM_CIRCLE`). */
const NO_WIDTH = "\u200b";
/**
 * Thai fonts draw sara am as its circle and sara aa; some map the circle to a space of no width. Between a consonant (and
 * its marks) and sara aa, such a space is the circle; anywhere else it stays a space.
 */
const THAI_AM_CIRCLE = /([\u0e01-\u0e2e][\u0e31\u0e34-\u0e3a\u0e47-\u0e4c]*)\u200b(?=\u0e32)/gu;
/**
 * Arabic marks in their spacing forms (shadda with fatha, a lone fatha): NFKC gives them a space before the mark, which
 * would cut the word; taken as the marks they are, they sit on their letter.
 */
const SPACING_HARAKA = /^[\ufc5e-\ufc63\ufe70\ufe72\ufe74\ufe76\ufe78\ufe7a\ufe7c\ufe7e]$/u;
/**
 * A glyph that stands for several right-to-left letters (a ligature: lam-alef, ya-ra). Its text is in reading order, but
 * a line's glyphs come in screen order and are turned around letter by letter, so it is put in screen order first.
 */
const RTL_LIG = /^[\u0590-\u065f\u066a-\u06ef\u06fa-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]{2,}$/u;

/** Word space in em: 0.12 for left-to-right text, 0.18 where right-to-left runs and their marks are involved. */
let GAP = 0.12;
let GAP_RTL = 0.18;
/**
 * Word space in em between two runs of a line whose producer writes its spaces as glyphs (OCR text layers), when the
 * first run ends without one and the two differ in font size (each word box gets its own size): pieces of one word, so
 * only a wide gap is a space.
 */
const GAP_SPACED = 0.25;
let CNT: Record<string, number> | null = null;
export const setLayout = (gap: number, counters: Record<string, number> | null): void => {
	GAP = gap;
	GAP_RTL = Math.max(gap, 0.18);
	CNT = counters;
};

export type Run = {
	s: string;
	x: number;
	y: number;
	w: number;
	fs: number;
	ph: boolean;
	ux: number;
	uy: number;
	tr?: number;
	rtl?: boolean;
};

export class PageText {
	legacyGlyphs = 0;
	guessed = 0;
	glyphs = 0;
	emptyGlyphs = 0;
	bytes = 0;
	ops = 0;
	forms = 0;
	runs: Run[] = [];
	chars = 0;
	imageCover = 0;
	pathOps = 0;
	images = 0;
	unsupportedChars = 0;
	fontsMissing = 0;
	truncated?: boolean;
	unsupportedFont?: boolean;
}

type Mat = number[];
type GState = {
	ctm: Mat;
	font: Font | null;
	fs: number;
	tc: number;
	tw: number;
	th: number;
	tl: number;
	rise: number;
	mode: number;
	spaceThresh: number;
};
export type InterpState = { gs: GState; stack: GState[]; pendingBreak: boolean };

export const DEFGS = (): GState => ({
	ctm: [1, 0, 0, 1, 0, 0],
	font: null,
	fs: 1,
	tc: 0,
	tw: 0,
	th: 1,
	tl: 0,
	rise: 0,
	mode: 0,
	spaceThresh: 180,
});

const matMul = (a: Mat, b: Mat): Mat => [
	a[0]! * b[0]! + a[1]! * b[2]!,
	a[0]! * b[1]! + a[1]! * b[3]!,
	a[2]! * b[0]! + a[3]! * b[2]!,
	a[2]! * b[1]! + a[3]! * b[3]!,
	a[4]! * b[0]! + a[5]! * b[2]! + b[4]!,
	a[4]! * b[1]! + a[5]! * b[3]! + b[5]!,
];

type ActualText = {
	text: string;
	any: boolean;
	x: number;
	y: number;
	/** How far before and after its first glyph's start the span's glyphs reach, along the line. */
	lo?: number;
	hi?: number;
	fs: number;
	ux: number;
	uy: number;
};

/**
 * Letter spacing written as gaps between single glyphs ("[(C) -150 (o) -150 (b)] TJ"): the gaps are the same all along, so
 * a space is a gap wider than them by a word space; the word-space threshold for such an array, or null for any other.
 */
const tracked = (arr: PdfObj[], font: Font): number | null => {
	if (arr.length < 7 || font.varLen) return null;
	const width = font.type0 ? font.codeBytes || 2 : 1;
	const gaps: number[] = [];
	let strs = 0;
	for (let i = 0; i < arr.length; i++) {
		const el = arr[i];
		if (typeof el === "number") {
			if (i > 0 && i < arr.length - 1 && typeof arr[i - 1] !== "number") gaps.push(-el);
			continue;
		}
		if (!(el instanceof Uint8Array) || el.length !== width) return null;
		strs++;
	}
	if (gaps.length < 3 || gaps.length < strs - 1) return null;
	gaps.sort((a, b) => a - b);
	const mid = gaps[gaps.length >> 1]!;
	return mid > 60 ? mid + 130 : null;
};

export const interpret = (
	doc: PdfDoc,
	data: Uint8Array,
	res: PdfDict,
	ctm0: Mat,
	pt: PageText,
	depth: number,
	st: InterpState,
): void => {
	if (depth > 8) return;
	const lx = new Lexer(data);
	const ops: Tok[] = [];
	let gs = st.gs;
	const stack = st.stack;
	const fontsRes = (doc.get(res && res.Font) || {}) as PdfDict;
	let tm: Mat = [1, 0, 0, 1, 0, 0],
		tlm = tm;
	let hidden = 0;
	const mcStack: { skip: number; own: boolean }[] = [];
	const glyphs: (string | number)[] = [];
	let guard = 0;
	let at: ActualText | null = null; // outermost open /ActualText span: its text replaces the glyph text of everything inside it
	const emit = (str: string, xPos: number, yPos: number, adv: number, fsDev: number, ux = 1, uy = 0): void => {
		pt.runs.push({ s: str, x: xPos, y: yPos, w: adv, fs: fsDev, ph: st.pendingBreak, ux, uy });
		st.pendingBreak = false;
		pt.chars += str.length;
	};
	const flushAt = (): void => {
		if (at && at.any && at.text) doc.cnt.actualText = (doc.cnt.actualText || 0) + 1;
		// ActualText is in reading order, glyphs come in screen order and right-to-left runs are turned around later: so
		// right-to-left ActualText is put in screen order first
		if (at && at.any && at.text) {
			const lo = at.lo ?? 0;
			emit(
				RTL_RE.test(at.text) ? bidiFix(at.text) : at.text,
				at.x + lo * at.ux,
				at.y + lo * at.uy,
				(at.hi ?? 0) - lo,
				at.fs,
				at.ux,
				at.uy,
			);
		}
		at = null;
	};
	const showString = (bytes: Uint8Array): { str: string; adv: number; trail: number } | undefined => {
		const F = gs.font;
		if (!F) return;
		glyphs.length = 0;
		const g0 = F.guessed || 0;
		fontDecode(F, bytes, glyphs);
		if (F.guessed) pt.guessed += F.guessed - g0;
		let str = "",
			adv = 0,
			trail = 0;
		const fs = gs.fs,
			th = gs.th;
		for (let i = 0; i < glyphs.length; i += 3) {
			const s = glyphs[i] as string,
				w = glyphs[i + 1] as number,
				code = glyphs[i + 2] as number;
			pt.glyphs++;
			if (F.legacyFont) pt.legacyGlyphs++;
			if (s === "") {
				pt.emptyGlyphs++;
				if (F.unsupported) pt.unsupportedChars++;
			}
			let a = (w / 1000) * fs + gs.tc;
			if (!F.type0 && code === 32) a += gs.tw;
			else if (F.type0 && code === 32 && F.codeBytes === 1) a += gs.tw;
			if (s === " " && Math.abs(a) < 0.01 * fs) str += NO_WIDTH;
			else if (s.length === 1 && SPACING_HARAKA.test(s)) str += s.normalize("NFKC").replace(/^ /, "");
			else str += s.length > 1 && !F.rtlScreenOrder && RTL_LIG.test(s) ? Array.from(s).reverse().join("") : s;
			const ad = F.vertical ? a : a * th;
			adv += ad;
			if (s === " ") trail += ad;
			else if (s !== "") trail = 0;
		}
		return { str, adv, trail };
	};
	const showOp = (arr: PdfObj[]): void => {
		const font = gs.font;
		if (hidden || !font) return;
		const m0 = matMul(tm, gs.ctm);
		const sx = Math.hypot(m0[0]!, m0[1]!),
			fsDev = gs.fs * sx;
		const th = gs.th;
		const vert = !!font.vertical;
		let ux = vert ? -m0[2]! : m0[0]!,
			uy = vert ? -m0[3]! : m0[1]!;
		const ul = Math.hypot(ux, uy);
		if (ul > 1e-9) {
			ux /= ul;
			uy /= ul;
		} else {
			ux = 1;
			uy = 0;
		}
		let curStr = "",
			startX = m0[4]!,
			startY = m0[5]!,
			trail = 0,
			pend = 0,
			visEnd: Mat | null = null;
		const thr = tracked(arr, font) ?? gs.spaceThresh;
		const flush = (): void => {
			// explicit space glyphs after Thai, Lao, Khmer or Burmese marks (some producers put one after each cluster)
			if (curStr.length > 2 && curStr.includes(" ")) curStr = curStr.replace(SEA_MARK_SPACE, "$1");
			if (!curStr) return;
			const mmEnd = visEnd || matMul(tm, gs.ctm);
			emit(curStr, startX, startY, (mmEnd[4]! - startX) * ux + (mmEnd[5]! - startY) * uy, fsDev, ux, uy);
			if (trail > 0 && curStr.endsWith(" "))
				pt.runs[pt.runs.length - 1]!.tr = Math.abs(trail * (vert ? Math.hypot(m0[2]!, m0[3]!) : sx));
		};
		for (const el of arr) {
			if (typeof el === "number") {
				// a jump back of more than an em inside right-to-left text: what follows is drawn to the left of what came
				// before (a word's halves drawn right half first), so it is a run of its own, put in place by the line
				if (el > 1000 && !vert && !at && curStr && RTL_RE.test(curStr)) {
					flush();
					curStr = "";
					visEnd = null;
					pend = 0;
				}
				const d = (-el / 1000) * gs.fs * (vert ? 1 : th); // advance along the writing axis, in text space
				pend += vert ? el : -el; // gaps add up until the next glyphs: a shift forward and back (mark positioning) is no space
				tm = vert ? matMul([1, 0, 0, 1, 0, d], tm) : matMul([1, 0, 0, 1, d, 0], tm);
				trail = 0;
				continue;
			}
			const r = showString(el as Uint8Array);
			if (!r) continue;
			if (curStr && pend > thr) curStr += " "; // a leading gap only shifts the run start (taken at its first glyph)
			pend = 0;
			if (!curStr) {
				const mm = matMul(tm, gs.ctm);
				startX = mm[4]!;
				startY = mm[5]!;
			}
			curStr += r.str;
			trail = r.trail;
			tm = vert ? matMul([1, 0, 0, 1, 0, r.adv], tm) : matMul([1, 0, 0, 1, r.adv, 0], tm);
			visEnd = matMul(tm, gs.ctm); // the run ends where its last glyph ends, whatever kerning number follows
		}
		if (at) {
			const mmEnd = visEnd || matMul(tm, gs.ctm);
			if (!at.any) {
				at.any = true;
				at.x = m0[4]!;
				at.y = m0[5]!;
				at.fs = fsDev;
				at.ux = ux;
				at.uy = uy;
			}
			// The span reaches from its nearest glyph start to its furthest glyph end along the line: a mark placed back
			// over its letter (browsers print a cluster's marks after the letter, moved back) does not pull its end in,
			// and a cluster drawn right to left (Nastaliq) still covers its leftmost glyph.
			const along = (x: number, y: number): number => (x - at!.x) * at!.ux + (y - at!.y) * at!.uy;
			const a0 = along(startX, startY);
			const a1 = along(mmEnd[4]!, mmEnd[5]!);
			at.lo = Math.min(at.lo ?? 0, a0, a1);
			at.hi = Math.max(at.hi ?? 0, a0, a1);
			return;
		}
		flush();
	};
	const num = (i: number): number => {
		const v = ops[i];
		return typeof v === "number" ? v : 0;
	};
	for (;;) {
		const t = lx.read();
		if (t === EOF) break;
		if (
			++guard > 5e6 ||
			++pt.ops > 6e6 ||
			pt.chars > 3e6 ||
			pt.runs.length > 1e6 ||
			(doc.opts.deadline && (guard & 4095) === 0 && performance.now() > doc.opts.deadline)
		) {
			pt.truncated = true;
			break;
		}
		if (!(t instanceof Cmd)) {
			ops.push(t);
			if (ops.length > 200) ops.shift();
			continue;
		}
		const c = t.c;
		switch (c) {
			case "q":
				stack.push(gs);
				gs = Object.assign({}, gs);
				break;
			case "Q":
				if (stack.length) gs = stack.pop()!;
				break;
			case "cm":
				gs.ctm = matMul([num(0), num(1), num(2), num(3), num(4), num(5)], gs.ctm);
				break;
			case "BT":
				tm = [1, 0, 0, 1, 0, 0];
				tlm = tm;
				break;
			case "ET":
				break;
			case "Tf": {
				const nm = ops[0];
				gs.fs = num(1);
				const fr = typeof nm === "string" ? fontsRes[nm.slice(1)] : null;
				gs.font = fr !== undefined && fr !== null ? doc.loadFont(fr) : null;
				if (!gs.font) pt.fontsMissing++;
				else if (gs.font.unsupported) pt.unsupportedFont = true;
				gs.spaceThresh = doc.opts.thr || 130;
				break;
			}
			case "Tc":
				gs.tc = num(0);
				break;
			case "Tw":
				gs.tw = num(0);
				break;
			case "Tz":
				gs.th = num(0) / 100;
				break;
			case "TL":
				gs.tl = num(0);
				break;
			case "Ts":
				gs.rise = num(0);
				break;
			case "Tr":
				gs.mode = num(0);
				break;
			case "Td":
				tlm = matMul([1, 0, 0, 1, num(0), num(1)], tlm);
				tm = tlm;
				break;
			case "TD":
				gs.tl = -num(1);
				tlm = matMul([1, 0, 0, 1, num(0), num(1)], tlm);
				tm = tlm;
				break;
			case "Tm":
				tlm = [num(0), num(1), num(2), num(3), num(4), num(5)];
				tm = tlm;
				break;
			case "T*":
				tlm = matMul([1, 0, 0, 1, 0, -gs.tl], tlm);
				tm = tlm;
				break;
			case "Tj":
				if (ops[0] instanceof Uint8Array) showOp([ops[0]]);
				break;
			case "TJ":
				if (Array.isArray(ops[0])) showOp(ops[0]);
				break;
			case "'":
				tlm = matMul([1, 0, 0, 1, 0, -gs.tl], tlm);
				tm = tlm;
				if (ops[0] instanceof Uint8Array) showOp([ops[0]]);
				break;
			case '"':
				gs.tw = num(0);
				gs.tc = num(1);
				tlm = matMul([1, 0, 0, 1, 0, -gs.tl], tlm);
				tm = tlm;
				if (ops[2] instanceof Uint8Array) showOp([ops[2]]);
				break;
			case "Do": {
				const nm = ops[0];
				const xo = doc.get(res && res.XObject) as PdfDict;
				const x = xo && typeof nm === "string" ? doc.get(xo[nm.slice(1)]) : null;
				if (x instanceof Stream) {
					const sub = x.dict.Subtype;
					if (sub === "/Image") {
						pt.images++;
						const m = gs.ctm;
						const area = Math.abs(m[0]! * m[3]! - m[1]! * m[2]!);
						if (area > pt.imageCover) pt.imageCover = area;
					} else if (sub === "/Form" && !hidden && ++pt.forms < 3000) {
						const fm = doc.get(x.dict.Matrix);
						const ngs = Object.assign({}, gs);
						ngs.ctm =
							Array.isArray(fm) && fm.length === 6
								? matMul(fm.map((v) => doc.get(v)) as Mat, gs.ctm)
								: gs.ctm;
						const sub2: InterpState = { gs: ngs, stack: [], pendingBreak: st.pendingBreak };
						try {
							interpret(
								doc,
								doc.decodeCounted(x, pt),
								(doc.get(x.dict.Resources) || res) as PdfDict,
								ngs.ctm,
								pt,
								depth + 1,
								sub2,
							);
						} catch {
							/* a broken form does not stop the page */
						}
					}
				}
				break;
			}
			case "BI": {
				// skip an inline image: find ID, then EI
				const b = data;
				let p = lx.p;
				while (p < b.length && !(b[p] === 73 && b[p + 1] === 68 && CC[b[p + 2]!] === 1)) p++;
				p += 3;
				while (
					p + 2 < b.length &&
					!(
						b[p] === 69 &&
						b[p + 1] === 73 &&
						CC[b[p - 1]!] === 1 &&
						(p + 2 >= b.length || CC[b[p + 2]!] === 1)
					)
				)
					p++;
				lx.p = p + 2;
				pt.images++;
				break;
			}
			case "BMC":
				mcStack.push({ skip: 0, own: false });
				break;
			case "BDC": {
				let skip = 0;
				let props: PdfObj = ops[1] as PdfObj;
				if (typeof props === "string" && props[0] === "/") {
					const pr = doc.get(res && res.Properties) as PdfDict;
					props = pr ? doc.get(pr[props.slice(1)]) : null;
				}
				const d =
					props && typeof props === "object" && !Array.isArray(props) && !(props instanceof Uint8Array)
						? (props as PdfDict)
						: null;
				if (doc.opts.skipArtifacts && ops[0] === "/Artifact") {
					if (!d || d.Type === "/Pagination" || !d.Type) skip = 1;
				}
				let own = false;
				if (!at && d && d.ActualText !== undefined) {
					const t = doc.get(d.ActualText);
					if (t instanceof Uint8Array) {
						at = { text: decodeTextString(t), any: false, x: 0, y: 0, fs: 0, ux: 1, uy: 0 };
						own = true;
					}
				}
				mcStack.push({ skip, own });
				if (skip) hidden++;
				break;
			}
			case "EMC": {
				const m = mcStack.pop();
				if (m) {
					if (m.skip) hidden--;
					if (m.own) flushAt();
				}
				break;
			}
			case "m":
			case "l":
			case "c":
			case "v":
			case "y":
			case "h":
			case "re":
			case "S":
			case "s":
			case "f":
			case "F":
			case "f*":
			case "B":
			case "B*":
			case "b":
			case "b*":
				pt.pathOps++;
				break;
			default:
				break;
		}
		ops.length = 0;
	}
	flushAt();
	st.gs = gs;
};

// ---- text clean-up: NFKC (ligatures, Kangxi radicals, presentation forms, fullwidth), soft hyphen, bidi ----
// eslint-disable-next-line no-control-regex -- C0 controls are what this looks for
const NEEDS_NORM = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u00a0-\uffff]/;
/** Right-to-left letters and marks; Arabic-Indic digits read left to right and are left out. */
const RTL_RE = /[\u0590-\u065f\u066a-\u06ef\u06fa-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const LTRCH = /[\p{L}\p{N}]/u;
/** A run made only of non-spacing marks belongs to the letter it sits on, whatever advance the font gives it. */
const MARK0 = /^\p{Mn}+$/u;

/** A visual-order right-to-left line to logical order: reverse right-to-left runs, keep digits and Latin words. */
const bidiFix = (line: string): string => {
	const ch = Array.from(line);
	const isR = (c: string): boolean => RTL_RE.test(c);
	let firstStrong: string | null = null;
	for (const c of ch) {
		if (isR(c)) {
			firstStrong = "R";
			break;
		}
		if (LTRCH.test(c) && !/\p{N}/u.test(c)) {
			firstStrong = "L";
			break;
		}
	}
	const toks: { t: string; s: string }[] = [];
	let i = 0;
	while (i < ch.length) {
		const c = ch[i]!;
		if (isR(c)) {
			let j = i;
			while (j < ch.length && isR(ch[j]!)) j++;
			toks.push({ t: "R", s: ch.slice(i, j).reverse().join("") });
			i = j;
		} else if (LTRCH.test(c)) {
			let j = i;
			while (
				j < ch.length &&
				!isR(ch[j]!) &&
				(LTRCH.test(ch[j]!) ||
					((ch[j] === "." || ch[j] === "," || ch[j] === "-" || ch[j] === "/" || ch[j] === ":") &&
						j + 1 < ch.length &&
						LTRCH.test(ch[j + 1]!) &&
						!isR(ch[j + 1]!)))
			)
				j++;
			toks.push({ t: "L", s: ch.slice(i, j).join("") });
			i = j;
		} else {
			toks.push({ t: "N", s: c });
			i++;
		}
	}
	if (firstStrong === "R")
		return toks
			.reverse()
			.map((t) => t.s)
			.join("");
	// base left to right: reverse each maximal run that starts and ends with an R token (neutrals and numbers between them included)
	const out: string[] = [];
	let k = 0;
	while (k < toks.length) {
		if (toks[k]!.t !== "R") {
			out.push(toks[k]!.s);
			k++;
			continue;
		}
		let e = k;
		for (let m = k; m < toks.length; m++) {
			if (toks[m]!.t === "R") e = m;
			else if (toks[m]!.t === "L" && !/^\p{N}/u.test(toks[m]!.s)) break;
		}
		out.push(
			...toks
				.slice(k, e + 1)
				.reverse()
				.map((t) => t.s),
		);
		k = e + 1;
	}
	return out.join("");
};

/** Indic scripts, Devanagari to Sinhala. */
const INDIC = /[\u0900-\u0dff]/u;
/** A glyph mapped to U+FFFD right after an Indic letter or sign: a glyph whose text the letter before already holds. */
const INDIC_LOST = /([\u0900-\u0dff])\ufffd/gu;
/** The same Indic sign twice: a vowel sign, virama or anusvara the font's map gives with its glyph and again on its own. */
const INDIC_TWICE = /([\u0900-\u0dff])\1+/gu;
/**
 * A space before a combining sign: the sign belongs to the letter before it. Not before a vowel sign written ahead of its
 * consonant (Devanagari ि, Malayalam െ): a text layer in screen order starts words with it.
 */
const SPACE_MARK =
	/([\p{L}\p{M}]) +(?=(?![\u093f\u09bf\u09c7\u09c8\u0a3f\u0abf\u0b47\u0b48\u0bc6-\u0bc8\u0d46-\u0d48\u0dd9-\u0ddb\u1031])\p{M})/gu;

/**
 * Indic text as some text layers give it: fonts whose map was made from the first cluster each glyph met give a vowel sign
 * with its consonant and again with its own glyph ("ताा"), a pre-base sign as U+FFFD, and letter-spaced lines put a space
 * before a sign. A sign doubled is never written, nor one after a space.
 */
const cleanIndic = (s: string): string =>
	s
		.replace(INDIC_LOST, "$1")
		.replace(INDIC_TWICE, (m, c: string) => (/\p{M}/u.test(c) ? c : m))
		.replace(SPACE_MARK, "$1");

const cleanStr = (s: string, done: boolean | undefined): string => {
	if (!NEEDS_NORM.test(s)) return s;
	// eslint-disable-next-line no-control-regex -- C0 controls become spaces
	s = s.replace(/\u00ad/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " "); // soft hyphens and C0 controls carry no text
	if (!done && RTL_RE.test(s)) s = bidiFix(s);
	if (s.includes(NO_WIDTH)) s = s.replace(THAI_AM_CIRCLE, "$1\u0e4d").replaceAll(NO_WIDTH, " ");
	if (INDIC.test(s)) s = cleanIndic(s);
	// NFKC takes Thai and Lao sara am apart into a circle and sara aa: put together again
	return s
		.normalize("NFKC")
		.replace(/\u0e4d\u0e32/g, "\u0e33")
		.replace(/\u0ecd\u0eb2/g, "\u0eb3");
};

// ---------- layout: runs to lines to text ----------
type Seg = { s: string; u: number; w: number; sp: boolean; rtl: boolean };
export type Line = {
	text: string;
	x: number;
	y: number;
	x1: number;
	fs: number;
	ux: number;
	uy: number;
	segs?: Seg[] | null;
	hasRtl?: boolean;
	u0?: number;
	u1?: number;
	reordered?: boolean;
	rtlDone?: boolean;
	/** Runs of the line that end with an explicit space glyph. */
	spRuns?: number;
};

// A run drawn after the end of its line but placed inside it (a word whose first letters were written last): accept it into the
// line when it lies within the span of the line and does not overlap what is already there (a doubled run, drawn for emphasis,
// starts its own line, which `mergeLate` then drops).
const insertRun = (L: Line, r: Run, u: number): boolean => {
	const segs = L.segs!;
	if (segs.length > 300) return false; // a line this long is not a line of text: stop scanning it (keeps the scan linear)
	const fs = Math.max(L.fs, r.fs, 1);
	if (u < L.u0! - fs * 0.3 || u > L.u1!) return false;
	for (const g of segs) {
		const tol = 0.3 * Math.min(fs, Math.max(g.w, 0.5), Math.max(r.w, 0.5));
		if (u < g.u + g.w - tol && u + r.w > g.u + tol) return false;
	}
	segs.push({ s: r.s, u, w: r.w, sp: false, rtl: false });
	L.reordered = true;
	if (CNT) CNT.reorderedRuns = (CNT.reorderedRuns || 0) + 1;
	if (u < L.u0!) L.u0 = u;
	return true;
};

const rebuildSorted = (L: Line): void => {
	const segs = L.segs!.slice().sort((a, b) => a.u - b.u);
	let out = "";
	let edge = -Infinity;
	for (let i = 0; i < segs.length; i++) {
		const g = segs[i]!;
		if (i) {
			const gap = g.u - edge;
			if (
				gap > Math.max(L.fs, 1) * GAP &&
				!out.endsWith(" ") &&
				!g.s.startsWith(" ") &&
				!out.endsWith("\u00ad") &&
				!MARK0.test(g.s)
			)
				out += " ";
		}
		out += g.s;
		if (g.u + g.w > edge) edge = g.u + g.w;
	}
	L.text = out;
	L.segs = segs;
};

// A line with right-to-left text: every run is drawn with its glyphs left to right, so each run is turned into logical order on
// its own, and when most letters are right-to-left the runs are ordered by position, right to left. This holds whether the
// producer wrote the words in visual order (left to right) or in logical order (one after the other towards the left).
const closeRtlLine = (L: Line): void => {
	let rl = 0,
		ll = 0;
	for (const ch of L.text) {
		if (RTL_RE.test(ch)) rl++;
		else if (LTRCH.test(ch)) ll++;
	}
	const segs = L.segs!;
	let out = "";
	if (rl >= ll && segs.length > 1) {
		// Runs in stream order left to right (visual order): the whole line is turned around as one piece.
		// Marks, spaces and zero-width runs are left out of the count; punctuation counts (a colon drawn after a word, to its
		// left, shows the runs come in reading order).
		let inc = 0,
			dec = 0,
			last: number | null = null;
		for (const g of segs) {
			if (g.w <= 0.01 || MARK0.test(g.s) || !g.s.trim()) continue;
			if (last !== null) {
				if (g.u >= last - 0.3) inc++;
				else dec++;
			}
			last = g.u;
		}
		if (dec <= 0.1 * (inc + dec)) return; // visual order: cleanStr reverses the line text
		if (CNT) CNT.rtlSorted = (CNT.rtlSorted || 0) + 1;
		const order = segs.slice().sort((a, b) => b.u - a.u);
		// numbers and Latin words inside the line read left to right: put each stretch of such runs back in ascending order
		const ltr = (g: Seg): boolean => !g.rtl && LTRCH.test(g.s);
		for (let i = 0; i < order.length;) {
			if (!ltr(order[i]!)) {
				i++;
				continue;
			}
			let j = i;
			while (j + 1 < order.length && ltr(order[j + 1]!)) j++;
			for (let a = i, b = j; a < b; a++, b--) {
				const t = order[a]!;
				order[a] = order[b]!;
				order[b] = t;
			}
			i = j + 1;
		}
		let edge = Infinity; // left edge reached so far (the next word in reading order ends before it)
		for (let i = 0; i < order.length; i++) {
			const g = order[i]!;
			const t = RTL_RE.test(g.s) ? bidiFix(g.s) : g.s;
			if (i && !out.endsWith(" ") && !t.startsWith(" ") && !MARK0.test(t)) {
				const gap = edge - (g.u + g.w);
				if (gap > Math.max(L.fs, 1) * GAP_RTL) out += " ";
			}
			out += t;
			if (g.u < edge) edge = g.u;
		}
	} else {
		// mostly left to right: the runs in stream order. Right-to-left runs that come left to right (screen order, often a
		// letter each) read backwards as one stretch; otherwise each run is turned on its own.
		let screen = 0,
			last: number | null = null;
		for (const g of segs) {
			if (!g.rtl || MARK0.test(g.s)) continue;
			if (last !== null) screen += g.u >= last - 0.3 ? 1 : -1;
			last = g.u;
		}
		for (const g of segs) {
			if (g.sp && out && !out.endsWith(" ") && !g.s.startsWith(" ")) out += " ";
			out += screen > 0 || !RTL_RE.test(g.s) ? g.s : bidiFix(g.s);
		}
		if (screen > 0) out = bidiFix(out);
	}
	L.text = out;
	L.rtlDone = true;
};

/** The result of looking for the line a late line belongs to: none, that line, or a copy of its text to drop. */
const COPY = "copy";

/** The line drawn earlier on the same baseline that a late line goes into: it lies inside it or touches it. */
const hostOf = (
	L: Line,
	rows: Map<number, Line[]>,
	key: number,
	budget: { left: number },
): Line | typeof COPY | null => {
	const segs = L.segs!;
	for (let k = key - 1; k <= key + 1; k++)
		for (const T of rows.get(k) ?? []) {
			if (T.ux !== L.ux || T.uy !== L.uy || T.hasRtl || T.segs!.length + segs.length > 300) continue;
			const fs = Math.max(T.fs, L.fs, 1);
			if (Math.min(T.fs, L.fs) < 0.75 * fs) continue;
			if (Math.abs(across(T) - across(L)) > 0.25 * fs) continue;
			if (L.u0! > T.u1! + fs || L.u1! < T.u0! - fs) continue;
			budget.left -= T.segs!.length * segs.length;
			if (budget.left < 0) return null;
			let under = "";
			for (const t of T.segs!)
				for (const g of segs) {
					const tol = 0.3 * Math.min(fs, Math.max(t.w, 0.5), Math.max(g.w, 0.5));
					if (g.u < t.u + t.w - tol && g.u + g.w > t.u + tol) {
						under += t.s;
						break;
					}
				}
			if (!under) return T;
			// drawn over the line's own text: a copy (bold made by printing twice) is dropped, anything else is not this line's
			const own = L.text.trim();
			budget.left -= under.length + own.length;
			if (budget.left < 0) return null;
			if (own && under.includes(own)) return COPY;
		}
	return null;
};

/** The lines kept per baseline as hosts for late lines (bounds the scan; a line of text has a few). */
const ROW_LINES = 16;
/** Run pairs and letters compared per page in looking for the lines late lines go into; past it, they stay as they are. */
const MERGE_BUDGET = 2e6;

/** Where a line sits across its writing direction (for upright text, its baseline's height). */
const across = (L: Line): number => L.y * L.ux - L.x * L.uy;

/**
 * Lines drawn after others on the baseline of an earlier line, inside it or right next to it (a bold word, a link, a list
 * bullet written in a pass of their own once the paragraph is done): each is put into that line in its place. An exact
 * copy over a line's own text is dropped. Right-to-left lines, and the lines on their baselines, are left as they are.
 */
const mergeLate = (lines: Line[]): Line[] => {
	if (lines.length < 2) return lines;
	const out: Line[] = [];
	const rows = new Map<number, Line[]>();
	// a baseline with right-to-left text: its Latin words and numbers come as lines of their own, ordered when the line closes
	const rtl = new Set<number>();
	const budget = { left: MERGE_BUDGET };
	for (const L of lines) if (L.hasRtl) rtl.add(Math.round(across(L) / 2));
	for (const L of lines) {
		const key = Math.round(across(L) / 2);
		const host =
			L.hasRtl || !L.segs || L.segs.length > 300 || rtl.has(key - 1) || rtl.has(key) || rtl.has(key + 1)
				? null
				: hostOf(L, rows, key, budget);
		if (host === COPY) {
			if (CNT) CNT.overprintDropped = (CNT.overprintDropped || 0) + 1;
			continue;
		}
		if (host) {
			host.segs!.push(...L.segs!);
			host.reordered = true;
			if (L.u0! < host.u0!) {
				host.u0 = L.u0;
				host.x = L.x;
			}
			if (L.u1! > host.u1!) {
				host.u1 = L.u1;
				host.x1 = L.x1;
			}
			if (CNT) CNT.lateLines = (CNT.lateLines || 0) + 1;
			continue;
		}
		out.push(L);
		const row = rows.get(key);
		if (!row) rows.set(key, [L]);
		else if (row.length < ROW_LINES) row.push(L); // a baseline holding this many lines is no line of text: not scanned further
	}
	return out;
};

/** Vertical text set with upright fonts arrives as one glyph per line, stacked in a column: join stacks of three or more. */
const CJK_ONE = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;
const mergeColumns = (lines: Line[]): Line[] => {
	const short = (l: Line): boolean => l.text.length <= 2 && CJK_ONE.test(l.text) && l.ux === 1 && l.uy === 0;
	const out: Line[] = [];
	let i = 0;
	while (i < lines.length) {
		const L = lines[i]!;
		if (short(L)) {
			let j = i;
			while (j + 1 < lines.length && short(lines[j + 1]!)) {
				const a = lines[j]!,
					b = lines[j + 1]!,
					fs = Math.max(a.fs, 1);
				const dy = a.y - b.y;
				if (Math.abs(b.x - a.x) <= fs * 0.9 && dy >= fs * 0.4 && dy <= fs * 2) j++;
				else break;
			}
			if (j - i >= 2) {
				const m: Line = { text: "", x: L.x, y: L.y, x1: L.x1, fs: L.fs, ux: 1, uy: 0 };
				for (let k = i; k <= j; k++) m.text += lines[k]!.text;
				out.push(m);
				i = j + 1;
				continue;
			}
		}
		out.push(L);
		i++;
	}
	return out;
};

export const layout = (pt: PageText, deadline: number): Line[] => {
	const runs = pt.runs;
	const lines: Line[] = [];
	let cur: Line | null = null;
	let prev: Run | null = null;
	let tick = 0;
	let pbEnd: number | null = null,
		spaced = false;
	let zw = "";
	// where in the line a run of marks drawn away from the text so far starts: marks sit over a letter that may come later
	// (right-to-left text drawn left to right), so a gap before them is judged at the next letter and its space put here
	let markAt = -1;
	for (const r of runs) {
		if (!r.s) continue;
		if (ZW_ONLY.test(r.s)) {
			// a joiner or non-joiner run has no glyph and an unreliable position: it only says the neighbours belong together
			zw = r.s;
			continue;
		}
		if (deadline && (++tick & 2047) === 0 && performance.now() > deadline) {
			pt.truncated = true;
			break;
		}
		let nl = false,
			sp = false,
			gapAt = 0;
		const rtl = RTL_RE.test(r.s);
		if (prev) {
			if (prev.ux * r.ux + prev.uy * r.uy < 0.97) nl = true; // another writing direction: another line
			else {
				// in the frame of the writing direction: u along the line, v across it (for upright text u = x, v = y)
				const dx = r.x - prev.x,
					dy = r.y - prev.y,
					tol = Math.max(prev.fs, r.fs, 1) * 0.5;
				if (Math.abs(-dx * r.uy + dy * r.ux) > tol) nl = true;
				else {
					const gap = dx * r.ux + dy * r.uy - prev.w;
					// spacing is judged against the last run that has width: marks do not move it
					const gapBase = pbEnd === null ? gap : r.x * r.ux + r.y * r.uy - pbEnd;
					gapAt = gapBase / (Math.max(prev.fs, 1) * (rtl || prev.rtl ? GAP_RTL : GAP));
					// right-to-left words placed one after the other towards the left stay on the line (sorted when the line closes)
					if (gap < -prev.fs * 1.5 && prev.w > 0) {
						if ((rtl || !LTRCH.test(r.s)) && cur && cur.hasRtl && dx * r.ux + dy * r.uy < 0) {
							/* right-to-left words (or the punctuation between them) placed towards the left: same line */
						} else if (
							cur &&
							cur.ux === r.ux &&
							cur.uy === r.uy &&
							!rtl &&
							!cur.hasRtl &&
							insertRun(cur, r, r.x * r.ux + r.y * r.uy)
						) {
							r.rtl = rtl;
							continue; // drawn later but belongs inside this line
						} else nl = true;
					} else if (
						gapBase >
							Math.max(prev.fs, 1) *
								(rtl || prev.rtl
									? GAP_RTL
									: cur &&
										  (cur.spRuns || 0) >= 2 &&
										  !prev.tr &&
										  Math.abs(prev.fs - r.fs) > 0.05 * Math.max(prev.fs, r.fs)
										? Math.max(GAP, GAP_SPACED)
										: GAP) &&
						!spaced &&
						!prev.s.endsWith("\u00ad") &&
						!r.s.startsWith("\u00ad")
					)
						sp = true;
				}
			}
		}
		if (nl && cur && !r.s.trim()) continue; // a blank run that would only open a line (a space after a jump back) carries nothing
		if (zw) {
			if (cur && !nl) {
				sp = false;
				cur.text += zw;
				const lg = cur.segs![cur.segs!.length - 1];
				if (lg) lg.s += zw;
			}
			zw = "";
		}
		const u = r.x * r.ux + r.y * r.uy;
		// an explicit space glyph at the end of a run (OCR text layers write one after every word or character) is no gap when the
		// next run starts right after the visible text
		if (
			cur &&
			!nl &&
			prev &&
			prev.tr &&
			cur.text.endsWith(" ") &&
			u - cur.u1! + prev.tr < Math.max(prev.fs, 1) * GAP &&
			NOSPACE_RE.test(cur.text.charAt(cur.text.length - 2)) &&
			NOSPACE_RE.test(r.s.charAt(0))
		) {
			cur.text = cur.text.slice(0, -1);
			const lg = cur.segs![cur.segs!.length - 1];
			if (lg && lg.s.endsWith(" ")) lg.s = lg.s.slice(0, -1);
		}
		const mark = MARK0.test(r.s);
		if (mark && sp && cur && !nl) {
			sp = false;
			if (markAt < 0) markAt = cur.text.length;
		} else if (!mark && cur && !nl && markAt >= 0) {
			// after marks drawn away from the text, a narrower gap is enough: the letter does not touch the text before
			if ((sp || gapAt > 0.4) && cur.text[markAt - 1] !== " " && !r.s.startsWith(" ")) {
				cur.text = cur.text.slice(0, markAt) + " " + cur.text.slice(markAt);
				sp = false;
			}
			markAt = -1;
		}
		if (!cur || nl) {
			markAt = -1;
			cur = {
				text: r.s,
				x: r.x,
				y: r.y,
				x1: r.x + r.w * r.ux,
				fs: r.fs,
				ux: r.ux,
				uy: r.uy,
				segs: [{ s: r.s, u, w: r.w, sp: false, rtl }],
				hasRtl: rtl,
				u0: u,
				u1: u + r.w,
				reordered: false,
				spRuns: r.tr ? 1 : 0,
			};
			lines.push(cur);
		} else {
			if (sp && !cur.text.endsWith(" ") && !r.s.startsWith(" ")) cur.text += " ";
			cur.text += r.s;
			cur.x1 = r.x + r.w * r.ux;
			cur.segs!.push({ s: r.s, u, w: r.w, sp, rtl });
			if (u + r.w > cur.u1!) cur.u1 = u + r.w;
			if (rtl) cur.hasRtl = true;
			if (r.tr) cur.spRuns = (cur.spRuns || 0) + 1;
		}
		if (!cur || nl) {
			spaced = false;
			pbEnd = null;
		}
		if (sp) spaced = true;
		if (!mark) {
			pbEnd = u + r.w;
			spaced = false;
		} else if (!rtl && pbEnd !== null && r.w > 0.05 * r.fs && u + r.w > pbEnd) pbEnd = u + r.w; // a mark the font gives a real advance (a spacing virama) moves the text end
		r.rtl = rtl;
		prev = r;
	}
	const merged = mergeLate(lines);
	for (const L of merged) {
		if (L.reordered) rebuildSorted(L);
		if (L.hasRtl) closeRtlLine(L);
		L.segs = null;
	}
	return mergeColumns(merged);
};

// A word broken at the end of a line ("ab-" / "sorption"): with `dehyphenate` the halves are joined in the text; otherwise the
// text keeps the line break and the joined words are returned in `joins` so the caller can index them next to the text.
const HY_LETTER = /[A-Za-z\u00c0-\u024f\u0400-\u04ff]/,
	HY_LOWER = /[a-z\u00e0-\u00ff\u0430-\u044f]/;
export const joinLines = (
	lines: Line[],
	opts: { dehyphenate?: boolean },
): { text: string; offs: number[]; joins: string[] } => {
	let out = "";
	const offs: number[] = [];
	const joins: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const t = cleanStr(lines[i]!.text, lines[i]!.rtlDone).replace(/\s+/g, " ").trim();
		if (!t) continue;
		offs.push(out.length);
		if (out && out.endsWith("-") && HY_LETTER.test(out.charAt(out.length - 2)) && HY_LOWER.test(t.charAt(0))) {
			if (opts.dehyphenate) {
				out = out.slice(0, -1) + t;
				continue;
			}
			if (joins.length < 200) {
				// bounded look-back and look-ahead: at most 64 letters either side
				const head = /([A-Za-z\u00c0-\u024f\u0400-\u04ff]{1,64})-$/.exec(out.slice(-65)),
					tail = /^[a-z\u00e0-\u00ff\u0430-\u044f]{1,64}/.exec(t.slice(0, 64));
				if (head && tail) joins.push(head[1]! + tail[0]);
			}
		}
		out += (out ? "\n" : "") + t;
	}
	return { text: out, offs, joins };
};

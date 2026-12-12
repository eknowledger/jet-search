/**
 * The document: cross-reference table (or a rebuild by scanning for objects), object streams, decryption, stream
 * decoding with byte budgets, the page tree and fonts.
 */
import type { CodeSpace, EncCMap, ToUnicodeMap } from "./cmap";
import { aes256Key, aesCbcDecrypt, md5, PAD, rc4 } from "./crypt";
import { ascii85, asciiHex, lzw, lzwHitCap, predictor, runLength } from "./filters";
import type { PdfFonts } from "./fonts";
import { inflate, inflateHitCap } from "./inflate";
import { CC, Cmd, EMPTY, EOF, Lexer, Ref, Stream, type PdfDict, type PdfObj, type Tok } from "./lexer";
import type { ByteSource } from "./source";

/** The font support, handed over by the text reader (fonts.ts); code that reads only images has none. */
let fonts: PdfFonts | null = null;
export const usePdfFonts = (f: PdfFonts): void => {
	fonts = f;
};
const kit = (): PdfFonts => {
	if (!fonts) throw new Error("PDF fonts are not loaded (import the text reader)");
	return fonts;
};

export type DocOptions = {
	/** Most bytes one Flate stream may inflate to. */
	maxStream: number;
	maxObjs: number;
	skipArtifacts: boolean;
	/** `performance.now()` value after which decoding stops; 0 = none. */
	deadline: number;
	/** Decoded content bytes per document and per page, repeats included. */
	maxDocBytes: number;
	maxPageBytes: number;
	maxCMapEntries: number;
	maxWidths: number;
	/** Take unmapped codes of Identity-H fonts as Unicode (what other readers do). */
	guessUnmapped: boolean;
	/** CMap entries (ToUnicode and encoding) the whole document may build; past it fonts get no map. */
	maxDocCMapEntries: number;
	/** Width entries (/W, /W2) the whole document may build. */
	maxDocWidths: number;
	/** Most bytes all stream decoding of the document may produce; past it every decode returns nothing. */
	maxTotalDecoded: number;
	/** Read by ranges: the smallest read, and the chunk of a whole-file scan (rebuild, endstream search). */
	rangeWindow: number;
	rangeChunk: number;
	/** Decoded streams kept for reuse, in bytes at most. */
	maxCacheBytes: number;
	/** Gap between TJ glyphs, in thousandths of an em, that counts as a space. */
	thr?: number;
};

type XrefEntry = { t: 0 } | { t: 1; o: number; g: unknown } | { t: 2; s: number; i: number };
type ObjStm = { data: Uint8Array; nums: number[]; offs: number[]; first: number };
type EncState = {
	method: string;
	strMethod: string;
	V: number;
	R: number;
	key: Uint8Array | null;
	ok: boolean;
	E: PdfDict;
	unsupported?: string;
};
export type PageRef = { dict: PdfDict; inh: PdfDict };

/** Code to text: a Map, or the font-program and character-collection lookup for CID fonts. */
export type UniLookup = { get(c: number): string | undefined; size: number };

export type Font = {
	type0: boolean;
	toUni: UniLookup | null;
	enc: string[] | null;
	widths: number[] | null;
	first: number;
	dw: number;
	w: Map<number, number> | null;
	missing: number;
	unsupported: boolean;
	spaces: CodeSpace[] | null;
	utf16: boolean;
	name: string;
	legacyFont?: boolean;
	guessAll?: boolean;
	vertical?: boolean;
	w1?: number;
	w2?: Map<number, number>;
	legacy?: TextDecoder;
	codeBytes?: number;
	cidIdentity?: boolean;
	guess?: boolean;
	ecm?: EncCMap;
	minCode?: number;
	varLen?: boolean;
	cidText?: UniLookup;
	std?: Map<number, number> | null;
	type3?: boolean;
	fm?: PdfObj;
	wscale?: number;
	guessed?: number;
	/**
	 * The font's ToUnicode gives its right-to-left ligatures in screen order (its lam-alef glyph maps to alef then lam),
	 * against the standard: such glyphs read right once their line is turned around, like single letters.
	 */
	rtlScreenOrder?: boolean;
	/**
	 * The script of nearly all the letters the font's ToUnicode maps (see `scriptOf`), when one has them: a glyph the map
	 * leaves out is then no letter of another script, whatever its code or the base encoding says.
	 */
	script?: number;
};

/** A letter's script, as a coarse number: 1 Latin, 2 Greek, 3 Cyrillic, 4 Hebrew, 5 Arabic, 6 Indic, 7 Thai and Lao, 8 CJK and Hangul; 0 other. */
export const scriptOf = (cp: number): number =>
	cp < 0x250
		? 1
		: cp >= 0x370 && cp < 0x400
			? 2
			: cp >= 0x400 && cp < 0x530
				? 3
				: (cp >= 0x590 && cp < 0x600) || (cp >= 0xfb1d && cp < 0xfb50)
					? 4
					: (cp >= 0x600 && cp < 0x780) ||
						  (cp >= 0x8a0 && cp < 0x900) ||
						  (cp >= 0xfb50 && cp < 0xfe00) ||
						  (cp >= 0xfe70 && cp < 0xff00)
						? 5
						: cp >= 0x900 && cp < 0xe00
							? 6
							: cp >= 0xe00 && cp < 0xf00
								? 7
								: (cp >= 0x2e80 && cp < 0xa000) ||
									  (cp >= 0xac00 && cp < 0xd7b0) ||
									  (cp >= 0xf900 && cp < 0xfb00)
									? 8
									: 0;

const LETTER = /[\p{L}\p{M}]/u;

/** The script of at least 9 in 10 of a map's letters (and at least 2 of them, 10 for Latin), or undefined. */
const mapScript = (map: Map<number | string, string | [number, number]>): number | undefined => {
	const n = new Map<number, number>();
	let all = 0;
	for (const v of map.values()) {
		if (typeof v !== "string" || !v || !LETTER.test(v)) continue;
		const sc = scriptOf(v.codePointAt(0)!);
		n.set(sc, (n.get(sc) || 0) + 1);
		all++;
	}
	// a few letters are enough for a script of its own; Latin entries (ligatures) in a map of other glyphs, not
	for (const [sc, k] of n) if (sc && k >= (sc === 1 ? 10 : 2) && k >= 0.9 * all) return sc;
	return undefined;
};

/** A guessed glyph text that is a letter of a script the font's map does not have: no text. */
const foreign = (F: Font, s: string): boolean =>
	F.script !== undefined && LETTER.test(s) && scriptOf(s.codePointAt(0)!) !== F.script;

/** A lam-alef ligature's text as a font in screen order writes it: an alef form, then lam. */
const ALEF_LAM = /^[\u0622\u0623\u0625\u0627]\u0644$/u;
const LAM_ALEF = /^\u0644[\u0622\u0623\u0625\u0627]$/u;

/** Whether a ToUnicode map writes lam-alef backwards (alef, lam) and never forwards. */
const screenOrder = (map: Map<number | string, string | [number, number]>): boolean => {
	let back = false;
	for (const v of map.values()) {
		if (typeof v !== "string" || v.length !== 2) continue;
		if (LAM_ALEF.test(v)) return false;
		if (ALEF_LAM.test(v)) back = true;
	}
	return back;
};

/** A message from anything thrown, as the reader reports it. */
export const errText = (e: unknown): string => {
	const m: unknown = (e && (e as { message?: unknown }).message) || e;
	return String(m);
};

/**
 * Decoded streams kept for reuse (fonts, CMaps, drawings), at most; a stream is kept from its second use, and
 * the one used least recently goes first. Measured on 655 PDFs of a test vault, the most any file kept was
 * 5.5 MB when every stream was kept; a page's own drawing is no longer kept at all, so 32 MB holds what is
 * drawn again (three drawings of 7 MB on every page of a file).
 */
export const DEC_CACHE_BYTES = 32 << 20;

const DEFAULTS: DocOptions = {
	maxStream: 1 << 27,
	maxObjs: 1e6,
	skipArtifacts: false,
	deadline: 0,
	maxDocBytes: 2 ** 31,
	maxPageBytes: 1 << 27,
	maxCMapEntries: 2e6,
	maxWidths: 131072,
	guessUnmapped: true,
	maxTotalDecoded: Infinity,
	maxDocCMapEntries: 8e6,
	maxDocWidths: 8e6,
	// Measured on PDFs of 8 to 200 MB read by ranges: windows of 256 KB fetched up to twice the file (a page's
	// window ran on into the pictures after it, once for the page tree and again for the page); 16 KB windows
	// fetch it about once, with the same time.
	rangeWindow: 1 << 14,
	rangeChunk: 1 << 22,
	maxCacheBytes: DEC_CACHE_BYTES,
};

/** Thrown inside a parse that ran into the end of its window (files read by ranges): retried on a longer window. */
const NEED_MORE = new Error("window too short");

export class PdfDoc {
	opts: DocOptions;
	cnt: Record<string, number> = {};
	/** Decoded streams by number and place in the file (see `decode`), the one used least recently first. */
	decCache = new Map<string, Uint8Array>();
	encCache = new Map<number, EncCMap>();
	decCacheBytes = 0;
	/** Streams decoded once and not kept: kept when decoded again. */
	private decodedOnce = new Set<string>();
	/** The last decode's chain was stopped by the decoding budget (its result is not kept). */
	private cutByBudget = false;
	/** Streams whose free decode (the one that put them in the cache) is spent. */
	private admitted = new Set<string>();
	pageBytesTotal = 0;
	decodedTotal = 0;
	/** ToUnicode CMaps by stream object number: a CMap shared by fonts, or met again after the font cache is cleared, is parsed once. */
	uniCache = new Map<number, { map: ToUnicodeMap; spaces: CodeSpace[] } | null>();
	cmapLeft: number;
	widthsLeft: number;
	/** Offsets of every "endstream" in the file, found on first need. */
	private endstreams: number[] | null = null;
	limited: string | null = null;
	/** The file, when it is in memory (else empty). */
	b: Uint8Array;
	/** The file read by ranges, when it is not in memory. */
	src: ByteSource | null;
	size: number;
	private wins: [Uint8Array, number][] = [];
	xref = new Map<number, XrefEntry>();
	cache = new Map<number, PdfObj>();
	objstm = new Map<number, ObjStm>();
	fonts = new Map<number, Font>();
	trailer: PdfDict | null = null;
	warn: string[] = [];
	enc: EncState | null = null;
	rebuilt = false;
	hdr = 0;
	pages: PageRef[] | null = null;
	encObjNum?: number;
	fontErrors?: number;
	fontErr1?: string;

	constructor(bytes: Uint8Array | ByteSource, opts: Partial<DocOptions> = {}) {
		this.opts = Object.assign({}, DEFAULTS, opts);
		this.cmapLeft = this.opts.maxDocCMapEntries;
		this.widthsLeft = this.opts.maxDocWidths;
		if (bytes instanceof Uint8Array) {
			this.b = bytes;
			this.src = null;
			this.size = bytes.length;
		} else {
			this.b = EMPTY;
			this.src = bytes;
			this.size = bytes.size;
		}
		const [head] = this.win(0, 1024);
		for (let i = 0; i + 4 < Math.min(head.length, 1024); i++)
			if (head[i] === 37 && head[i + 1] === 80 && head[i + 2] === 68 && head[i + 3] === 70) {
				this.hdr = i;
				break;
			}
		try {
			this.loadXref();
		} catch (e) {
			this.warn.push("xref:" + errText(e));
		}
		try {
			this.setupEncryption();
		} catch (e) {
			this.warn.push("enc:" + errText(e));
		}
		if (!this.trailer || !this.trailer.Root || !this.root()) {
			this.rebuild();
			this.enc = null;
			try {
				this.setupEncryption();
			} catch (e) {
				this.warn.push("enc:" + errText(e));
			}
		}
		this.pages = null;
	}

	/**
	 * Bytes from `p` on (at least `n` when the file has them) as [buffer, file offset of buffer[0]]. In memory it is the
	 * whole file; read by ranges, a window from a small cache of recent reads.
	 */
	private win(p: number, n: number): [Uint8Array, number] {
		if (!this.src) return [this.b, 0];
		const start = Math.max(0, Math.min(p, this.size)),
			end = Math.min(this.size, start + n);
		for (const w of this.wins) if (w[1] <= start && w[1] + w[0].length >= end) return w;
		const len = Math.min(this.size - start, Math.max(n, this.opts.rangeWindow));
		const w: [Uint8Array, number] = [this.src.read(start, len), start];
		// keep a few recent windows of normal size (objects are often read near each other); a grown one is used once
		if (len <= 1 << 20) {
			this.wins.unshift(w);
			if (this.wins.length > 8) this.wins.pop();
		}
		return w;
	}

	/**
	 * Runs a parse on a window from `p`. Read by ranges, a parse that throws or reports that it ran into the end of its
	 * window is run again on a window four times as long, up to the end of the file. In memory it runs once.
	 */
	private parseAt<T>(p: number, fn: (b: Uint8Array, base: number, whole: boolean) => [T, boolean]): T {
		for (let n = Math.min(1 << 14, this.opts.rangeWindow); ; n *= 4) {
			const [b, base] = this.win(p, n);
			const whole = !this.src || base + b.length >= this.size;
			let r: [T, boolean];
			try {
				r = fn(b, base, whole);
			} catch (e) {
				if (e === NEED_MORE && !whole) continue;
				throw e;
			}
			if (whole || !r[1]) return r[0];
		}
	}

	root(): PdfDict | null {
		try {
			const r = this.get((this.trailer as PdfDict).Root) as PdfDict;
			return r && this.get(r.Pages) ? r : null;
		} catch {
			return null;
		}
	}

	loadXref(): void {
		const [b, base] = this.win(Math.max(0, this.size - 2048), 2048);
		const n = base + b.length;
		let s = -1;
		const tailStart = Math.max(0, n - 2048) - base;
		for (let i = n - base - 9; i >= tailStart; i--)
			if (
				b[i] === 115 &&
				b[i + 1] === 116 &&
				b[i + 2] === 97 &&
				b[i + 3] === 114 &&
				b[i + 4] === 116 &&
				b[i + 5] === 120 &&
				b[i + 6] === 114
			) {
				s = i;
				break;
			}
		if (s < 0) throw new Error("no startxref");
		const lx = new Lexer(b, s + 9);
		let off = lx.read();
		if (typeof off !== "number") throw new Error("bad startxref");
		const seen = new Set<unknown>();
		const queue: unknown[] = [off];
		while (queue.length) {
			off = queue.shift() as number;
			if (seen.has(off) || seen.size > 200) continue;
			seen.add(off);
			const tr = this.readXrefAt(off + this.hdr);
			if (!this.trailer) this.trailer = tr;
			if (tr.XRefStm) queue.unshift(tr.XRefStm);
			if (typeof tr.Prev === "number") queue.push(tr.Prev);
		}
	}

	readXrefAt(p: number): PdfDict {
		const table = this.parseAt(p, (b, base, whole): [PdfDict | null, boolean] => {
			const lx = new Lexer(b, p - base);
			// read by ranges, a parse that fails at the end of its window needs a longer window, not an error
			const bad = (m: string): Error => (!whole && lx.p >= b.length ? NEED_MORE : new Error(m));
			lx.ws();
			if (b[lx.p] !== 120) return [null, lx.p >= b.length];
			// "xref"
			lx.read();
			for (;;) {
				const a = lx.read();
				if (a instanceof Cmd && a.c === "trailer") break;
				if (typeof a !== "number") throw bad("bad xref");
				const cnt = lx.read();
				if (typeof cnt !== "number") throw bad("bad xref count");
				for (let i = 0; i < cnt; i++) {
					const o = lx.read(),
						g = lx.read(),
						t = lx.read();
					if (typeof o !== "number" || !(t instanceof Cmd)) throw bad("bad xref entry");
					if (t.c === "n" && !this.xref.has(a + i)) this.xref.set(a + i, { t: 1, o: o + this.hdr, g });
					else if (t.c === "f" && !this.xref.has(a + i)) this.xref.set(a + i, { t: 0 });
				}
			}
			const tr = lx.read();
			if (!tr || typeof tr !== "object") throw bad("bad trailer");
			return [tr as PdfDict, lx.p >= b.length];
		});
		if (table) return table;
		const obj = this.readIndirectAt(p, true);
		if (!(obj instanceof Stream)) throw new Error("xref stream expected");
		const d = obj.dict;
		const data = this.decode(obj);
		const W = d.W as number[];
		const idx = (d.Index || [0, d.Size]) as number[];
		let q = 0;
		const w0 = W[0]!,
			w1 = W[1]!,
			w2 = W[2]!,
			rl = w0 + w1 + w2;
		const rd = (n: number): number => {
			let v = 0;
			for (let i = 0; i < n; i++) v = v * 256 + data[q++]!;
			return v;
		};
		for (let k = 0; k + 1 < idx.length; k += 2)
			for (let i = 0; i < idx[k + 1]! && q + rl <= data.length; i++) {
				const t = w0 ? rd(w0) : 1,
					f2 = rd(w1),
					f3 = rd(w2),
					n = idx[k]! + i;
				if (this.xref.has(n)) continue;
				if (t === 1) this.xref.set(n, { t: 1, o: f2 + this.hdr, g: f3 });
				else if (t === 2) this.xref.set(n, { t: 2, s: f2, i: f3 });
				else this.xref.set(n, { t: 0 });
			}
		return d;
	}

	/**
	 * The file in chunks for a scan: [buffer, file offset of buffer[0], first and end index to look at]. Each buffer
	 * starts `back` bytes before its part and runs `ahead` bytes past it, so a match across a chunk edge is still seen
	 * once. In memory it is one chunk: the whole file.
	 */
	private *chunks(back: number, ahead: number, reverse = false): Generator<[Uint8Array, number, number, number]> {
		if (!this.src) {
			yield [this.b, 0, 0, this.b.length];
			return;
		}
		const CH = this.opts.rangeChunk;
		const count = Math.ceil(this.size / CH);
		for (let k = 0; k < count; k++) {
			const c = (reverse ? count - 1 - k : k) * CH;
			const from = Math.max(0, c - back);
			const b = this.src.read(from, Math.min(this.size, c + CH + ahead) - from);
			yield [b, from, c - from, Math.min(this.size, c + CH) - from];
		}
	}

	/** No usable cross-reference table: find every "N G obj" in the file, then the trailer or the catalog. */
	rebuild(): void {
		this.rebuilt = true;
		this.xref.clear();
		this.cache.clear();
		this.objstm.clear();
		this.clearDecoded();
		this.trailer = null;
		const n = this.size;
		const found: [number, number, number][] = [];
		const dl = this.opts.deadline;
		const late = (): boolean => {
			if (!dl || performance.now() <= dl) return false;
			this.limited = this.limited || "time";
			return true;
		};
		let stop = false;
		for (const [b, base, from, to] of this.chunks(256, 4)) {
			for (let i = from; i < to && base + i + 3 < n; i++) {
				if (((base + i) & 0xfffff) === 0 && late()) {
					stop = true;
					break;
				}
				if (
					b[i] === 111 &&
					b[i + 1] === 98 &&
					b[i + 2] === 106 &&
					(base + i + 3 >= n || CC[b[i + 3]!] !== 0 || b[i + 3] === 60 || b[i + 3] === 91) &&
					base + i > 4 &&
					CC[b[i - 1]!] === 1
				) {
					let p = i - 1;
					while (p >= 0 && CC[b[p]!] === 1) p--;
					const e2 = p;
					while (p >= 0 && b[p]! >= 48 && b[p]! <= 57) p--;
					if (p === e2) continue;
					const g = +String.fromCharCode(...b.subarray(p + 1, e2 + 1));
					while (p >= 0 && CC[b[p]!] === 1) p--;
					const e1 = p;
					while (p >= 0 && b[p]! >= 48 && b[p]! <= 57) p--;
					if (p === e1) continue;
					const num = +String.fromCharCode(...b.subarray(p + 1, e1 + 1));
					found.push([num, g, base + p + 1]);
				}
			}
			if (stop) break;
		}
		for (const [num, g, off] of found) this.xref.set(num, { t: 1, o: off, g }); // later definitions win
		let trailer: PdfDict | null = null;
		stop = false;
		for (const [b, base, from, to] of this.chunks(0, 8, true)) {
			for (let i = Math.min(to, n - 8 - base + 1) - 1; i >= from; i--)
				if (((base + i) & 0xfffff) === 0 && late()) {
					stop = true;
					break;
				} else if (
					b[i] === 116 &&
					b[i + 1] === 114 &&
					b[i + 2] === 97 &&
					b[i + 3] === 105 &&
					b[i + 4] === 108 &&
					b[i + 5] === 101 &&
					b[i + 6] === 114
				) {
					if (late()) {
						stop = true;
						break;
					}
					try {
						const at = base + i + 7;
						const t = this.parseAt(at, (w, wb): [PdfDict, boolean] => {
							const lx = new Lexer(w, at - wb);
							const v = lx.read() as PdfDict;
							return [v, lx.p >= w.length];
						});
						if (t && t.Root) {
							trailer = t;
							stop = true;
							break;
						}
					} catch {
						/* not a trailer */
					}
				}
			if (stop) break;
		}
		// cross-reference streams and object streams
		let seenObjs = 0;
		for (const [num, e] of Array.from(this.xref)) {
			if ((++seenObjs & 63) === 0 && late()) break;
			if (e.t !== 1) continue;
			let o: PdfObj;
			try {
				o = this.readIndirectAt(e.o, false);
			} catch {
				continue;
			}
			if (o instanceof Stream) {
				const ty = o.dict.Type;
				if (ty === "/XRef" && !trailer && o.dict.Root) trailer = o.dict;
				else if (ty === "/ObjStm") {
					try {
						const st = this.loadObjStm(num);
						for (let i = 0; i < st.nums.length; i++)
							if (!this.xref.has(st.nums[i]!) || this.xref.get(st.nums[i]!)!.t !== 1)
								this.xref.set(st.nums[i]!, { t: 2, s: num, i });
					} catch {
						/* unreadable object stream */
					}
				}
			}
		}
		if (!trailer)
			for (const [num] of this.xref) {
				if ((++seenObjs & 63) === 0 && late()) break;
				let o: PdfObj;
				try {
					o = this.get(new Ref(num, 0));
				} catch {
					continue;
				}
				if (o && !(o instanceof Stream) && (o as PdfDict).Type === "/Catalog") {
					trailer = { Root: new Ref(num, 0) };
					break;
				}
			}
		this.trailer = trailer || {};
		this.cache.clear();
		this.warn.push("rebuilt-xref");
	}

	readIndirectAt(p: number, noDecrypt: boolean): PdfObj {
		const [n, g, o, s] = this.parseAt(p, (b, base, whole): [[number, unknown, Tok, number], boolean] => {
			const lx = new Lexer(b, p - base);
			const n = lx.read(),
				g = lx.read(),
				kw = lx.read();
			if (typeof n !== "number" || !(kw instanceof Cmd) || kw.c !== "obj")
				throw !whole && lx.p >= b.length ? NEED_MORE : new Error("bad obj at " + p);
			const o = lx.read();
			let s = -1;
			if (
				o &&
				typeof o === "object" &&
				!(o instanceof Cmd) &&
				!(o instanceof Uint8Array) &&
				!Array.isArray(o) &&
				!(o instanceof Ref)
			) {
				lx.ws();
				if (
					b[lx.p] === 115 &&
					b[lx.p + 1] === 116 &&
					b[lx.p + 2] === 114 &&
					b[lx.p + 3] === 101 &&
					b[lx.p + 4] === 97 &&
					b[lx.p + 5] === 109
				) {
					s = lx.p + 6;
					if (b[s] === 13) s++;
					if (b[s] === 10) s++;
					s += base;
				}
			}
			return [[n, g, o, s], lx.p + 8 > b.length];
		});
		if (s >= 0) {
			const od = o as PdfDict;
			let len = od.Length;
			if (len instanceof Ref) {
				try {
					len = this.get(len);
				} catch {
					len = -1;
				}
			}
			let e = -1;
			if (typeof len === "number" && len >= 0 && s + len <= this.size) {
				// check that endstream follows
				const [b, base] = this.win(s + len, 1024);
				const l2 = new Lexer(b, s + len - base);
				l2.ws();
				if (b[l2.p] === 101 && b[l2.p + 1] === 110 && b[l2.p + 2] === 100 && b[l2.p + 3] === 115) e = s + len;
			}
			if (e < 0) e = this.findEndstream(s);
			return this.src
				? new Stream(od, null, n, g as number, this.src, s, Math.max(s, e))
				: new Stream(od, this.b.subarray(s, e), n, g as number, undefined, s, Math.max(s, e));
		}
		if (!noDecrypt && this.enc && o != null) return this.decryptObj(o as PdfObj, n, g as number);
		return o as PdfObj;
	}

	/** Where the stream that starts at `s` ends: before the first "endstream" at or after `s` and its line end. */
	findEndstream(s: number): number {
		const a = this.endstreams || (this.endstreams = this.scanEndstreams());
		let lo = 0,
			hi = a.length;
		while (lo < hi) {
			const m = (lo + hi) >> 1;
			if (a[m]! < s) lo = m + 1;
			else hi = m;
		}
		if (lo >= a.length) return this.size;
		let e = a[lo]!;
		const [b, base] = this.win(Math.max(0, e - 2), 2);
		if (b[e - 1 - base] === 10) e--;
		if (b[e - 1 - base] === 13) e--;
		return e;
	}

	/** Every "endstream" in the file, in order, in one pass (so a file of streams without a valid length stays linear). */
	private scanEndstreams(): number[] {
		const pat = [101, 110, 100, 115, 116, 114, 101, 97, 109];
		const out: number[] = [];
		const dl = this.opts.deadline;
		for (const [b, base, from, to] of this.chunks(0, 9)) {
			outer: for (let i = from; i < to && i + 9 <= b.length; i++) {
				if (((base + i) & 0xfffff) === 0 && dl && performance.now() > dl) {
					this.limited = this.limited || "time";
					return out;
				}
				if (b[i] !== 101) continue;
				for (let k = 1; k < 9; k++) if (b[i + k] !== pat[k]) continue outer;
				out.push(base + i);
				i += 8;
			}
		}
		return out;
	}

	loadObjStm(num: number): ObjStm {
		let st = this.objstm.get(num);
		if (st) return st;
		const s = this.get(new Ref(num, 0));
		if (!(s instanceof Stream)) throw new Error("objstm");
		const data = this.decode(s);
		const N = s.dict.N as number,
			first = s.dict.First as number;
		const lx = new Lexer(data);
		const nums: number[] = [],
			offs: number[] = [];
		for (let i = 0; i < N; i++) {
			const a = lx.read(),
				c = lx.read();
			if (typeof a !== "number" || typeof c !== "number") break;
			nums.push(a);
			offs.push(c);
		}
		st = { data, nums, offs, first };
		this.objstm.set(num, st);
		if (this.objstm.size > 8) this.objstm.delete(this.objstm.keys().next().value!);
		return st;
	}

	/** Resolves references (at most 20 deep). */
	get(o: PdfObj): PdfObj {
		let n = 0;
		while (o instanceof Ref) {
			if (++n > 20) return null;
			const c = this.cache.get(o.n);
			if (c !== undefined) {
				o = c;
				continue;
			}
			const e = this.xref.get(o.n);
			let v: PdfObj = null;
			if (e && e.t === 1) {
				try {
					v = this.readIndirectAt(e.o, false);
				} catch {
					v = null;
				}
			} else if (e && e.t === 2) {
				try {
					const st = this.loadObjStm(e.s);
					let i = e.i;
					if (st.nums[i] !== o.n) i = st.nums.indexOf(o.n);
					if (i >= 0) {
						const lx = new Lexer(st.data, st.first + st.offs[i]!);
						const t = lx.read();
						v = t instanceof Cmd || t === EOF ? null : t;
					}
				} catch {
					v = null;
				}
			}
			if (this.cache.size > 20000) this.cache.clear();
			this.cache.set(o.n, v);
			o = v;
		}
		return o;
	}

	// -- encryption --
	setupEncryption(): void {
		const t = this.trailer;
		if (!t || !t.Encrypt) return;
		const E = this.get(t.Encrypt) as PdfDict;
		if (!E) return;
		const id0 = ((this.get(t.ID) || []) as PdfObj[])[0];
		const idb = id0 instanceof Uint8Array ? id0 : new Uint8Array(0);
		const V = (E.V as number) | 0,
			R = (E.R as number) | 0;
		let keyLen = ((E.Length as number) || 40) / 8;
		const cfmMethod = (cfm: PdfObj): string =>
			cfm === "/AESV2" ? "AES" : cfm === "/AESV3" ? "AES256" : cfm === "/V2" ? "RC4" : "None";
		let method = "RC4";
		if (V >= 4) {
			const cf = (this.get(E.CF) || {}) as PdfDict;
			const stmf = E.StmF ? (E.StmF as string).slice(1) : "Identity";
			const f = (this.get(cf[stmf]) || {}) as PdfDict;
			method = cfmMethod(f.CFM);
			if (V === 4) {
				const L = this.get(f.Length);
				keyLen = typeof L === "number" && L > 0 ? (L <= 32 ? L : L / 8) : 16;
			}
		}
		const O = E.O as Uint8Array,
			P = (E.P as number) | 0;
		let strMethod = method;
		if (V >= 4) {
			const cf = (this.get(E.CF) || {}) as PdfDict;
			const sf = E.StrF ? (E.StrF as string).slice(1) : "Identity";
			const f = (this.get(cf[sf]) || {}) as PdfDict;
			strMethod = cfmMethod(f.CFM);
		}
		const enc: EncState = { method, strMethod, V, R, key: null, ok: false, E };
		this.enc = enc;
		if (method === "None" && strMethod === "None") {
			enc.ok = true;
			this.cache.clear();
			this.clearDecoded();
			return;
		}
		if (E.Filter !== undefined && E.Filter !== "/Standard") {
			enc.unsupported = "handler " + (E.Filter as string);
			this.warn.push("encrypted-" + enc.unsupported);
			return;
		}
		if (R >= 5) {
			if (R > 6 || method !== "AES256") {
				enc.unsupported = "R" + R + "/" + method;
				this.warn.push("encrypted-" + enc.unsupported);
				return;
			}
			const fk = aes256Key(E, R);
			if (fk) {
				enc.key = fk;
				enc.ok = true;
				this.encObjNum = t.Encrypt instanceof Ref ? t.Encrypt.n : -1;
			} else this.warn.push("encrypted-needs-password");
			this.cache.clear();
			this.objstm.clear();
			this.clearDecoded();
			return;
		}
		const parts = [
			PAD,
			O.subarray(0, 32),
			Uint8Array.from([P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >> 24) & 255]),
			idb,
		];
		if (R >= 4 && E.EncryptMetadata === false) parts.push(Uint8Array.from([255, 255, 255, 255]));
		let tot = 0;
		for (const p of parts) tot += p.length;
		const buf = new Uint8Array(tot);
		let q = 0;
		for (const p of parts) {
			buf.set(p, q);
			q += p.length;
		}
		let h = md5(buf);
		if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, keyLen));
		const key = h.subarray(0, keyLen);
		// check against U (empty user password)
		let ok: boolean;
		const U = E.U as Uint8Array;
		if (R === 2) ok = rc4(key, PAD).every((v, i) => v === U[i]);
		else {
			const b2 = new Uint8Array(32 + idb.length);
			b2.set(PAD);
			b2.set(idb, 32);
			let x = md5(b2);
			x = rc4(key, x);
			for (let i = 1; i <= 19; i++) {
				const k2 = key.map((v) => v ^ i);
				x = rc4(k2, x);
			}
			ok = x.every((v, i) => v === U[i]);
		}
		enc.key = key;
		enc.ok = ok;
		this.encObjNum = t.Encrypt instanceof Ref ? t.Encrypt.n : -1;
		if (!ok) this.warn.push("encrypted-needs-password");
		this.cache.clear();
		this.objstm.clear();
		this.clearDecoded();
	}

	objKey(n: number, g: number, method: string): Uint8Array {
		const k = this.enc!.key!;
		if (method === "AES256") return k;
		const e = new Uint8Array(k.length + 5 + (method === "AES" ? 4 : 0));
		e.set(k);
		let p = k.length;
		e[p++] = n & 255;
		e[p++] = (n >> 8) & 255;
		e[p++] = (n >> 16) & 255;
		e[p++] = g & 255;
		e[p++] = (g >> 8) & 255;
		if (method === "AES") {
			e[p++] = 0x73;
			e[p++] = 0x41;
			e[p++] = 0x6c;
			e[p] = 0x54;
		}
		return md5(e).subarray(0, Math.min(k.length + 5, 16));
	}

	decryptBytes(data: Uint8Array, n: number, g: number, isString?: boolean): Uint8Array {
		if (!this.enc || !this.enc.ok) return data;
		const m = isString ? this.enc.strMethod : this.enc.method;
		if (m === "None") return data;
		const k = this.objKey(n, g, m);
		return m === "RC4" ? rc4(k, data) : data.length >= 32 ? aesCbcDecrypt(k, data) : new Uint8Array(0);
	}

	decryptObj(o: PdfObj, n: number, g: number): PdfObj {
		if (!this.enc!.ok || n === this.encObjNum) return o;
		const walk = (v: PdfObj, d: number): PdfObj => {
			if (v instanceof Uint8Array) return this.decryptBytes(v, n, g, true);
			if (d > 30) return v;
			if (Array.isArray(v)) return v.map((x) => walk(x, d + 1));
			if (v && typeof v === "object" && !(v instanceof Ref) && !(v instanceof Cmd)) {
				const dv = v as PdfDict;
				for (const k in dv) dv[k] = walk(dv[k], d + 1);
			}
			return v;
		};
		return walk(o, 0);
	}

	// -- stream decoding --
	/** Forgets every decoded stream (the objects are read again another way: rebuilt, or decrypted). */
	private clearDecoded(): void {
		this.decCache.clear();
		this.decCacheBytes = 0;
		this.decodedOnce.clear();
		this.admitted.clear();
	}

	/**
	 * Cached by the stream (its number and place in the file) from its second decode: a stream drawn or referenced
	 * again is decoded twice at most, one used once is never kept; stops at the deadline. With `keep` false (page
	 * content, used once) the result goes to `local` only, so it is freed with the page.
	 */
	decode(s: Stream, keep = true, local?: Map<string, Uint8Array>): Uint8Array {
		if (this.opts.deadline && performance.now() > this.opts.deadline) {
			this.limited = this.limited || "time";
			return EMPTY;
		}
		// By the stream itself, not its number alone: two streams can share a number (cross-reference streams
		// of earlier revisions, reached by their /Prev chain).
		const key = `${s.num}@${s.at}`;
		const c = this.decCache.get(key);
		if (c) {
			// used again: the last to go
			this.decCache.delete(key);
			this.decCache.set(key, c);
			return c;
		}
		const l = local && local.get(key);
		if (l) return l;
		// The one decode that puts a stream in the cache (its second) is free: kept from its first use, as before,
		// it would have cost nothing. Every other decode is counted and checked against the budget.
		const admitting = keep && this.decodedOnce.has(key) && !this.admitted.has(key);
		if (!admitting && this.decodedTotal >= this.opts.maxTotalDecoded) {
			this.limited = this.limited || "bytes";
			return EMPTY;
		}
		this.cutByBudget = false;
		let d = this.decodeRaw(s, !admitting);
		if (admitting) this.admitted.add(key);
		if (!(admitting && d.length <= 8 << 20)) this.decodedTotal += d.length;
		// Cut short by the budget: given as it is, never kept (a later use may not be cut).
		if (this.cutByBudget) return d;
		if (!keep) {
			if (local) local.set(key, d);
			return d;
		}
		if (d.length <= 8 << 20) {
			if (!this.decodedOnce.has(key)) {
				this.decodedOnce.add(key);
				return d;
			}
			// keep only the bytes: a decoder's output buffer can be twice its length
			if ((this.src || d.buffer !== this.b.buffer) && d.buffer.byteLength > d.length * 1.5 + 65536) d = d.slice();
			this.decCache.set(key, d);
			this.decCacheBytes += d.length;
			while (this.decCacheBytes > this.opts.maxCacheBytes && this.decCache.size > 1) {
				const k0 = this.decCache.keys().next().value!;
				this.decCacheBytes -= this.decCache.get(k0)!.length;
				this.decCache.delete(k0);
			}
		}
		return d;
	}

	/** Page-level use (content parts and form XObjects): counts toward the per-page and per-document budgets, repeats included. */
	decodeCounted(
		s: Stream,
		pt: { bytes: number; truncated?: boolean },
		keep = true,
		local?: Map<string, Uint8Array>,
	): Uint8Array {
		if (pt.bytes > this.opts.maxPageBytes || this.pageBytesTotal > this.opts.maxDocBytes) {
			pt.truncated = true;
			this.limited = this.limited || "bytes";
			return EMPTY;
		}
		const d = this.decode(s, keep, local);
		pt.bytes += d.length + 1;
		this.pageBytesTotal += d.length + 1;
		return d;
	}

	/** The text's bytes of a stream; with `counted`, its chain's steps count toward the decoding budget. */
	decodeRaw(s: Stream, counted = true): Uint8Array {
		const r = this.decodeFilters(s, this.opts.maxStream, counted);
		return r.filter === null ? r.data : new Uint8Array(0); // image filters (DCT, JPX, CCITT, JBIG2): no text
	}

	/**
	 * Decryption and the general filters, up to the first image filter (DCT, JPX, CCITT, JBIG2) or unknown filter, which
	 * is returned with its parameters and the bytes it applies to. `maxOut` caps each Flate, LZW and RunLength output.
	 * Streams with a negative number (inline images, already inside a decrypted content stream) are not decrypted.
	 * With `counted`, what each step but the last gives counts toward the document's decoding budget (the last
	 * step's output is counted by `decode`), and a chain stops, with no bytes, once the budget is spent.
	 */
	decodeFilters(
		s: Stream,
		maxOut: number,
		counted = false,
	): { data: Uint8Array; filter: string | null; parms: PdfObj } {
		let data = s.raw;
		const d = s.dict;
		const enc = this.enc;
		if (enc && enc.ok && enc.method !== "None" && d.Type !== "/XRef" && !(s.num < 0)) {
			if (!(d.Type === "/Metadata" && enc.E.EncryptMetadata === false))
				data = this.decryptBytes(data, s.num, s.gen);
		}
		let f = this.get(d.Filter);
		let parms = this.get(d.DecodeParms || d.DP);
		if (f === undefined || f === null) return { data, filter: null, parms: null };
		if (!Array.isArray(f)) {
			f = [f];
			parms = [parms];
		} else if (!Array.isArray(parms)) {
			const p0 = parms;
			parms = f.map((_, i) => (i === 0 ? p0 : null));
		}
		const pa = parms;
		for (let i = 0; i < f.length; i++) {
			const name = this.get(f[i]);
			const pr = this.get(pa[i]);
			switch (name) {
				case "/FlateDecode":
				case "/Fl":
					data = inflate(data, maxOut);
					// the stream went on past the cap: it was cut there
					if (inflateHitCap()) this.limited = this.limited || "bytes";
					data = predictor(data, pr);
					break;
				case "/LZWDecode":
				case "/LZW":
					data = lzw(data, pr && (pr as PdfDict).EarlyChange === 0 ? 0 : 1, maxOut);
					if (lzwHitCap()) this.limited = this.limited || "bytes";
					data = predictor(data, pr);
					break;
				case "/ASCII85Decode":
				case "/A85":
					data = ascii85(data);
					break;
				case "/ASCIIHexDecode":
				case "/AHx":
					data = asciiHex(data);
					break;
				case "/RunLengthDecode":
				case "/RL":
					data = runLength(data, Math.min(maxOut, 1 << 25));
					break;
				default:
					return { data, filter: typeof name === "string" ? name : "?", parms: pr };
			}
			if (counted && i < f.length - 1) {
				this.decodedTotal += data.length;
				if (this.decodedTotal > this.opts.maxTotalDecoded) {
					this.limited = this.limited || "bytes";
					this.cutByBudget = true;
					return { data: EMPTY, filter: null, parms: null };
				}
			}
		}
		return { data, filter: null, parms: null };
	}

	// -- page tree --
	pageList(): PageRef[] {
		if (this.pages) return this.pages;
		const out: PageRef[] = [];
		const seen = new Set<number>();
		const root = this.get((this.trailer as PdfDict).Root) as PdfDict;
		if (!root) return (this.pages = out);
		const walk = (nodeRef: PdfObj, inh: PdfDict, depth: number): void => {
			if (depth > 40 || out.length > 100000) return;
			const key = nodeRef instanceof Ref ? nodeRef.n : null;
			if (key !== null) {
				if (seen.has(key)) return;
				seen.add(key);
			}
			const n = this.get(nodeRef) as PdfDict;
			if (!n || typeof n !== "object") return;
			const ni = Object.assign({}, inh);
			for (const k of ["Resources", "MediaBox", "CropBox", "Rotate"]) if (n[k] !== undefined) ni[k] = n[k];
			const kids = this.get(n.Kids);
			if (Array.isArray(kids) && n.Type !== "/Page") {
				for (const k of kids) walk(k, ni, depth + 1);
			} else out.push({ dict: n, inh: ni });
		};
		walk(root.Pages, {}, 0);
		if (!out.length) {
			// fallback: every /Page object
			for (const [num] of this.xref) {
				let o: PdfObj;
				try {
					o = this.get(new Ref(num, 0));
				} catch {
					continue;
				}
				if (o && !(o instanceof Stream) && (o as PdfDict).Type === "/Page")
					out.push({ dict: o as PdfDict, inh: {} });
			}
		}
		return (this.pages = out);
	}

	// -- fonts --
	loadFont(fref: PdfObj): Font {
		const key = fref instanceof Ref ? fref.n : null;
		if (key !== null && this.fonts.has(key)) return this.fonts.get(key)!;
		let f: Font;
		try {
			f = this.buildFont(this.get(fref));
		} catch (e) {
			this.fontErrors = (this.fontErrors || 0) + 1;
			this.fontErr1 = this.fontErr1 || errText(e).slice(0, 80);
			f = this.buildFont(null);
		}
		if (key !== null) {
			if (this.fonts.size > 400) this.fonts.clear();
			this.fonts.set(key, f);
		}
		return f;
	}

	buildFont(fdo: PdfObj): Font {
		const F: Font = {
			type0: false,
			toUni: null,
			enc: null,
			widths: null,
			first: 0,
			dw: 0,
			w: null,
			missing: 500,
			unsupported: false,
			spaces: null,
			utf16: false,
			name: "",
		};
		if (!fdo) {
			F.enc = kit().baseEnc("Std");
			return F;
		}
		const fd = fdo as PdfDict;
		if (fd.BaseFont instanceof Ref) this.cnt.baseFontRef = (this.cnt.baseFontRef || 0) + 1;
		const nm = (v: PdfObj): string => {
			v = this.get(v);
			return typeof v === "string" ? v : "";
		};
		const st = nm(fd.Subtype).slice(1);
		F.name = nm(fd.BaseFont).slice(1);
		const tu = this.get(fd.ToUnicode);
		if (tu instanceof Stream) {
			let cm = this.uniCache.get(tu.num);
			if (cm === undefined) {
				cm = null;
				if (this.cmapLeft > 0) {
					try {
						cm = kit().parseCMap(this.decode(tu), {
							deadline: this.opts.deadline,
							maxEntries: Math.min(this.opts.maxCMapEntries, this.cmapLeft),
						});
						this.cmapLeft -= cm.map.size;
					} catch {
						/* unreadable ToUnicode */
					}
				} else this.cnt.cmapBudget = (this.cnt.cmapBudget || 0) + 1;
				this.uniCache.set(tu.num, cm);
			}
			if (cm && cm.map.size) {
				F.toUni = cm.map as unknown as UniLookup;
				F.spaces = cm.spaces;
				if (screenOrder(cm.map)) F.rtlScreenOrder = true;
				const sc = mapScript(cm.map);
				if (sc !== undefined) F.script = sc;
			}
		}
		// 8-bit Indic fonts whose letters sit on Latin codes: the text comes out as Latin soup
		if (!F.toUni && kit().LEGACY_FONT_RE.test(F.name)) F.legacyFont = true;
		if (st === "Type0") return this.buildType0(F, fd);
		// simple font
		F.first = (this.get(fd.FirstChar) as number) | 0;
		const W = this.get(fd.Widths);
		if (Array.isArray(W))
			F.widths = W.map((x) => {
				const v = this.get(x);
				return typeof v === "number" ? v : 0;
			});
		else F.std = kit().stdWidthsFor(F.name);
		const desc = (this.get(fd.FontDescriptor) || {}) as PdfDict;
		const mw = this.get(desc.MissingWidth);
		if (typeof mw === "number") F.missing = mw;
		else if (/Courier/.test(F.name)) F.missing = 600;
		else F.missing = 500;
		const flags = (this.get(desc.Flags) as number) | 0;
		const symbolic = flags & 4 && !(flags & 32);
		const e = this.get(fd.Encoding);
		let base: string | null = null,
			diffs: PdfObj = null;
		if (typeof e === "string") base = e.slice(1);
		else if (e && typeof e === "object") {
			base = nm((e as PdfDict).BaseEncoding).slice(1) || null;
			diffs = this.get((e as PdfDict).Differences);
		}
		let table: string[];
		let builtin: string[] | null = null;
		if (!F.toUni && !base) {
			try {
				builtin = this.builtinEncoding(desc);
			} catch {
				builtin = null;
			}
		}
		if (base === "WinAnsiEncoding" || base === "MacRomanEncoding") table = kit().baseEnc(base).slice();
		else if (builtin) table = builtin;
		else if (st === "TrueType" || (symbolic && !diffs && !st.startsWith("Type3")))
			table = kit().baseEnc("WinAnsiEncoding").slice();
		else table = kit().baseEnc("Std").slice();
		if (diffs) {
			let c = 0;
			for (const x of diffs as PdfObj[]) {
				const v = this.get(x);
				if (typeof v === "number") c = v;
				else if (typeof v === "string") {
					if (c < 256) table[c] = kit().aglLookup(v.slice(1));
					c++;
				}
			}
		}
		F.enc = table;
		if (!F.toUni && diffs) {
			let named = 0,
				ok = 0;
			for (const x of diffs as PdfObj[]) {
				const v = this.get(x);
				if (typeof v === "string") {
					named++;
					if (kit().aglLookup(v.slice(1))) ok++;
				}
			}
			if (named >= 3 && ok < named * 0.5) F.guess = true;
		}
		if (st === "Type3") {
			F.type3 = true;
			F.fm = this.get(fd.FontMatrix);
			const a = Array.isArray(F.fm) ? this.get(F.fm[0]) : 0;
			if (typeof a === "number" && a > 0 && a < 1) F.wscale = a * 1000;
			if (!F.toUni) {
				let named = 0,
					ok = 0;
				if (diffs)
					for (const x of diffs as PdfObj[]) {
						const v = this.get(x);
						if (typeof v === "string") {
							named++;
							if (kit().aglLookup(v.slice(1))) ok++;
						}
					}
				if (!named || ok < named * 0.3) {
					F.unsupported = true;
					F.guess = true;
				}
			}
		}
		return F;
	}

	private buildType0(F: Font, fd: PdfDict): Font {
		F.type0 = true;
		F.guessAll = !!this.opts.guessUnmapped;
		const df = (this.get(((this.get(fd.DescendantFonts) || []) as PdfObj[])[0]) || {}) as PdfDict;
		const dw = this.get(df.DW);
		F.dw = typeof dw !== "number" ? 1000 : dw;
		const W = this.get(df.W);
		const fw = new Map<number, number>();
		F.w = fw;
		let wLeft = Math.min(this.opts.maxWidths, this.widthsLeft);
		if (Array.isArray(W)) {
			for (let i = 0; i < W.length && wLeft > 0;) {
				const c = this.get(W[i]) as number;
				const nx = this.get(W[i + 1]);
				if (Array.isArray(nx)) {
					for (let k = 0; k < nx.length && wLeft-- > 0; k++) fw.set(c + k, this.get(nx[k]) as number);
					i += 2;
				} else {
					const w = this.get(W[i + 2]) as number;
					if (typeof nx === "number" && nx - c < 70000)
						for (let k = c; k <= nx && wLeft-- > 0; k++) fw.set(k, w);
					i += 3;
				}
			}
		}
		this.widthsLeft -= fw.size;
		const e = this.get(fd.Encoding);
		const ename = typeof e === "string" ? e.slice(1) : "";
		let ecm: EncCMap | null = null;
		if (e instanceof Stream) {
			try {
				ecm = this.encCache.get(e.num) || null;
				if (!ecm && this.cmapLeft > 0) {
					ecm = kit().parseEncCMap(this.decode(e), {
						deadline: this.opts.deadline,
						maxEntries: Math.min(this.opts.maxCMapEntries, this.cmapLeft),
					});
					this.cmapLeft -= ecm.ranges;
					if (typeof e.num === "number") this.encCache.set(e.num, ecm);
				} else if (!ecm) this.cnt.cmapBudget = (this.cnt.cmapBudget || 0) + 1;
			} catch {
				ecm = null;
			}
			if (ecm && this.get(e.dict.WMode) === 1) ecm.wmode = 1;
		}
		F.vertical = ename.endsWith("-V") || !!(ecm && ecm.wmode === 1);
		if (F.vertical) this.cnt.verticalFont = (this.cnt.verticalFont || 0) + 1;
		if (F.vertical) {
			// vertical metrics: DW2 [vy w1], W2 overrides for single CIDs (the advance w1 is what text extraction needs)
			const dw2 = this.get(df.DW2);
			F.w1 = Array.isArray(dw2) && typeof this.get(dw2[1]) === "number" ? (this.get(dw2[1]) as number) : -1000;
			const w2 = new Map<number, number>();
			F.w2 = w2;
			const W2 = this.get(df.W2);
			let l2 = Math.min(65536, this.widthsLeft);
			if (Array.isArray(W2))
				for (let i = 0; i < W2.length && l2 > 0;) {
					const c = this.get(W2[i]) as number,
						nx = this.get(W2[i + 1]);
					if (Array.isArray(nx)) {
						for (let k = 0; k + 2 < nx.length && l2-- > 0; k += 3)
							w2.set(c + k / 3, this.get(nx[k]) as number);
						i += 2;
					} else {
						const w1 = this.get(W2[i + 2]) as number;
						if (typeof nx === "number" && nx - c < 70000)
							for (let k = c; k <= nx && l2-- > 0; k++) w2.set(k, w1);
						i += 5;
					}
				}
			this.widthsLeft -= w2.size;
		}
		const leg = ename ? kit().legacyLabel(e as string) : null;
		// CID to text for fonts without ToUnicode: the font's own cmap, then the Adobe character collection tables
		const cidText = (): UniLookup | null => {
			let m: Map<number, string> | null = null;
			try {
				m = this.cidFontToUnicode(df);
			} catch {
				m = null;
			}
			const si = (this.get(df.CIDSystemInfo) || {}) as PdfDict;
			const ov = this.get(si.Ordering);
			const tab = kit().cidTable(
				String(ov instanceof Uint8Array ? String.fromCharCode(...ov) : (ov as string) || "").replace(
					/^\(|\)$/g,
					"",
				),
			);
			if (!m && !tab) return null;
			return {
				get: (c: number): string | undefined => {
					const v = m ? m.get(c) : undefined;
					if (v !== undefined) return v;
					return tab ? tab(c) : undefined;
				},
				size: 1,
			};
		};
		if (leg && !F.toUni) {
			F.legacy = new TextDecoder(leg);
			F.codeBytes = 1;
		} else if (e === "/Identity-H" || e === "/Identity-V") {
			F.codeBytes = 2;
			F.cidIdentity = true;
			const tu: unknown = F.toUni;
			if (tu instanceof Map) F.toUni = this.checkedToUni(tu as ToUnicodeMap, df);
			if (!F.toUni) {
				F.toUni = cidText();
				if (!F.toUni) {
					F.unsupported = true;
					F.guess = true;
				}
			}
		} else if (/^Uni.*-UCS2-|^Uni.*-UTF16-/.test(ename)) {
			F.codeBytes = 2;
			F.utf16 = true;
		} else if (ecm) {
			this.cnt.embeddedCMap = (this.cnt.embeddedCMap || 0) + 1;
			F.ecm = ecm;
			F.minCode = ecm.minLen;
			F.cidIdentity = false;
			F.codeBytes = ecm.spaces.length ? ecm.spaces[0]![0] : 2;
			F.varLen = new Set(ecm.spaces.map((x) => x[0])).size > 1;
			if (!F.toUni) {
				const ct = cidText();
				if (ct) F.cidText = ct;
				else {
					F.unsupported = true;
					F.guess = true;
				}
			}
		} else {
			F.codeBytes = 2;
			if (!F.toUni) {
				F.unsupported = true;
				F.guess = true;
			}
		}
		if (!ecm && F.spaces && F.spaces.length) {
			F.codeBytes = F.spaces[0]![0];
			F.varLen = new Set(F.spaces.map((x) => x[0])).size > 1;
			F.minCode = Math.min(...F.spaces.map((x) => x[0]));
		}
		F.toUni = F.toUni || null;
		return F;
	}

	builtinEncoding(desc: PdfDict): string[] | null {
		const f3 = this.get(desc.FontFile3),
			f1 = this.get(desc.FontFile);
		if (f3 instanceof Stream) {
			const cff = kit().parseCFF(kit().unwrapCFF(this.decode(f3)));
			if (cff.isCID) return null;
			return cff.codeToName.map((n) => (n ? kit().aglLookup(n) : ""));
		}
		if (f1 instanceof Stream) {
			const t1 = kit().parseType1Encoding(this.decode(f1));
			if (t1.standard) return null;
			if (!t1.n) return null;
			return t1.codeToName.map((n) => (n ? kit().aglLookup(n) : ""));
		}
		return null;
	}

	/**
	 * A ToUnicode that gives several glyphs the same letter, checked against the embedded font: a glyph the font itself
	 * gives a letter the ToUnicode never names takes that letter (a broken map that turns every "f" into "é"). Read only
	 * when some letter is given twice; the map is left as it is otherwise.
	 */
	private checkedToUni(map: ToUnicodeMap, df: PdfDict): UniLookup {
		const by = new Map<string, number[]>();
		for (const [c, v] of map)
			if (typeof c === "number" && typeof v === "string" && v.length === 1 && LETTER.test(v)) {
				const l = by.get(v);
				if (l) l.push(c);
				else by.set(v, [c]);
			}
		const twice = [...by.values()].filter((l) => l.length > 1);
		const base = map as unknown as UniLookup;
		if (!twice.length) return base;
		let own: Map<number, string> | null;
		try {
			own = this.cidFontToUnicode(df);
		} catch {
			own = null;
		}
		if (!own) return base;
		const fix = new Map<number, string>();
		for (const l of twice)
			for (const c of l) {
				const o = own.get(c);
				if (o && o.length === 1 && LETTER.test(o) && o !== map.get(c) && !by.has(o)) fix.set(c, o);
			}
		if (!fix.size) return base;
		this.cnt.toUniChecked = (this.cnt.toUniChecked || 0) + fix.size;
		return { get: (c: number) => fix.get(c) ?? base.get(c), size: base.size };
	}

	cidFontToUnicode(df: PdfDict): Map<number, string> | null {
		const desc = (this.get(df.FontDescriptor) || {}) as PdfDict;
		const f2 = this.get(desc.FontFile2),
			f3 = this.get(desc.FontFile3);
		if (f2 instanceof Stream) {
			const g2u = kit().parseTrueTypeGidToUni(this.decode(f2), { deadline: this.opts.deadline });
			if (!g2u) return null;
			const c2g = this.get(df.CIDToGIDMap);
			const map = new Map<number, string>();
			if (c2g instanceof Stream) {
				const d = this.decode(c2g);
				for (let cid = 0; cid * 2 + 1 < d.length && cid < 65536; cid++) {
					const g = (d[cid * 2]! << 8) | d[cid * 2 + 1]!;
					const u = g2u.get(g);
					if (u !== undefined) map.set(cid, u);
				}
			} else for (const [g, u] of g2u) map.set(g, u);
			return map.size ? map : null;
		}
		if (f3 instanceof Stream) {
			const raw = this.decode(f3);
			const opts = { deadline: this.opts.deadline };
			const cff = kit().parseCFF(kit().unwrapCFF(raw));
			const map = new Map<number, string>();
			if (kit().isSfnt(raw) && raw[0] === 0x4f) {
				// OpenType with CFF outlines: the font's Unicode cmap gives glyph to text, the charset gives glyph to CID
				this.cnt.openTypeCff = (this.cnt.openTypeCff || 0) + 1;
				const g2u = kit().parseTrueTypeGidToUni(raw, opts);
				if (!g2u) return null;
				for (let g = 1; g < cff.nGlyphs; g++) {
					const u = g2u.get(g);
					if (u === undefined) continue;
					map.set(cff.isCID ? cff.gidToCid![g]! : g, u);
				}
				return map.size ? map : null;
			}
			if (cff.isCID || !cff.gidToName) return null;
			for (let g = 1; g < cff.gidToName.length; g++) {
				const u = kit().aglLookup(cff.gidToName[g]!);
				if (u) map.set(g, u);
			}
			return map.size ? map : null;
		}
		return null;
	}
}

/** Codes to [text, width in thousandths of an em, code] triplets appended to `out`. Returns the number of glyphs. */
export const fontDecode = (F: Font, bytes: Uint8Array, out: (string | number)[]): number => {
	let n = 0;
	if (F.legacy) {
		const t = F.legacy.decode(bytes);
		for (const ch of t) {
			out.push(ch, F.vertical ? -1000 : ch.charCodeAt(0) < 256 ? 500 : 1000, 0);
			n++;
		}
		return n;
	}
	if (F.type0) {
		const sp = F.ecm ? F.ecm.spaces : F.spaces;
		const ml = bytes.length;
		for (let i = 0; i < ml;) {
			let nb = F.codeBytes || 2,
				code = 0;
			if ((F.varLen || F.ecm) && sp && sp.length) {
				// codespace ranges decide how many bytes make a code
				let found = false,
					v = 0;
				for (let k = 1; k <= 4 && i + k <= ml; k++) {
					v = v * 256 + bytes[i + k - 1]!;
					for (const r of sp)
						if (r[0] === k && v >= r[1] && v <= r[2]) {
							found = true;
							break;
						}
					if (found) {
						nb = k;
						code = v;
						break;
					}
				}
				if (!found) {
					nb = Math.min(Math.max(1, F.minCode || 1), ml - i);
					code = 0;
					for (let k = 0; k < nb; k++) code = code * 256 + bytes[i + k]!;
				}
			} else {
				if (nb < 1) nb = 1;
				if (i + nb > ml) break;
				for (let k = 0; k < nb; k++) code = code * 256 + bytes[i + k]!;
			}
			if (nb <= 0) break;
			i += nb;
			if (F.utf16 && code >= 0xd800 && code < 0xdc00 && i + 1 < ml) {
				const lo = (bytes[i]! << 8) | bytes[i + 1]!;
				if (lo >= 0xdc00 && lo < 0xe000) {
					i += 2;
					out.push(String.fromCharCode(code, lo), F.dw, code);
					n++;
					continue;
				}
			}
			const cid = F.ecm ? F.ecm.cid(code, nb) : code;
			let s = F.toUni ? F.toUni.get(code) : F.cidText ? F.cidText.get(cid) : undefined;
			if (s === undefined) {
				if (F.utf16) s = String.fromCharCode(code);
				else if (
					(F.guess || (F.cidIdentity && F.guessAll)) &&
					code <= 0x10ffff &&
					(code < 0xd800 || code > 0xdfff)
				) {
					s =
						code === 0
							? ""
							: code < 0x20 || (code >= 0x7f && code <= 0x9f)
								? " "
								: String.fromCodePoint(code);
					if (s && foreign(F, s)) s = "";
					if (s) F.guessed = (F.guessed || 0) + 1;
				} else s = "";
			}
			let w: number | undefined;
			if (F.vertical) {
				w = F.w2!.get(cid);
				if (w === undefined) w = F.w1;
			} else {
				w = F.w!.get(cid);
				if (w === undefined) w = F.dw;
			}
			out.push(s, w!, code);
			n++;
		}
		return n;
	}
	for (let i = 0; i < bytes.length; i++) {
		const c = bytes[i]!;
		let s: string | undefined;
		if (F.toUni) {
			s = F.toUni.get(c);
			if (s === undefined) {
				s = F.enc![c];
				if (s && foreign(F, s)) s = "";
			}
		} else s = F.enc![c];
		let w = F.widths && c >= F.first && c - F.first < F.widths.length ? F.widths[c - F.first]! : F.missing;
		if (F.std && !F.widths && s) {
			// accented letters outside the Core 14 set take the width of their base letter
			let sw = F.std.get(s.codePointAt(0)!);
			if (sw === undefined && s.codePointAt(0)! > 0x7f) sw = F.std.get(s.normalize("NFD").codePointAt(0)!);
			if (sw !== undefined) w = sw;
		}
		if ((s === undefined || s === "") && F.guess) {
			s = c === 0 ? "" : c < 32 || (c >= 127 && c <= 159) ? " " : String.fromCharCode(c);
			if (s && foreign(F, s)) s = "";
			if (s) F.guessed = (F.guessed || 0) + 1;
		}
		out.push(s === undefined ? "" : s, F.wscale ? w * F.wscale : w, c);
		n++;
	}
	return n;
};

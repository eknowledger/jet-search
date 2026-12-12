/**
 * Legacy PowerPoint (.ppt): the text of every slide, notes page, master text box and hyperlink, in stream order.
 * Walks the whole record tree of the "PowerPoint Document" stream (iteratively; depth, record count and
 * deadline bounded). TextCharsAtom is UTF-16LE; TextBytesAtom is 8-bit, decoded in the code page of the
 * document's fonts (FontEntityAtom charset), windows-1252 when they are all "ANSI". Text that Office keeps in
 * the drawing layer (Escher properties: WordArt and shape text, alt text) and CString atoms (hyperlink text) are
 * read too. The "Click to edit Master" prompts of the master placeholders are dropped wherever they are copied.
 * Text of slides deleted in an earlier save may remain in the stream; it is read as well.
 */

import { budgetFor, LimitError, makeBudget, type Budget } from "../../common/budget";
import { isCfb, openCfb } from "../../common/cfb";
import { guardSync, newDoc, toResult, type Doc } from "../../common/doc";
import type { FileReader } from "../../types";

const u16 = (b: Uint8Array, o: number): number => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number): number =>
	((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0;

const CHARSET_CP: Record<number, string> = {
	0xee: "windows-1250",
	0xcc: "windows-1251",
	0xa1: "windows-1253",
	0xa2: "windows-1254",
	0xb1: "windows-1255",
	0xb2: "windows-1256",
	0xb3: "windows-1256",
	0xba: "windows-1257",
	0xa3: "windows-1258",
	0xde: "windows-874",
	0x80: "shift_jis",
	0x86: "gbk",
	0x88: "big5",
	0x81: "euc-kr",
	0x82: "euc-kr",
};

type Bucket = "slides" | "notes" | "masters" | "extra" | "mtext";

/** The bucket of a container: slides (SlideListWithText, Slide), notes, masters (kept apart, dropped), extra (hyperlinks). */
const BUCKET = new Map<number, Bucket | null>([
	[0x0ff0, "slides"],
	[0x03ee, "slides"],
	[0x03f0, "notes"],
	[0x03f8, "masters"],
	[0x0fc9, "masters"],
	[0x0fd7, "extra"],
	[0x03e8, null],
]);

type Piece = { at: number; t: string };
type Out = Record<Bucket, Piece[]>;

const d16 = new TextDecoder("utf-16le");

/** Drops trailing NUL characters. */
const trimNul = (s: string): string => {
	let e = s.length;
	while (e > 0 && s.charCodeAt(e - 1) === 0) e--;
	return e === s.length ? s : s.slice(0, e);
};

/** Escher OPT (a property table). Complex values follow the table: WordArt and shape text (0x00C0), alt text (0x0381). */
const escherOpt = (s: Uint8Array, p: number, len: number, n: number, out: Out, budget: Budget): void => {
	const q = p + 8;
	const end = p + 8 + len;
	if (n < 1 || n > 1000 || q + n * 6 > end) return;
	let data = q + n * 6;
	for (let i = 0; i < n; i++) {
		budget.tick();
		const id = u16(s, q + i * 6);
		const v = u32(s, q + i * 6 + 2);
		const opid = id & 0x3fff;
		const complex = !!(id & 0x8000);
		if (complex) {
			const l = v;
			if (data + l > end) return;
			if (opid === 0x00c0 || opid === 0x0381) {
				const t = trimNul(d16.decode(s.subarray(data, data + (l & ~1))));
				if (t.trim() && (opid === 0x00c0 || t.length > 1)) out.slides.push({ at: p, t });
			}
			data += l;
		}
	}
};

/** The units, in this order (empty ones dropped): slides, notes, master text boxes, other text. */
const UNIT_REFS: [Bucket, string][] = [
	["slides", "slides"],
	["notes", "notes"],
	["mtext", "master text boxes"],
	["extra", "other text"],
];

export const extractPpt = (u8: Uint8Array, opts: { budget?: Budget } = {}): Doc => {
	const budget = opts.budget ?? makeBudget();
	const doc = newDoc("ppt");
	const cfb = openCfb(u8, undefined, budget);
	const e = cfb.byName("PowerPoint Document");
	if (!e) throw new Error("no PowerPoint Document");
	const s = cfb.stream(e)!;
	const out: Out = { slides: [], notes: [], masters: [], extra: [], mtext: [] };
	// one walk collects the font code pages and the text; the 8-bit atoms are decoded at the end
	const bytesAtoms: { bucket: Bucket; at: number; b: Uint8Array }[] = [];
	const charsets = new Map<number, number>();
	let nrec = 0;
	const stack: [number, number, Bucket | null, number][] = [[0, s.length, null, 0]];
	while (stack.length) {
		const [from, to, bucket, depth] = stack.pop()!;
		let p = from;
		if (depth > 24) continue;
		const kids: [number, number, Bucket | null, number][] = [];
		let hdr = -1; // TextHeaderAtom before a text atom: 4 = "other" (a free text box), 0..8 the others (title, body, notes...)
		while (p + 8 <= to) {
			budget.tick();
			if (++nrec > 4e6) throw new LimitError("entries", "too many records");
			const vi = u16(s, p);
			const type = u16(s, p + 2);
			const len = u32(s, p + 4);
			const end = p + 8 + len;
			if (end > to) break;
			if ((vi & 0xf) === 0xf) {
				let nb: Bucket | null = BUCKET.get(type) ?? bucket;
				if (type === 0x0ff0) nb = vi >> 4 === 1 ? "masters" : vi >> 4 === 2 ? "notes" : "slides";
				kids.push([p + 8, end, nb, depth + 1]);
			} else if (type === 0x0f9f && len >= 4) hdr = u32(s, p + 8);
			else if (type === 0x0fa0) {
				if (bucket) {
					budget.charge(len);
					out[bucket === "masters" && hdr === 4 ? "mtext" : bucket].push({
						at: p,
						t: d16.decode(s.subarray(p + 8, p + 8 + (len & ~1))),
					});
				}
			} else if (type === 0x0fa8) {
				if (bucket) {
					budget.charge(len);
					bytesAtoms.push({
						bucket: bucket === "masters" && hdr === 4 ? "mtext" : bucket,
						at: p,
						b: s.subarray(p + 8, end),
					});
				}
			} else if (type === 0x0fba && bucket === "extra" && len >= 2 && len < 4096) {
				out.extra.push({ at: p, t: d16.decode(s.subarray(p + 8, p + 8 + (len & ~1))) });
			} else if (type === 0x0fb7 && len >= 65) {
				const cs = s[p + 8 + 64]!;
				charsets.set(cs, (charsets.get(cs) ?? 0) + 1);
			} else if (type === 0xf00b) escherOpt(s, p, len, vi >> 4, out, budget);
			p = end;
		}
		for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!); // keep the stream order
	}
	// the code page of the 8-bit atoms: the most frequent non-ANSI font charset, else windows-1252
	let cp = "windows-1252";
	let best = 0;
	for (const [cs, n] of charsets) {
		const label = CHARSET_CP[cs];
		if (label && n > best) {
			best = n;
			cp = label;
		}
	}
	let d8: TextDecoder;
	try {
		d8 = new TextDecoder(cp);
	} catch {
		d8 = new TextDecoder("windows-1252");
	}
	const d1252 = new TextDecoder("windows-1252");
	for (const a of bytesAtoms) {
		let hi = false;
		for (let i = 0; i < a.b.length; i++)
			if (a.b[i]! > 127) {
				hi = true;
				break;
			}
		out[a.bucket].push({ at: a.at, t: (hi ? d8 : d1252).decode(a.b) });
	}
	for (const k of ["slides", "notes", "masters", "extra", "mtext"] as const) out[k].sort((x, y) => x.at - y.at);
	// the prompts of the master placeholders ("Click to edit Master title style"... in the document's language) also
	// sit, copied, in the notes pages and on slides: drop exact copies
	const proto = new Set(out.masters.map((x) => x.t.replace(/\s+/g, " ").trim()).filter((t) => t.length > 1));
	const isProto = (t: string): boolean => proto.has(t.replace(/\s+/g, " ").trim());
	for (const k of ["slides", "notes", "mtext", "extra"] as const) out[k] = out[k].filter((x) => !isProto(x.t));
	const clean = (t: string): string =>
		t
			.replace(/[\r\v]/g, "\n")
			.split("\0")
			.join("");
	const unit = (arr: Piece[]): string => {
		const seen = new Set<string>();
		const o: string[] = [];
		for (const x of arr) {
			const t = clean(x.t);
			if (!t.trim()) continue;
			if (t.length > 20) {
				if (seen.has(t)) continue;
				seen.add(t);
			}
			o.push(t);
		}
		return o.join("\n");
	};
	// master placeholders hold only the prompts: not indexed; free text boxes on a master are
	for (const [k, ref] of UNIT_REFS) {
		const text = unit(out[k]);
		if (text) doc.units.push({ ref, text });
	}
	doc.meta.charset = cp;
	return doc;
};

/**
 * Legacy PowerPoint: the record stream is read in order, with no per-slide structure, so the
 * units are "slides" (all slide text), "notes", "master text boxes" and "other text" (hyperlinks), each cut into
 * slices of about a page.
 */
export const pptReader: FileReader = {
	id: "ppt",
	version: 1,
	exts: ["ppt", "pps", "pot"],
	sniff: isCfb,
	read: (bytes, ctx) =>
		guardSync(bytes, ctx, () =>
			toResult(extractPpt(bytes, { budget: budgetFor(ctx) }), ctx, "ppt", { slice: true }),
		),
};

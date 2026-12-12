/**
 * The PDF reader: one unit per page with text ("page N"), document properties, and flags for pages that need OCR
 * (scans without a text layer) or whose text layer is glyph soup.
 */
import {
	ReadError,
	type FileMeta,
	type FileReader,
	type FileReadResult,
	type FileUnit,
	type ReadContext,
	type ReadFlag,
} from "../types";
import { decodeTextString } from "./encodings";
import { keepReadable, repairArabic } from "./arabic";
import { extractPages, type PageOut } from "./extract";
import { repairIndic } from "./indic";
import { Ref, type PdfDict, type PdfObj } from "./lexer";
import type { ByteSource } from "./source";

/** Bump when the text this reader returns changes. */
export const PDF_READER_VERSION = 4;

/** A page whose text layer is unreliable: low quality, or most glyphs unmapped or private-use. */
export const isGarbled = (p: PageOut): boolean =>
	p.chars > 0 &&
	((p.q !== undefined && p.q < 0.5) ||
		!!(p.flags && (p.flags.includes("unmapped") || p.flags.includes("private-or-replacement"))));

/** PDF date ("D:20240131120000+01'00'") to ISO 8601; anything else as written. */
export const pdfDate = (s: string): string => {
	const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz]|[+-]\d{2}'?\d{2}'?)?/.exec(s.trim());
	if (!m) return s;
	const [, y, mo = "01", d = "01", h, mi, sec, tz] = m;
	let out = `${y}-${mo}-${d}`;
	if (h !== undefined) {
		out += `T${h}:${mi ?? "00"}:${sec ?? "00"}`;
		if (tz) out += /^[Zz]$/.test(tz) ? "Z" : `${tz.slice(0, 3)}:${tz.replace(/'/g, "").slice(3, 5) || "00"}`;
	}
	return out;
};

// eslint-disable-next-line no-control-regex -- control characters in document properties are dropped
const CONTROLS = /[\u0000-\u001f\ufeff]/g;
const text = (v: PdfObj): string | undefined => {
	if (!(v instanceof Uint8Array)) return undefined;
	const s = decodeTextString(v).replace(CONTROLS, " ").replace(/\s+/g, " ").trim();
	return s || undefined;
};

/** A PDF starts with "%PDF-" within its first 1,024 bytes. */
const sniff = (head: Uint8Array): boolean => {
	for (let i = 0; i + 4 < Math.min(head.length, 1024); i++)
		if (head[i] === 37 && head[i + 1] === 80 && head[i + 2] === 68 && head[i + 3] === 70 && head[i + 4] === 45)
			return true;
	return false;
};

/**
 * Reads a PDF from bytes in memory or from a ranged source. With a source, the file is read in small ranges around
 * the objects the text needs (which take in parts of its pictures too), about once at most and never whole, so a
 * large scan costs little memory.
 */
export const readPdf = (src: Uint8Array | ByteSource, ctx: ReadContext): FileReadResult => {
	const size = src instanceof Uint8Array ? src.length : src.size;
	const lim = ctx.limits;
	if (size > lim.maxInputBytes) throw new ReadError("limit", "file larger than the input limit");
	if (performance.now() > ctx.deadline) throw new ReadError("timeout");
	const units: FileUnit[] = [];
	const ocrPages: number[] = [];
	let chars = 0;
	let stopped = false,
		garbled = false,
		scans = false;
	const r = extractPages(src, {
		deadline: ctx.deadline,
		maxDocBytes: lim.maxInflatedBytes,
		maxPageBytes: Math.min(1 << 27, lim.maxInflatedBytes),
		maxStream: Math.min(1 << 27, lim.maxInflatedBytes),
		maxTotalDecoded: lim.maxInflatedBytes,
		dropRunning: true,
		onPage: (p, i) => {
			const n = i + 1;
			if (p.kind === "scan-notext") {
				scans = true;
				ocrPages.push(n);
			} else if (isGarbled(p)) {
				garbled = true;
				ocrPages.push(n);
			}
			if (!p.text) return;
			// A garbled page: its broken words left out (or all of it, for OCR to read), so no fragment is indexed.
			const readable = isGarbled(p) ? keepReadable(p.text) : p.text;
			if (!readable?.trim()) return;
			let t = repairIndic(repairArabic(readable));
			if (chars + t.length > lim.maxOutputChars) {
				t = t.slice(0, Math.max(0, lim.maxOutputChars - chars));
				stopped = true;
			}
			chars += t.length;
			const unit: FileUnit = { n, label: `page ${n}`, text: t };
			// words broken at a line end, joined, so "absorption" finds "ab-" / "sorption"
			if (p.joins) unit.extra = p.joins.join(" ");
			units.push(unit);
			if (ctx.onUnit && ctx.onUnit(unit) === false) stopped = true;
			if (units.length >= lim.maxUnits) stopped = true;
			return !stopped;
		},
	});
	const st = r.stats;
	if (st.blocked) {
		if (st.passwordRequired) throw new ReadError("encrypted", "needs a password");
		throw new ReadError("unsupported", "encryption " + (st.enc?.unsup ?? "unknown"));
	}
	if (!r.pages.length && !st.pageCount) throw new ReadError("corrupt", "no pages found");
	const timedOut = st.truncatedAt !== undefined || st.limited === "time";
	if (!units.length && timedOut && r.pages.length < st.pageCount) throw new ReadError("timeout");
	const flags: ReadFlag[] = [];
	if (stopped || timedOut || st.limited !== null || r.pages.length < st.pageCount || r.pages.some((p) => p.truncated))
		flags.push("truncated");
	if (scans) flags.push("needs-ocr");
	if (garbled) flags.push("garbled");
	if (r.doc.enc && r.doc.enc.ok && (r.doc.enc.method !== "None" || r.doc.enc.strMethod !== "None"))
		flags.push("encrypted-open");
	const out: FileReadResult = {
		kind: "pdf",
		meta: readMeta(r.doc.get(r.doc.trailer?.Info), r.doc),
		units,
		flags,
	};
	out.meta.count = st.pageCount;
	if (ocrPages.length) out.ocrPages = ocrPages;
	return out;
};

export const pdfReader: FileReader = {
	id: "pdf",
	version: PDF_READER_VERSION,
	exts: ["pdf"],
	sniff,
	read: (bytes, ctx) => readPdf(bytes, ctx),
	// A large file is read by ranges: the pool never holds it whole, and fetches it about once at most.
	readSource: (src, ctx) => readPdf(src, ctx),
};

const readMeta = (info: PdfObj, doc: { get(o: PdfObj): PdfObj; trailer: PdfDict | null }): FileMeta => {
	const meta: FileMeta = {};
	const d = info && typeof info === "object" && !(info instanceof Uint8Array) && !Array.isArray(info) ? info : null;
	if (d && !(d instanceof Ref)) {
		const dict = d as PdfDict;
		const get = (k: string): string | undefined => text(doc.get(dict[k]));
		const title = get("Title"),
			author = get("Author"),
			subject = get("Subject"),
			keywords = get("Keywords"),
			created = get("CreationDate"),
			modified = get("ModDate");
		if (title) meta.title = title;
		if (author) meta.author = author;
		if (subject) meta.subject = subject;
		if (keywords) meta.keywords = keywords;
		if (created) meta.created = pdfDate(created);
		if (modified) meta.modified = pdfDate(modified);
	}
	const root = doc.get(doc.trailer?.Root) as PdfDict | null;
	const lang = root && typeof root === "object" ? text(doc.get(root.Lang)) : undefined;
	if (lang && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(lang)) meta.language = lang;
	return meta;
};

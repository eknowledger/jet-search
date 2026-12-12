/**
 * What the format readers build before it becomes a `FileReadResult`: a document with properties, headings
 * and units in reading order. `toResult` turns it into the contract's shape: unit 0 holds the searchable
 * properties, headings and sheet names; long units are cut into slices; the output and unit caps are applied.
 * Also the error mapping every reader shares: whatever a reader throws leaves it as a `ReadError`.
 */

import {
	ReadError,
	type ByteSource,
	type FileMeta,
	type FileReadResult,
	type FileUnit,
	type ReadContext,
	type ReadFlag,
} from "../types";
import { LimitError } from "./budget";
import { InflateLimitError } from "./inflate";
import type { PlainValues } from "./sheet";
import { ZipError } from "./zip";

export type DocUnit = {
	/** Where the unit sits: "page 3", "slide 2", a sheet name, "comments". */
	ref: string;
	text: string;
	/** A title for the unit (slide title, chapter title, cell type). */
	label?: string;
	/** Speaker notes. */
	notes?: string;
	hidden?: boolean;
	/** Cell positions of a sheet unit: character offset, row and column of each cell. */
	anchors?: { off: Uint32Array; row: Uint32Array; col: Uint16Array };
	/**
	 * What cells also are, written plainly (the number behind "$1,234.50", the ISO date behind "1/15/2024"), with the
	 * offset of each cell: searched with the rows that hold them, not shown in the line.
	 */
	plain?: PlainValues;
	truncated?: boolean;
};

export type DocMeta = Record<string, string | number | boolean | undefined>;

export type Doc = {
	kind: string;
	meta: DocMeta;
	units: DocUnit[];
	headings: string[];
	truncated: boolean;
	warnings: string[];
};

export const newDoc = (kind: string): Doc => ({
	kind,
	meta: {},
	units: [],
	headings: [],
	truncated: false,
	warnings: [],
});

/** Thrown by a reader when its own cap (characters, cells) is reached; the caller keeps what it has. */
export class CapError extends Error {
	readonly code = "limit";
	constructor(message: string) {
		super(message);
		this.name = "CapError";
	}
}

/** True for the errors that mean "a cap was reached" (the reader stops and keeps its text, flagged truncated). */
export const isCap = (e: unknown): boolean =>
	e instanceof CapError ||
	e instanceof InflateLimitError ||
	(e instanceof ZipError && (e.code === "limit" || e.code === "time"));

/** Every error a reader can meet, as the contract's `ReadError`. */
export const toReadError = (e: unknown): ReadError => {
	if (e instanceof ReadError) return e;
	const msg = e instanceof Error ? e.message : String(e);
	if (e instanceof ZipError) {
		switch (e.code) {
			case "limit":
				return new ReadError("limit", msg);
			case "time":
				return new ReadError("timeout", msg);
			case "encrypted":
				return new ReadError("encrypted", msg);
			case "method":
				return new ReadError("unsupported", msg);
			default:
				return new ReadError("corrupt", msg);
		}
	}
	if (e instanceof LimitError) return new ReadError(e.code === "time" ? "timeout" : "limit", msg);
	if (e instanceof CapError || e instanceof InflateLimitError) return new ReadError("limit", msg);
	if (/encrypted|password/i.test(msg)) return new ReadError("encrypted", msg);
	if (e instanceof RangeError && /string length|array length|allocation|out of memory/i.test(msg))
		return new ReadError("limit", msg);
	return new ReadError("corrupt", msg);
};

/**
 * Runs a reader body; whatever it throws leaves as a `ReadError`. Refuses input (bytes, or a byte source) above
 * the size limit first.
 */
export const guard = async (
	input: Uint8Array | ByteSource,
	ctx: ReadContext,
	body: () => FileReadResult | Promise<FileReadResult>,
): Promise<FileReadResult> => {
	const size = input instanceof Uint8Array ? input.length : input.size;
	if (size > ctx.limits.maxInputBytes) throw new ReadError("limit", "input too large");
	try {
		return await body();
	} catch (e) {
		throw toReadError(e);
	}
};

/** The synchronous form of `guard`, for readers that need no awaiting. */
export const guardSync = (bytes: Uint8Array, ctx: ReadContext, body: () => FileReadResult): FileReadResult => {
	if (bytes.length > ctx.limits.maxInputBytes) throw new ReadError("limit", "input too large");
	try {
		return body();
	} catch (e) {
		throw toReadError(e);
	}
};

// --- text helpers shared by the formats ---

/** A true ISO-8859-1 view (`TextDecoder("latin1")` is windows-1252 in the WHATWG spec, which is not byte-preserving). */
export const latin1 = (u8: Uint8Array): string => {
	const parts: string[] = [];
	for (let i = 0; i < u8.length; i += 8192) parts.push(String.fromCharCode(...u8.subarray(i, i + 8192)));
	return parts.join("");
};

export const bytesOfLatin1 = (s: string): Uint8Array => {
	const u = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
	return u;
};

const WORD = /[\p{L}\p{N}]+/gu;
const words = (t: string): string[] => t.toLowerCase().match(WORD) ?? [];

/** Several renderings of one body (plain, HTML, RTF): index the first, add another only when it brings words the first lacks. */
export const mergeBodies = (
	cands: readonly (string | null | undefined)[],
	{ minNew = 0.2, minWords = 6 }: { minNew?: number; minWords?: number } = {},
): string => {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const c of cands) {
		if (!c?.trim()) continue;
		const w = words(c);
		if (!out.length) {
			out.push(c);
			for (const x of w) seen.add(x);
			continue;
		}
		if (w.length < minWords) continue;
		let nw = 0;
		for (const x of w) if (!seen.has(x)) nw++;
		if (nw / w.length >= minNew) {
			out.push(c);
			for (const x of w) seen.add(x);
		}
	}
	return out.join("\n");
};

// --- units ---

/** Longest slice of a page-less text, in characters (about 420 words of Latin text; one page). */
export const SLICE_CHARS = 3000;

const PUNCT = new Set(Array.from(",;:)]}>/|&=", (c) => c.charCodeAt(0)));

const isBreak = (c: number): boolean =>
	c === 32 || c === 9 || c === 0x3000 || c === 0x3002 || c === 0xff0c || c === 0xff01 || c === 0xff1f;

/**
 * Cuts a long text into slices of at most `max` characters, at a line end when there is one in the second half,
 * else after a space or a CJK full stop, else anywhere. The line end or space at a cut is dropped, so joining
 * the slices with "\n" gives the same words.
 */
export const sliceText = (text: string, max = SLICE_CHARS): string[] => {
	if (text.length <= max) return [text];
	const out: string[] = [];
	let i = 0;
	const n = text.length;
	while (n - i > max) {
		const end = i + max;
		let cut = text.lastIndexOf("\n", end);
		let skip = 1;
		if (cut <= i + (max >> 1)) {
			cut = -1;
			for (let k = end; k > i + (max >> 1); k--) {
				const c = text.charCodeAt(k);
				if (isBreak(c)) {
					cut = k;
					skip = c === 32 || c === 9 || c === 0x3000 ? 1 : 0;
					if (!skip) cut = k + 1;
					break;
				}
			}
			// no space: after a punctuation mark (long code or data lines), so a word is not cut in two
			if (cut < 0)
				for (let k = end - 1; k > i + (max >> 1); k--)
					if (PUNCT.has(text.charCodeAt(k))) {
						cut = k + 1;
						skip = 0;
						break;
					}
			if (cut < 0) {
				cut = end;
				skip = 0;
				const c = text.charCodeAt(cut - 1);
				if (c >= 0xd800 && c < 0xdc00) cut--; // never split a surrogate pair
			}
		}
		out.push(text.slice(i, cut));
		i = cut + skip;
	}
	out.push(text.slice(i));
	return out;
};

export type ResultUnit = { label: string; text: string; extra?: string };

/** Collects units under the contract's caps: unit count, output characters, and the caller's `onUnit`. */
export class UnitSink {
	readonly units: FileUnit[] = [];
	truncated = false;
	private chars = 0;
	private stopped = false;
	private readonly ctx: ReadContext;

	constructor(ctx: ReadContext) {
		this.ctx = ctx;
	}

	get full(): boolean {
		return this.stopped;
	}

	/** Adds a unit numbered `n` (or the next number). False once the sink is full. */
	add(label: string, text: string, extra?: string, n?: number): boolean {
		if (this.stopped) return false;
		const lim = this.ctx.limits;
		if (this.units.length >= lim.maxUnits) {
			this.stop();
			return false;
		}
		let t = text;
		let x = extra;
		const room = lim.maxOutputChars - this.chars;
		if (t.length > room) {
			t = t.slice(0, Math.max(0, room));
			x = undefined;
			this.stop();
		} else if (x !== undefined && t.length + x.length > room) {
			x = x.slice(0, Math.max(0, room - t.length));
			this.stop();
		}
		this.chars += t.length + (x?.length ?? 0);
		const unit: FileUnit = { n: n ?? this.nextN(), label, text: t };
		if (x) unit.extra = x;
		this.units.push(unit);
		if (this.ctx.onUnit && this.ctx.onUnit(unit) === false) this.stop();
		return !this.stopped;
	}

	/** Adds a text, cut into slices when long; the slices are labelled by `sliceLabel(k)` from the second on. */
	addSliced(label: string, text: string, sliceLabel: (k: number) => string, extra?: string): boolean {
		const parts = sliceText(text);
		if (parts.length === 1) return this.add(label, text, extra);
		for (let k = 0; k < parts.length; k++)
			if (
				!this.add(
					k === 0 ? sliceLabel(1) : sliceLabel(k + 1),
					parts[k]!,
					k === parts.length - 1 ? extra : undefined,
				)
			)
				return false;
		return true;
	}

	private nextN(): number {
		const last = this.units[this.units.length - 1];
		return last ? Math.max(last.n, 0) + 1 : 1;
	}

	private stop(): void {
		this.stopped = true;
		this.truncated = true;
	}
}

/** Keys of the properties that are searchable text, in the order they are indexed. */
const META_TEXT = ["title", "creator", "subject", "keywords", "description", "publisher"] as const;

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** The contract's `FileMeta` from a document's properties. */
export const fileMeta = (m: DocMeta, count?: number): FileMeta => {
	const out: FileMeta = {};
	const title = str(m.title);
	if (title) out.title = title.trim();
	const author = str(m.creator) ?? str(m.author) ?? str(m.from);
	if (author) out.author = author.trim();
	const subject = str(m.subject);
	if (subject) out.subject = subject.trim();
	const keywords = str(m.keywords);
	if (keywords) out.keywords = keywords.trim();
	const created = str(m.created) ?? str(m.date);
	if (created) out.created = created.trim();
	const modified = str(m.modified);
	if (modified) out.modified = modified.trim();
	const language = str(m.language);
	if (language) out.language = language.trim();
	if (count !== undefined) out.count = count;
	return out;
};

/** The text of unit 0: the searchable properties, then the headings, then any extra lines (sheet names). */
export const metaText = (doc: Doc, extra: readonly string[] = []): string => {
	const o: string[] = [];
	for (const k of META_TEXT) {
		const v = doc.meta[k];
		if (typeof v === "string") o.push(v);
	}
	for (const h of doc.headings) o.push(h);
	for (const e of extra) o.push(e);
	return o.filter((s) => s !== "").join("\n");
};

/**
 * Unit 0 in two parts: what names the file (its title, headings, sheet names) and who made it or what is said
 * of it (author, subject, keywords, description, publisher), which counts less (a publisher named for التعليم).
 */
const metaParts = (doc: Doc, extra: readonly string[]): { own: string; props: string } => {
	// No title: the subject names it (a mail's subject).
	const named = typeof doc.meta.title === "string" && doc.meta.title ? "title" : "subject";
	const title = typeof doc.meta[named] === "string" ? doc.meta[named] : "";
	const own = [title, ...doc.headings, ...extra].filter((s) => s !== "").join("\n");
	const props = META_TEXT.filter((k) => k !== "title" && k !== named)
		.map((k) => doc.meta[k])
		.filter((v): v is string => typeof v === "string" && v !== "")
		.join("\n");
	return { own, props };
};

export type ResultOptions = {
	/** The contract's label of each unit. */
	label?: (u: DocUnit, i: number) => string;
	/** Cut long units into slices (page-less text). */
	slice?: boolean;
	/** Units whose text goes into unit 0 instead (sheet names). */
	toMeta?: (u: DocUnit) => boolean;
	count?: number;
	flags?: ReadFlag[];
};

/** Turns a document into the contract's result. */
export const toResult = (doc: Doc, ctx: ReadContext, kind: string, opts: ResultOptions = {}): FileReadResult => {
	const sink = new UnitSink(ctx);
	const extraMeta: string[] = [];
	const body: DocUnit[] = [];
	for (const u of doc.units) {
		if (opts.toMeta?.(u)) extraMeta.push(u.text);
		else body.push(u);
	}
	const mt = metaParts(doc, extraMeta);
	if (mt.own.trim() || mt.props.trim()) sink.add("properties", mt.own, mt.props || undefined, 0);
	const label = opts.label ?? ((u: DocUnit) => u.ref);
	for (let i = 0; i < body.length; i++) {
		const u = body[i]!;
		const l = label(u, i);
		const ok = opts.slice
			? sink.addSliced(l, u.text, (k) => (k === 1 ? l : `${l}, part ${k}`), u.notes)
			: sink.add(l, u.text, u.notes);
		if (!ok) break;
	}
	const flags: ReadFlag[] = [...(opts.flags ?? [])];
	if (doc.truncated || sink.truncated || body.some((u) => u.truncated)) flags.push("truncated");
	return { kind, meta: fileMeta(doc.meta, opts.count), units: sink.units, flags: [...new Set(flags)] };
};

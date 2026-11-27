import { imageReader } from "./image/reader";
import { ALL_OFFICE_READERS, LEGACY_READERS } from "./office";
import { pdfReader } from "./pdf/reader";
import { TEXT_READERS } from "./text";
import {
	DEFAULT_LIMITS,
	type FileReader,
	type FileReadResult,
	type ReadContext,
	ReadError,
	type ReadLimits,
} from "./types";

/**
 * The one place that knows how to turn a file's bytes into text: which reader takes which extension,
 * the stable code of each reader's kind (stored in the index), and the run of a reader under its
 * limits. Readers are pure modules listed here; nothing is loaded at run time. Pure.
 */

export { KIND_CODES, kindCode, kindName } from "./kinds";

export class ReaderRegistry {
	private readonly byExt = new Map<string, FileReader>();
	private readonly all: FileReader[] = [];

	/** Readers in order of preference: the first to claim an extension keeps it. */
	constructor(readers: readonly FileReader[] = []) {
		for (const r of readers) this.add(r);
	}

	add(reader: FileReader): void {
		if (this.all.some((r) => r.id === reader.id && r !== reader)) throw new Error(`two readers named ${reader.id}`);
		this.all.push(reader);
		for (const e of reader.exts) if (!this.byExt.has(e)) this.byExt.set(e, reader);
	}

	get readers(): readonly FileReader[] {
		return this.all;
	}

	/** Every extension some reader takes. */
	get extensions(): string[] {
		return [...this.byExt.keys()];
	}

	/** The reader for a file: by its extension, or by sniffing its first bytes when it has none. */
	forFile(ext: string, head?: Uint8Array): FileReader | null {
		const r = this.byExt.get(ext.toLowerCase());
		if (r) return r;
		if (!head) return null;
		return this.all.find((x) => x.sniff?.(head)) ?? null;
	}

	/** What stands for a reader's output in a file's signature: its id and version. */
	signatureOf(reader: FileReader | null): string {
		return reader ? `${reader.id}@${reader.version}` : "none";
	}
}

/**
 * The readers on by default, in order of preference: the text family (plain text, code, csv, json, canvas,
 * drawings), PDF, then Office, OpenDocument, ebooks, web pages, mail, subtitles, notebooks and BibTeX. One
 * reader per id and per extension: plain text and csv are the text family's (windows of the text and blocks
 * of rows with the header as its own unit), so the document readers' own text and csv readers are not listed.
 */
export const DEFAULT_READERS: readonly FileReader[] = [...TEXT_READERS, pdfReader, ...ALL_OFFICE_READERS];

/** The older formats (doc, xls, ppt, msg, mobi, iWork): built in, off by default. */
export { LEGACY_READERS };

/** Pictures, for OCR only (see `imageReader`): listed while scan and image search is on. */
export { imageReader };

/** The readers Jet has, in order of preference; the older formats and pictures only when asked for. */
export const defaultRegistry = (opts: { legacy?: boolean; images?: boolean } = {}): ReaderRegistry =>
	new ReaderRegistry([
		...DEFAULT_READERS,
		...(opts.legacy ? LEGACY_READERS : []),
		...(opts.images ? [imageReader] : []),
	]);

/** A reader's run that failed: the code, and whether the reader broke its contract (threw something else). */
export type ReadFailure = { code: ReadError["code"] | "bug"; message: string };

/**
 * Run a reader under limits: the input cap is checked first, the deadline is set, and anything thrown
 * that is not a `ReadError` is reported as a bug of the reader (never retried as if the file were bad).
 */
export const runReader = async (
	reader: FileReader,
	bytes: Uint8Array,
	ext: string,
	limits: ReadLimits = DEFAULT_LIMITS,
	now: () => number = () => performance.now(),
): Promise<FileReadResult | ReadFailure> => {
	if (bytes.length > limits.maxInputBytes) return { code: "limit", message: "file too large" };
	const ctx: ReadContext = { limits, deadline: now() + limits.timeMs, ext };
	try {
		const r = await reader.read(bytes, ctx);
		if (!r || !Array.isArray(r.units)) return { code: "bug", message: "no units" };
		return r;
	} catch (e) {
		if (e instanceof ReadError) return { code: e.code, message: e.message };
		return { code: "bug", message: e instanceof Error ? e.name : "throw" };
	}
};

export const isFailure = (r: FileReadResult | ReadFailure): r is ReadFailure => "code" in r && !("units" in r);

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

/**
 * Kind codes as the index stores them (a byte per file). Never renumbered: a code is in every saved
 * index. New readers take a new number; an id not listed here is "other" (0).
 */
export const KIND_CODES: Readonly<Record<string, number>> = {
	other: 0,
	text: 1,
	code: 2,
	csv: 3,
	json: 4,
	canvas: 5,
	excalidraw: 6,
	pdf: 10,
	docx: 11,
	xlsx: 12,
	pptx: 13,
	odf: 14,
	epub: 15,
	fb2: 16,
	rtf: 17,
	html: 18,
	eml: 19,
	mbox: 20,
	subtitles: 21,
	ipynb: 22,
	bib: 23,
	tex: 24,
	doc: 30,
	xls: 31,
	ppt: 32,
	msg: 33,
	mobi: 34,
	iwork: 35,
	image: 40,
};

export const kindCode = (id: string): number => KIND_CODES[id] ?? 0;
export const kindName = (code: number): string =>
	Object.entries(KIND_CODES).find(([, c]) => c === code)?.[0] ?? "other";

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

/** The readers Jet has, in order of preference. */
export const defaultRegistry = (): ReaderRegistry => new ReaderRegistry(TEXT_READERS);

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

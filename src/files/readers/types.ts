/**
 * The contract every file reader keeps. A reader turns the bytes of one file into units:
 * one unit per page, slide, sheet block or chapter slice, so a hit can say "page 37 of 214"
 * and open there. Readers are pure: no Obsidian API, no DOM, no network, no Node. They run
 * inside a killable extraction worker and must respect the limits they are given.
 */

/** One searchable piece of a file. */
export type FileUnit = {
	/** 1-based position: page, slide, sheet or chapter number. 0 is the file's metadata unit. */
	n: number;
	/** What a result shows for this unit, for example "page 37", "slide 4", "Sheet2", "chapter 3". */
	label: string;
	text: string;
	/** Text that belongs to the unit but is not its body: speaker notes, comments. */
	extra?: string;
};

/** Document properties, when the format has them. */
export type FileMeta = {
	title?: string;
	author?: string;
	subject?: string;
	keywords?: string;
	/** ISO dates, as the file states them. */
	created?: string;
	modified?: string;
	/** BCP 47 tag, when the file declares one. */
	language?: string;
	/** Pages, slides or sheets in the whole file, even when fewer units were read. */
	count?: number;
};

/** What the reader noticed about the file. Flags never stop a read; errors do. */
export type ReadFlag =
	/** Stopped at a limit: the units hold part of the file. */
	| "truncated"
	/** Some pages have no text layer (scans). Their numbers are in `ocrPages`. */
	| "needs-ocr"
	/** The text layer looks like glyph soup (unreadable fonts). Those pages are also in `ocrPages`. */
	| "garbled"
	/** The text encoding was not declared and was detected from the bytes. */
	| "encoding-detected"
	/** Encrypted, but readable without a password (empty user password). */
	| "encrypted-open";

export type FileReadResult = {
	/** The reader's id (see `FileReader.id`). */
	kind: string;
	meta: FileMeta;
	units: FileUnit[];
	flags: ReadFlag[];
	/** Pages (unit numbers) that only OCR can read. */
	ocrPages?: number[];
};

/** Hard limits. A reader checks them as it goes and throws `ReadError("limit")` or stops with "truncated". */
export type ReadLimits = {
	/** Largest input accepted, in bytes. */
	maxInputBytes: number;
	/** Most text returned for the whole file, in characters. */
	maxOutputChars: number;
	/** Most units returned. */
	maxUnits: number;
	/** Most bytes any decompression may produce in total (zip, flate, LZ). */
	maxInflatedBytes: number;
	/** Wall-clock budget for the whole read, in milliseconds. */
	timeMs: number;
};

export const DEFAULT_LIMITS: ReadLimits = {
	maxInputBytes: 200 * 1024 * 1024,
	maxOutputChars: 20 * 1024 * 1024,
	maxUnits: 20_000,
	maxInflatedBytes: 512 * 1024 * 1024,
	timeMs: 60_000,
};

export type ReadContext = {
	limits: ReadLimits;
	/** `performance.now()` value after which the reader must stop. */
	deadline: number;
	/** The file's extension, lower case, without the dot. */
	ext: string;
	/** Optional: each unit as soon as it is ready. Returning false stops the read ("truncated"). */
	onUnit?: (unit: FileUnit) => boolean | void;
};

export type ReadErrorCode =
	/** A limit was hit before any useful text came out. */
	| "limit"
	/** The deadline passed. */
	| "timeout"
	/** The bytes are not a valid file of this kind. */
	| "corrupt"
	/** Needs a password. */
	| "encrypted"
	/** A valid file of a variant this reader does not handle. */
	| "unsupported";

export class ReadError extends Error {
	readonly code: ReadErrorCode;
	constructor(code: ReadErrorCode, message?: string) {
		super(message ?? code);
		this.name = "ReadError";
		this.code = code;
	}
}

/**
 * Random access to a file's bytes, for readers that need only parts of a large file (a scan's text
 * objects, not its images). Synchronous: in the extraction worker each read is a ranged request (or a
 * slice of bytes already held), served from a small block cache.
 */
export type ByteSource = {
	/** Length of the file in bytes. */
	readonly size: number;
	/** The bytes in [offset, offset + length), cut at the end of the file. */
	read(offset: number, length: number): Uint8Array;
};

export type FileReader = {
	/** Stable id, also the `kind:` filter value family, for example "pdf", "docx", "text". */
	readonly id: string;
	/** Bump when the reader's output changes: files read by an older version are read again. */
	readonly version: number;
	/** Extensions this reader takes, lower case, without the dot. */
	readonly exts: readonly string[];
	/** Optional check of the first bytes, for files whose extension lies. */
	sniff?(head: Uint8Array): boolean;
	read(bytes: Uint8Array, ctx: ReadContext): FileReadResult | Promise<FileReadResult>;
	/**
	 * Optional: the same read from a byte source. The pool uses it for files of several megabytes and
	 * more, so the whole file is never held; smaller files always go to `read`. A source read that fails
	 * throws (the pool reports it); the reader lets that error through.
	 */
	readSource?(src: ByteSource, ctx: ReadContext): FileReadResult | Promise<FileReadResult>;
};

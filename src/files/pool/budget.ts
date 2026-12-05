import { READER_CATALOG } from "../readers/catalog";
import type { ReadLimits } from "../readers/types";

/**
 * The per-file budgets the pool passes to readers as `ReadLimits`. These, not bytes, protect the
 * machine: wall time, pages (units), text out and decompressed bytes. The input cap is the user's
 * "Skip files larger than" (200 MB by default), never more than one buffer can hold. And what each read
 * takes in its worker's memory (`readCost`), by family and size, against the reads' budget (`READ_BUDGET`).
 */

export const MB = 1024 * 1024;
/** "Skip files larger than", by default. */
export const DEFAULT_MAX_FILE_BYTES = 200 * MB;
/** One ArrayBuffer cannot be larger (measured: 2,046 MiB); readers take the file as one buffer. */
export const HARD_MAX_FILE_BYTES = 2000 * MB;
/** The main thread's `readBinary` fallback is used only below this (it holds the whole file there). */
export const FALLBACK_MAX_BYTES = 50 * MB;

export const FILE_LIMITS: ReadLimits = {
	maxInputBytes: DEFAULT_MAX_FILE_BYTES,
	maxOutputChars: 5 * MB,
	maxUnits: 6_000,
	maxInflatedBytes: 512 * MB,
	timeMs: 20_000,
};

/** A Retry from the Skipped files list gives a slow file this long. */
export const RETRY_TIME_MS = 90_000;

export type BudgetOptions = {
	/** "Skip files larger than", in bytes; Infinity for no limit. */
	maxFileBytes?: number;
	/** Index anyway: the size limit is lifted for this file. */
	anyway?: boolean;
	/** A user's Retry: a longer time budget. */
	retry?: boolean;
	/** Overrides (tests, settings). */
	limits?: Partial<ReadLimits>;
};

/** The size limit in force: the user's, capped by what one buffer holds. */
export const sizeLimit = (o: BudgetOptions = {}): number =>
	Math.min(o.anyway ? Infinity : (o.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES), HARD_MAX_FILE_BYTES);

export const limitsFor = (o: BudgetOptions = {}): ReadLimits => {
	const l: ReadLimits = { ...FILE_LIMITS, ...o.limits, maxInputBytes: sizeLimit(o) };
	if (o.retry) l.timeMs = Math.max(l.timeMs, RETRY_TIME_MS);
	return l;
};

/** Families that read at one speed. */
export type RateClass = "pdf" | "office" | "sheet" | "text";

/** Each reader's family, by its id (see `READER_CATALOG`); readers not named read as text does. */
export const FAMILY_OF_READER: Readonly<Record<string, RateClass>> = {
	pdf: "pdf",
	xlsx: "sheet",
	xls: "sheet",
	...Object.fromEntries(
		"docx pptx odf epub fb2 rtf html tex eml mbox subtitles ipynb bib doc ppt msg mobi iwork"
			.split(" ")
			.map((id) => [id, "office" as const]),
	),
};
/**
 * The spreadsheets of readers that also read other kinds, by extension: the OpenDocument reader's (an "s" for
 * sheet: ods, ots, fods) and iWork's Numbers. A test holds them to those readers' own lists.
 */
export const SHEET_EXTS: ReadonlySet<string> = new Set([
	...(READER_CATALOG.find((r) => r.id === "odf")?.exts ?? []).filter((e) => /^f?o[dt]s$/.test(e)),
	"numbers",
]);
/** Every extension the readers take, with its family. */
const FAMILY = new Map<string, RateClass>(
	READER_CATALOG.flatMap((r) =>
		r.exts.map((e): [string, RateClass] => [e, SHEET_EXTS.has(e) ? "sheet" : (FAMILY_OF_READER[r.id] ?? "text")]),
	),
);
/** OpenDocument files of one XML file, not zipped (a test holds this to the flat reader's own list). */
const FLAT_XML = new Set(["fodt", "fods", "fodp"]);

export const rateClass = (ext: string): RateClass => FAMILY.get(ext.toLowerCase()) ?? "text";

/**
 * What one read takes in its worker, MB, by family: per file, per MB of the file, at most.
 *
 * Measured: the most one read added to its worker's heap, by size band, on the 1,174 files of a test vault
 * (90th percentile): PDFs 34 MB below 1 MB, 52 MB at 2 to 4 MB, 68 MB from 8 MB (read by ranges, so no more
 * for a larger file; 60 MB for one of 195 MB); spreadsheets 16 MB below 1 MB, 60 MB at 2 to 4 MB, 112 MB at
 * 4 to 8 MB (and less above: reading stops at the output cap); Word 5 MB below 1 MB, 22 MB at 1 to 2 MB, 47 MB
 * for one of 20 MB; pictures and text about three times their size. Generated legacy Excel and OpenDocument
 * sheets take less than spreadsheets (43 MB for 6.5 MB, 36 MB for 8.4 MB), OpenDocument text what Word does.
 */
const MEMORY: Readonly<Record<RateClass, { base: number; perMB: number; max: number }>> = {
	pdf: { base: 30, perMB: 5, max: 70 },
	office: { base: 5, perMB: 8, max: 60 },
	sheet: { base: 10, perMB: 15, max: 110 },
	text: { base: 1, perMB: 3, max: Infinity },
};

/** Files of this size and more are read from a byte source when their reader takes one (`readSource`). */
export const SOURCE_MIN_BYTES = 8 * MB;
/**
 * The readers that take a byte source (a test holds this to the readers themselves): PDFs, and the zipped
 * Office files, whose parts are fetched as they are read. Flat OpenDocument files are one XML text, read whole
 * even from a source.
 */
export const RANGED_READERS: ReadonlySet<string> = new Set(["pdf", "docx", "xlsx", "pptx", "epub", "odf"]);
const RANGED = new Set(
	READER_CATALOG.filter((r) => RANGED_READERS.has(r.id)).flatMap((r) => r.exts.filter((e) => !FLAT_XML.has(e))),
);

/** Whether a file of this kind and size is read by ranges, not held whole, when ranges work here. */
export const readsByRanges = (ext: string, size: number): boolean =>
	size >= SOURCE_MIN_BYTES && RANGED.has(ext.toLowerCase());

/**
 * What the reads running at once may take, by their costs (`readCost`): three of the largest PDFs, or two
 * of the largest spreadsheets. A read that costs more than is left waits; smaller ones pass it. A soft
 * target: the costs are what the reads were measured to add, not the garbage a worker has yet to collect.
 */
export const READ_BUDGET = 220 * MB;

/**
 * A read that does not fit what is left of the budget is passed by at most this many cheaper ones (twice the
 * most workers: those running beside it when it came, and as many again); then nothing new starts until it
 * fits. Without a bound, a 12 MB spreadsheet fourth among 300 PDFs of 20 MB started after 299 of them.
 */
export const MAX_PASSES = 6;

/**
 * What reading a file of this kind and size takes in its worker, in bytes (see `MEMORY` and `READ_BUDGET`). A
 * file read whole is held whole: it costs at least its own bytes, however the reader's growth is capped.
 */
export const readCost = (ext: string, size: number, ranged = readsByRanges(ext, size)): number => {
	const e = ext.toLowerCase();
	// A flat OpenDocument file is one XML text, decoded whole: it takes what a text file does (measured: 142 MB
	// for a flat spreadsheet of 72 MB, 86 MB for a flat document of 24 MB).
	const m = MEMORY[FLAT_XML.has(e) ? "text" : rateClass(e)];
	const mb = size / MB;
	const grown = Math.min(m.max, m.base + mb * m.perMB);
	return (ranged ? grown : Math.max(grown, mb + m.base)) * MB;
};

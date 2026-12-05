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

const SHEETS = new Set(["xlsx", "xlsm", "xltx", "ods", "fods", "xls", "numbers"]);
/** OpenDocument files of one XML file, not zipped. */
const FLAT_XML = new Set(["fodt", "fods", "fodp"]);
const OFFICE = new Set([
	"docx",
	"docm",
	"dotx",
	"pptx",
	"pptm",
	"ppsx",
	"potx",
	"odt",
	"odp",
	"fodt",
	"fodp",
	"epub",
	"fb2",
	"rtf",
	"html",
	"htm",
	"xhtml",
	"eml",
	"mbox",
	"srt",
	"vtt",
	"ipynb",
	"bib",
	"tex",
	"doc",
	"ppt",
	"msg",
	"mobi",
	"azw3",
	"pages",
	"key",
]);

export const rateClass = (ext: string): RateClass => {
	const e = ext.toLowerCase();
	if (e === "pdf") return "pdf";
	if (SHEETS.has(e)) return "sheet";
	if (OFFICE.has(e)) return "office";
	return "text";
};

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
	text: { base: 1, perMB: 3, max: 150 },
};

/**
 * What the reads running at once may take, by their costs (`readCost`): three of the largest PDFs, or two
 * of the largest spreadsheets. A read that costs more than is left waits; smaller ones pass it.
 */
export const READ_BUDGET = 220 * MB;

/** What reading a file of this kind and size takes in its worker, in bytes (see `MEMORY` and `READ_BUDGET`). */
export const readCost = (ext: string, size: number): number => {
	const e = ext.toLowerCase();
	// A flat OpenDocument file is one XML text, decoded whole: it takes what a text file does (measured: 142 MB
	// for a flat spreadsheet of 72 MB, 86 MB for a flat document of 24 MB).
	const m = MEMORY[FLAT_XML.has(e) ? "text" : rateClass(e)];
	return Math.min(m.max, m.base + (size / MB) * m.perMB) * MB;
};

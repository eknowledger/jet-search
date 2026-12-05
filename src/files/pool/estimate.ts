import { DEFAULT_MAX_FILE_BYTES, MB } from "./budget";

/**
 * The estimate before Files reads a vault (the confirm screen) and of the work left (progress): files
 * and bytes by kind, the time as a range, and the disk the index will take. Pure: a list of extensions
 * and sizes in, numbers out; the window words them.
 *
 * Time = per file + per MB, by family (two per-file terms, below and above 1 MB: a table fitted on big
 * files prices thousands of tiny ones wrongly). Reading runs on the pool's workers; indexing on the doc
 * worker alone, at the same time, so the wall time is the longer of the two; and the reads side by side
 * stay within a memory budget (`READ_BUDGET`, each priced by `readCost`), so a vault of large files reads
 * fewer at once than the pool has workers. The table's typical error is
 * about 16% and its 90th percentile about 62%, so the time is shown as a range: x0.6 to x1.6 of the
 * central value before the start, narrowing as the work goes (x0.7 to x1.3 at half way). A measured speed
 * on this computer replaces the table's only when it differs by more than x1.5 (a small sample is noisier
 * than the table when the table is right).
 */

/** Families that read at one speed. */
export type RateClass = "pdf" | "office" | "sheet" | "text";

type Rate = {
	/** Per file below 1 MB, per file from 1 MB, per MB (ms, one thread). */
	small: number;
	big: number;
	perMB: number;
	/** Text out per byte in (for the index's size and the indexing time). */
	text: number;
	/** What one read takes in its worker, MB: per file, per MB of the file, at most. */
	mem: { base: number; perMB: number; max: number };
};

/**
 * Measured on Apple Silicon, one thread, files in memory: PDF 46 MB/s and 312 tiny files/s; Word,
 * slides and ebooks 18.5 MB/s and 301 files/s; spreadsheets 12.2 MB/s and 76 files/s; text 308 MB/s.
 * Text per byte: PDFs about 3% (5,000 PDFs of 10.2 GB held about 310 MB of text); Office and sheets are
 * assumptions (zipped XML), text files are all text.
 *
 * Memory: the most one read added to its worker's heap, by size band, on the 1,174 files of a test vault
 * (90th percentile): PDFs 34 MB below 1 MB, 52 MB at 2 to 4 MB, 68 MB from 8 MB (read by ranges, so no more
 * for a larger file; 60 MB for one of 195 MB); spreadsheets 16 MB below 1 MB, 60 MB at 2 to 4 MB, 112 MB at
 * 4 to 8 MB (and less above: reading stops at the output cap); Word 5 MB below 1 MB, 22 MB at 1 to 2 MB, 47 MB
 * for one of 20 MB; pictures and text about three times their size. Generated legacy Excel and OpenDocument
 * sheets take less than spreadsheets (43 MB for 6.5 MB, 36 MB for 8.4 MB), OpenDocument text what Word does.
 */
export const RATES: Readonly<Record<RateClass, Rate>> = {
	pdf: { small: 3.2, big: 20, perMB: 21.7, text: 0.03, mem: { base: 30, perMB: 5, max: 70 } },
	office: { small: 3.3, big: 10, perMB: 54, text: 0.25, mem: { base: 5, perMB: 8, max: 60 } },
	sheet: { small: 13, big: 30, perMB: 82, text: 0.3, mem: { base: 10, perMB: 15, max: 110 } },
	text: { small: 0.3, big: 1, perMB: 3.2, text: 1, mem: { base: 1, perMB: 3, max: 150 } },
};

/**
 * What the reads running at once may take, by their costs (`readCost`): three of the largest PDFs, or two
 * of the largest spreadsheets. A read that costs more than is left waits; smaller ones pass it.
 */
export const READ_BUDGET = 220 * MB;
/** Reads running side by side under the budget go this much slower each (as two or three workers do). */
const PARALLEL_EFFICIENCY = 0.85;

/**
 * The least wall time of reads within the budget, from each read's time times its cost, summed (in any unit
 * of time times bytes): however many workers, no more than the budget is read at once.
 */
export const memoryTime = (timeTimesCost: number): number => timeTimesCost / (READ_BUDGET * PARALLEL_EFFICIENCY);

/** Reading bytes from disk (worker fetch: 2.3 GB/s). */
const DISK_MS_PER_MB = 0.43;
/** Tokenizing and building segments on the doc worker: 55 MB of text in about 7 s. */
export const INDEX_MS_PER_TEXT_MB = 120;
/** Index (26% of the text) plus the deflated text store (39%). */
const DISK_PER_TEXT = 0.65;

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

/** One thread's time to read a file of this kind and size (the table, before any calibration). */
export const readMs = (ext: string, size: number): number => {
	const r = RATES[rateClass(ext)];
	const mb = size / MB;
	return (size < MB ? r.small : r.big) + mb * (r.perMB + DISK_MS_PER_MB);
};

/** What reading a file of this kind and size takes in its worker, in bytes (see `RATES` and `READ_BUDGET`). */
export const readCost = (ext: string, size: number): number => {
	const e = ext.toLowerCase();
	// A flat OpenDocument file is one XML text, decoded whole: it takes what a text file does (measured: 142 MB
	// for a flat spreadsheet of 72 MB, 86 MB for a flat document of 24 MB).
	const m = RATES[FLAT_XML.has(e) ? "text" : rateClass(e)].mem;
	return Math.min(m.max, m.base + (size / MB) * m.perMB) * MB;
};

/** The speeds the window offers: workers and how much of the time they work. */
export type Speed = "gently" | "balanced" | "fast";
/** Wall time = CPU time x this (Gently: one worker, half the time; Balanced: two; Fast: three, 12+ cores). */
const SPEED_FACTOR: Readonly<Record<Speed, number>> = { gently: 2, balanced: 1 / 1.7, fast: 1 / 2.4 };

export type TimeRange = { low: number; mid: number; high: number };

export type EstimateItem = { path: string; size: number };

export type EstimateOptions = {
	/** "Skip files larger than": bigger files are counted apart (only their names are indexed). */
	maxFileBytes?: number;
	/** Measured / table, from files read on this computer (see `calibrate`). */
	calibration?: number;
	/** Part of the work already done, 0 to 1: the range narrows. */
	done?: number;
};

export type Estimate = {
	files: number;
	bytes: number;
	/** By family, largest first. */
	kinds: Array<{ kind: RateClass; files: number; bytes: number }>;
	/** By extension (the window groups them by its own labels). */
	exts: Record<string, { files: number; bytes: number }>;
	/** Over the size limit: not read (their names are searchable). */
	over: { files: number; bytes: number };
	/** One thread's time: reading (on the pool) and indexing (on the doc worker), ms. */
	cpu: { read: number; index: number };
	/** Wall time at each speed, ms, rounded as shown. */
	time: Record<Speed, TimeRange>;
	/** Disk the index and the text store will take, bytes. */
	disk: { low: number; mid: number; high: number };
};

const extOf = (path: string): string => {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The range around a central value: x0.6 to x1.6 before the start, narrower as the work goes. */
export const rangeFactors = (done = 0): [number, number] =>
	done >= 0.5 ? [0.7, 1.3] : done >= 0.25 ? [0.6, 1.4] : done >= 0.1 ? [0.6, 1.5] : [0.6, 1.6];

/** Rounded as shown: to 10 s under 2 minutes, to the minute under an hour, to 5 minutes above. */
export const roundMs = (ms: number): number => {
	const step = ms < 120_000 ? 10_000 : ms < 3_600_000 ? 60_000 : 300_000;
	return Math.max(step, Math.round(ms / step) * step);
};

/**
 * The calibration to apply: measured over predicted, only from 20 files on and only outside x0.67 to
 * x1.5 (inside it the table is better than a small sample).
 */
export const calibrate = (measuredMs: number, predictedMs: number, files: number): number => {
	if (files < 20 || predictedMs <= 0) return 1;
	const r = measuredMs / predictedMs;
	return r < 0.67 || r > 1.5 ? r : 1;
};

export const estimateWork = (items: readonly EstimateItem[], o: EstimateOptions = {}): Estimate => {
	const limit = o.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
	const cal = o.calibration ?? 1;
	const kinds = new Map<RateClass, { kind: RateClass; files: number; bytes: number }>();
	const exts: Record<string, { files: number; bytes: number }> = {};
	const over = { files: 0, bytes: 0 };
	let files = 0;
	let bytes = 0;
	let read = 0;
	/** Each read's time by its memory, summed (ms x bytes). */
	let held = 0;
	let text = 0;
	for (const it of items) {
		if (it.size > limit) {
			over.files++;
			over.bytes += it.size;
			continue;
		}
		const ext = extOf(it.path);
		const k = rateClass(ext);
		const kk = kinds.get(k) ?? { kind: k, files: 0, bytes: 0 };
		kk.files++;
		kk.bytes += it.size;
		kinds.set(k, kk);
		const e = (exts[ext] ??= { files: 0, bytes: 0 });
		e.files++;
		e.bytes += it.size;
		files++;
		bytes += it.size;
		const ms = readMs(ext, it.size);
		read += ms;
		held += ms * readCost(ext, it.size);
		text += it.size * RATES[k].text;
	}
	read *= cal;
	// The reads' memory over their time, against the budget: what the workers can do side by side at most.
	const byMemory = memoryTime(held * cal);
	const index = (text / MB) * INDEX_MS_PER_TEXT_MB;
	const [lo, hi] = rangeFactors(o.done);
	const time = {} as Record<Speed, TimeRange>;
	for (const s of ["gently", "balanced", "fast"] as const) {
		// Gently also indexes half the time; the faster speeds index on the doc worker as reads go.
		const mid = s === "gently" ? Math.max(read, index) * 2 : Math.max(read * SPEED_FACTOR[s], byMemory, index);
		time[s] = { low: roundMs(mid * lo), mid: roundMs(mid), high: roundMs(mid * hi) };
	}
	const disk = text * DISK_PER_TEXT;
	return {
		files,
		bytes,
		kinds: [...kinds.values()].sort((a, b) => b.bytes - a.bytes),
		exts,
		over,
		cpu: { read, index },
		time,
		disk: { low: disk * 0.6, mid: disk, high: disk * 1.6 },
	};
};

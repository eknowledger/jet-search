import type { ReadLimits } from "../readers/types";

/**
 * The per-file budgets the pool passes to readers as `ReadLimits`. These, not bytes, protect the
 * machine: wall time, pages (units), text out and decompressed bytes. The input cap is the user's
 * "Skip files larger than" (200 MB by default), never more than one buffer can hold.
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

import type { ReadErrorCode } from "../readers/types";

/**
 * Why a file is not (fully) searchable: one stable code per reason, shown in the Skipped files list and
 * counted (codes and counts only) in a support report. The pool and the router only ever store these.
 */
export type SkipReason =
	/** Larger than "Skip files larger than" (or than one buffer can hold). */
	| "over-size"
	/** A reader limit stopped it before any useful text came out (pages, unzip size: bombs end here). */
	| "over-limit"
	/** Partly searchable: the text cap was reached; the first part is in the index. */
	| "over-text"
	/** It ran past its time budget (the reader stopped itself, or the watchdog stopped it twice). */
	| "timeout"
	/** Reading it stopped the reader (the worker or the whole window died) twice. */
	| "crashed"
	/** The reader broke its contract on this file (threw something that is not a typed error). */
	| "reader-bug"
	/** Not a valid file of its kind: damaged, cut short. */
	| "corrupt"
	/** Needs a password. */
	| "password"
	/** A valid file of a variant no reader handles yet. */
	| "unsupported"
	/** Could not be opened: gone, locked, no permission. */
	| "unreadable"
	/** No text at all (pictures, drawings, an empty file). Its name stays searchable. */
	| "no-text"
	/** Some or all pages hold only pictures of text: OCR can read them. */
	| "ocr-needed"
	/** No reader takes its extension. */
	| "no-reader"
	/** You chose Never index for it: its text is not read, its name stays searchable. */
	| "never";

export const SKIP_REASONS: readonly SkipReason[] = [
	"over-size",
	"over-limit",
	"over-text",
	"timeout",
	"crashed",
	"reader-bug",
	"corrupt",
	"password",
	"unsupported",
	"unreadable",
	"no-text",
	"ocr-needed",
	"no-reader",
	"never",
];

/** The reason a reader's typed error stands for. */
export const reasonOfReadError = (code: ReadErrorCode | "bug"): SkipReason => {
	switch (code) {
		case "limit":
			return "over-limit";
		case "timeout":
			return "timeout";
		case "corrupt":
			return "corrupt";
		case "encrypted":
			return "password";
		case "unsupported":
			return "unsupported";
		case "bug":
			return "reader-bug";
	}
};

/**
 * The row state a reason leaves: "skipped" for a rule or a limit (raising it, or Index anyway, reads the
 * file), "failed" for something about the file itself. Reasons of a file that is indexed in part
 * (over-text, ocr-needed, no-text) keep it "indexed".
 */
export const stateOfReason = (r: SkipReason): "skipped" | "failed" | "indexed" => {
	switch (r) {
		case "over-size":
		case "over-limit":
		case "timeout":
		case "no-reader":
		case "never":
			return "skipped";
		case "over-text":
		case "no-text":
		case "ocr-needed":
			return "indexed";
		default:
			return "failed";
	}
};

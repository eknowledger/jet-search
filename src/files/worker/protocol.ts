import type { StemLanguage } from "../../engine/stem";
import type { Sort } from "../../modal/jet-modal";
import type { RankLists } from "../../pins/ranks";
import type { FileKeep } from "../keep";
import type { DocMeaningInfo, DocMeaningMark, DocMeaningStats } from "../meaning/types";
import type { FoundLang } from "../ocr/detect";
import type { Estimate } from "../pool/estimate";
import type { PoolStats } from "../pool/pool";
import type { SkipReason } from "../pool/reasons";
import type { FileUnit } from "../readers/types";
import type { FileState } from "./store";

/** Messages between the main thread and the doc worker (none are shared with the notes worker). */

/** A file as discovery sees it: path, stat, and where the worker fetches its bytes. */
/** A vault file as the window tells the worker of it; `ctime`, when it was created (the vault's stat says it). */
export type DocItem = { path: string; size: number; mtime: number; ctime?: number; url?: string };

export type DocHitOut = {
	path: string;
	/** The reader's kind ("pdf", "text"…). */
	kind: string;
	score: number;
	matched: number;
	/** Query words the file holds as typed (not only a word form, a prefix or a near spelling). */
	exact?: number;
	/** Typo edits of its best word matches, summed: above 0, a word is only there as a near spelling. */
	edits?: number;
	/** Pages (or windows) in the file. */
	pages: number;
	/** Its best units: number (0 is the name or the properties; `props`: the properties) and score. */
	units: Array<{ n: number; score: number; props?: true }>;
	/** When the search went by meaning: how this file was found ("by meaning" badge), and where. */
	meaning?: DocMeaningMark;
};

export type DocStats = {
	files: number;
	indexed: number;
	queued: number;
	reading: number;
	failed: number;
	skipped: number;
	segments: number;
	bytes: number;
	/** Whether this window writes the index (one writer per vault). */
	writer: boolean;
	/** Reading everything again (Rebuild): the old entries answer until each file's new one lands. */
	rebuilding?: boolean;
	/** New reads wait (Pause). */
	paused?: boolean;
	/** When the index last changed (ms since 1970), or null before the first commit of this session. */
	updatedAt?: number | null;
	/** Moves on each time the files a list finds, or their times, change (a catch-up that brings creation times too). */
	listed?: number;
	/** The extraction pool: workers, files being read and their progress, watchdog stops. */
	pool?: PoolStats;
	/** Files by meaning, when it is on. */
	meaning?: DocMeaningStats;
	/** Pages (of PDFs) and pictures only OCR can read, and how many of them OCR has done. */
	ocr?: { pages: number; images: number; done: number };
	/** Files that changed while they were read (a sync in progress, an online-only file): waiting for sync. */
	syncing?: number;
};

/**
 * One line of a file for a hit: the unit's number (`n`, 0 = name and properties) and label ("page 37"),
 * `of` = pages (units) in the file, the line and its marked ranges. A PDF's page asked with a width (the preview):
 * the lines of it that hold the words, one below the other (as many as the width has lines of 160).
 */
export type DocExcerpt = {
	path: string;
	n: number;
	label: string;
	of: number;
	text: string;
	marks: Array<[number, number]>;
};

/** A row of the Skipped files list. `state` "indexed" means partly searchable (over-text, no-text, ocr-needed). */
export type SkippedFile = {
	path: string;
	size: number;
	mtime: number;
	kind: string;
	/** "queued" with reason "changing": waiting for sync (it changed while it was read; Jet looks again). */
	state: "failed" | "skipped" | "indexed" | "queued";
	reason: SkipReason | "changing";
};

/** Settings the doc worker follows. */
export type DocConfig = {
	/** "Skip files larger than", in bytes (never more than `HARD_MAX_FILE_BYTES` is read, whatever is sent). */
	maxFileBytes?: number;
	/** Extraction workers (1 to 3); by default a quarter of the cores. */
	workers?: number;
	/** The older formats (doc, xls, ppt, msg, mobi, iWork) are on: also read inside Office files. Off by default. */
	legacy?: boolean;
	/** Never index: these files' text is not read; their names stay searchable. */
	never?: string[];
	/** The languages whose word forms a word also finds ("recalls" finds "recall"), as for notes. */
	stemming?: StemLanguage[];
	/** The window can tell a file stored online only: ask before each read (macOS). */
	onlineOnly?: boolean;
	/** The pinned files and the files and folders ranked lower: at the open, then when they change. */
	ranks?: RankLists;
	/**
	 * The index failed to open again and again: a failure of its postings files is taken for files
	 * missing, those segments left out and their files read again (files that work are used as ever).
	 * Only where the worker writes: a window that only reads fails and is tried again.
	 */
	lastResort?: boolean;
};

/** OCR's text for some pages of a file (or a picture's unit 1), and the pages it has done (text found or not). */
export type OcrCommit = {
	path: string;
	size: number;
	mtime: number;
	units: FileUnit[];
	done: number[];
	/** What read them (OCR's version and models): pages read by something else are read again. */
	sig?: string;
};

/** A file whose pages wait for OCR: the pages still to read and whether it is a picture (unit 1). */
export type OcrTodo = { path: string; size: number; mtime: number; pages: number[]; image: boolean };

/** One file's row, for Explain ("A file I expected"). */
export type DocFileState = {
	state: FileState;
	reason?: SkipReason;
	size: number;
	pages?: number;
	/** When its text was last read (ms since 1970). */
	readAt?: number;
};

export type DocRequest =
	/** `poolCode` is the extraction worker's source: the doc worker starts its pool from it. */
	| { op: "docs:open"; vaultId: string; poolCode?: string; config?: DocConfig }
	| { op: "docs:config"; config: DocConfig }
	| { op: "docs:diff"; items: DocItem[]; done: boolean }
	| { op: "docs:changed"; items: DocItem[] }
	| { op: "docs:deleted"; paths: string[] }
	| { op: "docs:renamed"; from: string; to: DocItem }
	| {
			op: "docs:query";
			seq: number;
			text: string;
			limit: number;
			kinds?: string[];
			/** false: words only, whatever the search (the window's words-only mode). */
			meaning?: boolean;
			/** Either-or chips: each one's words. */
			either?: string[][];
			/** The lowered folders the search lies wholly inside: ranked normally for it. */
			normal?: string[];
			/** Rank as if nothing were pinned or lowered (In Best match only, while the window sorts otherwise). */
			plain?: true;
	  }
	/**
	 * Filters alone, no word: of the files a search can find (names-only ones too), the first `limit` the window's
	 * filters and scope keep, in its order, and how many they keep. `normal` and `plain` as for a query.
	 */
	| {
			op: "docs:list";
			keep: FileKeep;
			order: Sort;
			limit: number;
			normal?: string[];
			plain?: true;
	  }
	/**
	 * Find files by meaning: the packed meaning model (Jet's file, as the notes worker gets it) turns it
	 * on, with whether long searches go by meaning too; null turns it off and drops the vectors.
	 */
	| { op: "docs:meaning"; model: { buf: ArrayBuffer; id: string; long: boolean } | null }
	| { op: "docs:excerpts"; text: string; items: Array<{ path: string; n: number }>; terms?: string[]; width?: number }
	| { op: "docs:skipped" }
	| { op: "docs:estimate" }
	| { op: "docs:retry"; paths: string[]; anyway?: boolean }
	| { op: "docs:file"; path: string }
	/** Each file's path and the modified time it was read at (files read, skipped or failed; not those waiting). */
	| { op: "docs:read-at" }
	/** Read every file again ("all"; the old entries answer meanwhile), or only those that changed. */
	| { op: "docs:rebuild"; mode: "all" | "changed" }
	| { op: "docs:pause"; on: boolean }
	/** Pages and pictures waiting for OCR, file by file. */
	| { op: "docs:ocr-todo"; sig?: string }
	/** OCR's text for some pages of a file: indexed with the file, the pages marked done. */
	| { op: "docs:ocr"; commit: OcrCommit }
	| { op: "docs:stats" }
	/** The languages the indexed words are written in (scripts only), for the OCR Languages window. */
	| { op: "docs:langs" }
	| { op: "docs:idle" }
	| { op: "docs:clear" };

export type DocQueryReply = {
	seq: number;
	hits: DocHitOut[];
	terms: string[];
	ms: number;
	stale?: boolean;
	/** Meaning's part in the answer, when Find files by meaning is on (Explain). */
	meaning?: DocMeaningInfo;
};

/** A list's ask, as the window sends it. */
export type ListFilesAsk = Omit<Extract<DocRequest, { op: "docs:list" }>, "op">;

/**
 * The first files a list keeps, in its order, each with its pages (0: its name only); all it keeps; its time;
 * and `stats().listed` when it was made, so news of a change after it is never taken for the first heard.
 */
export type DocListReply = { files: Array<{ path: string; pages: number }>; total: number; ms: number; listed: number };

export type DocReply<R extends DocRequest> = R extends { op: "docs:query" }
	? DocQueryReply
	: R extends { op: "docs:list" }
		? DocListReply
		: R extends { op: "docs:excerpts" }
			? DocExcerpt[]
			: R extends { op: "docs:stats" }
				? DocStats
				: R extends { op: "docs:open" }
					? DocStats
					: R extends { op: "docs:skipped" }
						? SkippedFile[]
						: R extends { op: "docs:estimate" }
							? Estimate
							: R extends { op: "docs:file" }
								? DocFileState | null
								: R extends { op: "docs:read-at" }
									? Array<[string, number]>
									: R extends { op: "docs:meaning" }
										? DocMeaningStats
										: R extends { op: "docs:ocr-todo" }
											? OcrTodo[]
											: R extends { op: "docs:langs" }
												? FoundLang[]
												: { ok: true };

/** Main thread to doc worker: a request, or the answer to the worker's own ask. */
export type DocEnvelope = { id: number; req: DocRequest } | DocAskAnswer;
/** Doc worker to main thread: an answer, an ask of its own, or news of the index (progress, pause, a commit). */
export type DocAnswer = { id: number; result?: unknown; error?: string } | DocAsk | DocEvent;

/**
 * Sent when the index's state moves on (at most a few times a second, and once when the work stops), or
 * when the worker cannot go on (its database taken by a newer version): the main thread then ends it.
 */
export type DocEvent = { event: "progress"; stats: DocStats } | { event: "ended"; reason: string };

/**
 * The doc worker asks the main thread to read a file it could not fetch (below 50 MB), or, before a read,
 * whether a file is stored online only (a read would download it).
 */
export type DocAsk = { ask: number; op: "read" | "online"; path: string };
export type DocAskAnswer = { answer: number; bytes?: ArrayBuffer; online?: boolean; error?: string };

import type { Estimate } from "../pool/estimate";
import type { PoolStats } from "../pool/pool";
import type { SkipReason } from "../pool/reasons";

/** Messages between the main thread and the doc worker (none are shared with the notes worker). */

/** A file as discovery sees it: path, stat, and where the worker fetches its bytes. */
export type DocItem = { path: string; size: number; mtime: number; url?: string };

export type DocHitOut = {
	path: string;
	/** The reader's kind ("pdf", "text"…). */
	kind: string;
	score: number;
	matched: number;
	/** Pages (or windows) in the file. */
	pages: number;
	/** Its best units: number (0 is the name and properties) and score. */
	units: Array<{ n: number; score: number }>;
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
	/** The extraction pool: workers, files being read and their progress, watchdog stops. */
	pool?: PoolStats;
};

/**
 * One line of a file for a hit: the unit's number (`n`, 0 = name and properties) and label ("page 37"),
 * `of` = pages (units) in the file, the line and its marked ranges.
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
	state: "failed" | "skipped" | "indexed";
	reason: SkipReason;
};

/** Settings the doc worker follows. */
export type DocConfig = {
	/** "Skip files larger than", in bytes; Infinity (or a very large number) for no limit. */
	maxFileBytes?: number;
	/** Extraction workers (1 to 3); by default a quarter of the cores. */
	workers?: number;
	/** The older formats (doc, xls, ppt, msg, mobi, iWork) are on: also read inside Office files. Off by default. */
	legacy?: boolean;
};

export type DocRequest =
	/** `poolCode` is the extraction worker's source: the doc worker starts its pool from it. */
	| { op: "docs:open"; vaultId: string; poolCode?: string; config?: DocConfig }
	| { op: "docs:config"; config: DocConfig }
	| { op: "docs:diff"; items: DocItem[]; done: boolean }
	| { op: "docs:changed"; items: DocItem[] }
	| { op: "docs:deleted"; paths: string[] }
	| { op: "docs:renamed"; from: string; to: DocItem }
	| { op: "docs:query"; seq: number; text: string; limit: number; kinds?: string[] }
	| { op: "docs:excerpts"; text: string; items: Array<{ path: string; n: number }>; terms?: string[] }
	| { op: "docs:skipped" }
	| { op: "docs:estimate" }
	| { op: "docs:retry"; paths: string[]; anyway?: boolean }
	| { op: "docs:stats" }
	| { op: "docs:idle" }
	| { op: "docs:clear" };

export type DocQueryReply = { seq: number; hits: DocHitOut[]; terms: string[]; ms: number; stale?: boolean };

export type DocReply<R extends DocRequest> = R extends { op: "docs:query" }
	? DocQueryReply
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
						: { ok: true };

/** Main thread to doc worker: a request, or the answer to the worker's own ask. */
export type DocEnvelope = { id: number; req: DocRequest } | DocAskAnswer;
/** Doc worker to main thread: an answer, or an ask of its own. */
export type DocAnswer = { id: number; result?: unknown; error?: string } | DocAsk;

/** The doc worker asks the main thread to read a file it could not fetch (below 50 MB). */
export type DocAsk = { ask: number; op: "read"; path: string };
export type DocAskAnswer = { answer: number; bytes?: ArrayBuffer; error?: string };

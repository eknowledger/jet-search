/** Messages between the main thread and the doc worker (none are shared with the notes worker). */
import type { DocMeaningInfo, DocMeaningMark, DocMeaningStats } from "../meaning/types";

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
	/** Files by meaning, when it is on. */
	meaning?: DocMeaningStats;
};

export type DocExcerpt = { path: string; n: number; label: string; text: string; marks: Array<[number, number]> };

export type DocRequest =
	| { op: "docs:open"; vaultId: string }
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
	  }
	/**
	 * Find files by meaning: the packed meaning model (Jet's file, as the notes worker gets it) turns it
	 * on, with whether long searches go by meaning too; null turns it off and drops the vectors.
	 */
	| { op: "docs:meaning"; model: { buf: ArrayBuffer; id: string; long: boolean } | null }
	| { op: "docs:excerpts"; text: string; items: Array<{ path: string; n: number }> }
	| { op: "docs:stats" }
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

export type DocReply<R extends DocRequest> = R extends { op: "docs:query" }
	? DocQueryReply
	: R extends { op: "docs:excerpts" }
		? DocExcerpt[]
		: R extends { op: "docs:stats" }
			? DocStats
			: R extends { op: "docs:open" }
				? DocStats
				: R extends { op: "docs:meaning" }
					? DocMeaningStats
					: { ok: true };

export type DocEnvelope = { id: number; req: DocRequest };
export type DocAnswer = { id: number; result?: unknown; error?: string };

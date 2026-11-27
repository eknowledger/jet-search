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
};

export type DocExcerpt = { path: string; n: number; label: string; text: string; marks: Array<[number, number]> };

export type DocRequest =
	| { op: "docs:open"; vaultId: string }
	| { op: "docs:diff"; items: DocItem[]; done: boolean }
	| { op: "docs:changed"; items: DocItem[] }
	| { op: "docs:deleted"; paths: string[] }
	| { op: "docs:renamed"; from: string; to: DocItem }
	| { op: "docs:query"; seq: number; text: string; limit: number; kinds?: string[] }
	| { op: "docs:excerpts"; text: string; items: Array<{ path: string; n: number }> }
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
				: { ok: true };

export type DocEnvelope = { id: number; req: DocRequest };
export type DocAnswer = { id: number; result?: unknown; error?: string };

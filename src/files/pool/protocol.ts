import type { FileReadResult, ReadLimits } from "../readers/types";
import type { SkipReason } from "./reasons";

/** Messages between the doc worker's pool and its extraction workers. */

/** What the pool knows of a reader: no code, only what picks it and versions its output. */
export type ReaderInfo = { id: string; version: number; exts: string[] };

/** One file to read. The extraction worker fetches `url` itself unless `bytes` are given. */
export type ExtractJob = {
	id: number;
	url: string;
	/** The size the file had when it was listed: the bytes read must match it. */
	size: number;
	ext: string;
	/** The reader's id (the doc worker picked it from the catalog). */
	reader: string;
	limits: ReadLimits;
	/** Bytes read another way (the main thread's fallback), handed over instead of a fetch. */
	bytes?: ArrayBuffer;
	/** The older formats are on: Word, Excel and PowerPoint files also read the legacy documents embedded in them. */
	legacy?: boolean;
	/** What reading it takes in its worker, bytes (the router prices it): reads run side by side within a budget. */
	cost?: number;
};

export type ExtractOutcome =
	| {
			ok: true;
			result: FileReadResult;
			/** Wall time of the whole job, and of reading the bytes. */
			ms: number;
			readMs: number;
			/** Its ranged reads failed before their first byte: it was read whole. */
			rangesFailed?: boolean;
	  }
	| {
			ok: false;
			reason: SkipReason | "changing";
			message: string;
			ms: number;
			/** The bytes could not be fetched (a fallback read may still work). */
			fetchFailed?: boolean;
			/** The watchdog stopped the worker, or the worker died: counts as a crash of this file. */
			killed?: boolean;
			/** Its ranged reads failed before their first byte (the whole read was not tried, or failed too). */
			rangesFailed?: boolean;
	  };

/** Extraction worker to pool. */
export type PoolMessage =
	| { type: "hello"; readers: ReaderInfo[] }
	/** Alive and working: units read so far, bytes fetched so far. */
	| { type: "beat"; id: number; units: number; bytes: number }
	| { type: "done"; id: number; outcome: ExtractOutcome };

/** Pool to extraction worker. */
export type PoolRequest = { type: "job"; job: ExtractJob };

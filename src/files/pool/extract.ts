import {
	type ByteSource,
	type FileReader,
	type FileReadResult,
	type FileUnit,
	type ReadContext,
	ReadError,
} from "../readers/types";
import { FALLBACK_MAX_BYTES, SOURCE_MIN_BYTES } from "./budget";
import { ByteReadError, type FetchLike, readWhole } from "./bytes";
import type { ExtractJob, ExtractOutcome } from "./protocol";
import { reasonOfReadError } from "./reasons";

/**
 * One job of an extraction worker: fetch the bytes, run the reader the job names under the job's limits,
 * check what it returned against those limits, and report beats while it works. Knows no format: the
 * reader comes from the list it is given. Pure of Obsidian; runs in a worker (or in-process in tests).
 */

export type ExtractDeps = {
	readers: readonly FileReader[];
	fetch: FetchLike;
	now?: () => number;
	/** Alive: units so far, bytes so far. Called often; the caller throttles. */
	beat?: (units: number, bytes: number) => void;
	/** A byte source over the file at `url` (ranged reads), for readers that take one. */
	source?: (url: string, size: number, onRead: (bytes: number) => void) => ByteSource;
	/** Files from this size go to a reader's `readSource` when it has one. */
	sourceMinBytes?: number;
};

/** What a reader returned, cut to the limits it was given (a reader that overshoots is not trusted). */
export const clampResult = (r: FileReadResult, maxUnits: number, maxChars: number): FileReadResult => {
	let chars = 0;
	let cut = false;
	const units: FileUnit[] = [];
	for (const u of r.units) {
		if (units.length >= maxUnits) {
			cut = true;
			break;
		}
		const len = u.text.length + (u.extra?.length ?? 0);
		if (chars + len > maxChars) {
			const room = Math.max(0, maxChars - chars);
			if (room > 0) units.push({ ...u, text: u.text.slice(0, room), extra: undefined });
			cut = true;
			break;
		}
		chars += len;
		units.push(u);
	}
	if (!cut) return r;
	return { ...r, units, flags: r.flags.includes("truncated") ? r.flags : [...r.flags, "truncated"] };
};

export const runJob = async (job: ExtractJob, deps: ExtractDeps): Promise<ExtractOutcome> => {
	const now = deps.now ?? (() => performance.now());
	const t0 = now();
	const miss = (
		reason: Extract<ExtractOutcome, { ok: false }>["reason"],
		message: string,
		extra: { fetchFailed?: boolean } = {},
	): ExtractOutcome => ({ ok: false, reason, message, ms: now() - t0, ...extra });
	const reader = deps.readers.find((r) => r.id === job.reader);
	if (!reader) return miss("no-reader", job.reader);
	if (job.size > job.limits.maxInputBytes) return miss("over-size", `${job.size} bytes`);
	let units = 0;
	let fetched = 0;
	/**
	 * The reader run on bytes or a source, its result checked and cut to the limits; `readMs`: the bytes' fetch;
	 * `deadline`: when the reader must stop (the job's time budget from now, by default).
	 */
	const run = async (
		read: (ctx: ReadContext) => FileReadResult | Promise<FileReadResult>,
		readMs: number,
		deadline = now() + job.limits.timeMs,
	): Promise<ExtractOutcome> => {
		const ctx: ReadContext = {
			limits: job.limits,
			deadline,
			ext: job.ext,
			onUnit: () => {
				units++;
				deps.beat?.(units, fetched);
			},
		};
		try {
			const r = await read(ctx);
			if (!r || !Array.isArray(r.units)) return miss("reader-bug", "no units");
			return {
				ok: true,
				result: clampResult(r, job.limits.maxUnits, job.limits.maxOutputChars),
				ms: now() - t0,
				readMs,
			};
		} catch (e) {
			if (e instanceof ReadError) return miss(reasonOfReadError(e.code), e.message);
			// A byte source read that failed while the reader ran: the file, not the reader.
			if (e instanceof ByteReadError)
				return miss(e.code, e.message, e.code === "unreadable" && fetched === 0 ? { fetchFailed: true } : {});
			// A RangeError from a runaway recursion, a TypeError from bad input: the reader's fault.
			return miss("reader-bug", e instanceof Error ? e.name : "throw");
		}
	};
	const readSource = reader.readSource?.bind(reader);
	/** What reading by ranges gave, when the source failed before its first byte (ranges refused here). */
	let ranged: ExtractOutcome | null = null;
	if (!job.bytes && readSource && deps.source && job.size >= (deps.sourceMinBytes ?? SOURCE_MIN_BYTES)) {
		// By ranges; a source that fails before its first byte leaves the file to a whole read, if it is small
		// enough to hold, within what is left of the job's time (the pool's watchdog counts from the job's start).
		let failed = false;
		let src: ByteSource | null = null;
		try {
			src = deps.source(job.url, job.size, (b) => {
				fetched = b;
				deps.beat?.(units, b);
			});
		} catch (e) {
			failed = true;
			ranged = miss("unreadable", e instanceof Error ? e.message : "no byte source", { fetchFailed: true });
		}
		if (src) {
			const from = src;
			const watched: ByteSource = {
				size: from.size,
				read: (offset, length) => {
					try {
						return from.read(offset, length);
					} catch (e) {
						failed = true;
						throw e;
					}
				},
			};
			const o = await run((ctx) => readSource(watched, ctx), 0);
			if (!failed || fetched > 0) return o;
			ranged = o;
			units = 0;
		}
		if (ranged && job.size > FALLBACK_MAX_BYTES) return { ...ranged, rangesFailed: true };
	}
	/** The whole read's outcome; after failed ranges, flagged, and the ranged attempt's error if it fails too. */
	const after = (o: ExtractOutcome): ExtractOutcome => (ranged ? { ...(o.ok ? o : ranged), rangesFailed: true } : o);
	let bytes: Uint8Array;
	try {
		bytes = job.bytes
			? new Uint8Array(job.bytes)
			: await readWhole(deps.fetch, job.url, job.size, { onProgress: (b) => deps.beat?.(0, b) });
	} catch (e) {
		if (e instanceof ByteReadError)
			return after(miss(e.code, e.message, e.code === "unreadable" ? { fetchFailed: true } : {}));
		return after(miss("unreadable", e instanceof Error ? e.message : "read failed", { fetchFailed: true }));
	}
	if (bytes.length !== job.size) return after(miss("changing", `${bytes.length} bytes, listed ${job.size}`));
	if (bytes.length > job.limits.maxInputBytes) return after(miss("over-size", `${bytes.length} bytes`));
	fetched = bytes.length;
	const o = await run((ctx) => reader.read(bytes, ctx), now() - t0, ranged ? t0 + job.limits.timeMs : undefined);
	return after(o);
};

import type { ExtractJob, ExtractOutcome, PoolMessage, PoolRequest, ReaderInfo } from "./protocol";

/**
 * The extraction pool, inside the doc worker: 1 to 3 killable workers that read files, one file each at
 * a time. The watchdog lives here, outside the readers: a job past its time budget (plus a grace), or
 * one that stopped beating after it began beating, has its worker stopped with `terminate()` and
 * replaced. A worker is also replaced after a number of files, after a big file and after any failed
 * read, so what one hostile file left behind never meets the next. The pool knows no format: jobs name
 * a reader and the workers have them all.
 *
 * Slower while typing: after `hold(ms)` (a query is the signal), one file is read at a time until the
 * window is quiet for `ms`, then as many as the pool has workers. Reads are off this thread, so a build
 * never waits for typing to stop.
 *
 * One big file at a time: a file of `bigBytes` or more waits while another big one is read, whatever the
 * pool's size, and small files waiting behind it pass it. What reading a file takes grows with its size,
 * so two big files at once is where a build's memory peaks.
 *
 * A worker with nothing to read for `idleMs` is stopped, and the next file starts one again: an idle
 * worker holds what its last files took until its heap is next collected, which may be long after (in
 * node, one held 415 MB between two files), and a new one starts in milliseconds.
 */

/** What the pool needs of a worker (a real `Worker`, or an in-process stand-in). */
export type PoolWorkerLike = {
	postMessage(m: PoolRequest, transfer?: Transferable[]): void;
	terminate(): void;
	onmessage: ((e: { data: PoolMessage }) => void) | null;
	onerror: ((e: unknown) => void) | null;
};

/** What the router needs of a pool. */
export type Extractor = {
	/** Files read at once, at most. */
	readonly size: number;
	/** Files of this size and more are big: only one is read at a time. */
	readonly bigBytes: number;
	/** The readers the workers have (from the first worker's hello). */
	readers(): Promise<ReaderInfo[]>;
	/** Read one file. A `solo` job runs alone: nothing else is read while it runs (a crash suspect). */
	extract(job: Omit<ExtractJob, "id">, opts?: { solo?: boolean }): Promise<ExtractOutcome>;
	/** Read one file at a time for `ms` (a query came). */
	hold(ms: number): void;
	stats(): PoolStats;
	stop(): void;
};

export type PoolStats = {
	workers: number;
	running: number;
	waiting: number;
	done: number;
	/** Workers stopped by the watchdog. */
	kills: number;
	/** Workers that died on their own while reading. */
	crashes: number;
	/** Workers replaced after their quota, a big file or a failure. */
	recycled: number;
	/** Workers stopped after `idleMs` with nothing to read. */
	idleStops: number;
	/** Units read so far by each running job. */
	progress: Array<{ units: number; bytes: number; ms: number }>;
};

export type Timers = { set(fn: () => void, ms: number): unknown; clear(h: unknown): void };

export type PoolOptions = {
	spawn: () => PoolWorkerLike;
	/** Workers (1 to 3). */
	size?: number;
	timers?: Timers;
	now?: () => number;
	/** Past a job's time budget before the watchdog stops it. */
	graceMs?: number;
	/** No beat for this long, once a job has beaten per unit: stopped. */
	stallMs?: number;
	tickMs?: number;
	/** Files per worker before it is replaced. */
	recycleAfter?: number;
	/** A file larger than this retires its worker after it. */
	recycleBytes?: number;
	/** Files of this size and more are read one at a time. */
	bigBytes?: number;
	/** A worker with nothing to read for this long is stopped. */
	idleMs?: number;
};

/**
 * Files of this size and more are read one at a time. Measured on the 1,174 files of a test vault (PDFs,
 * Word, Excel, pictures), what one read added to its worker's memory: median 39 MB and 90th percentile
 * 72 MB below 4 MB; 45 and 125 MB from 4 to 8 MB; 61 and 245 MB from 8 to 16 MB (spreadsheets the most,
 * about 25 times their size). Files from 4 MB were 5% of the files and a third of the reading time.
 */
export const BIG_FILE_BYTES = 4 * 1024 * 1024;

/**
 * A worker with nothing to read for this long is stopped. Measured in node on the same vault: after a
 * build an idle worker held up to 415 MB of heap; a new one says hello in about 20 ms and holds 8 MB.
 */
export const IDLE_MS = 10_000;

/** Workers for this machine: a quarter of its cores, 1 to 3. */
export const poolSize = (cores: number | undefined): number => Math.max(1, Math.min(3, Math.floor((cores ?? 4) / 4)));

type Running = {
	job: ExtractJob;
	solo: boolean;
	start: number;
	lastBeat: number;
	units: number;
	bytes: number;
	resolve: (o: ExtractOutcome) => void;
};
/** A worker; `idleSince` is when it last had nothing to read (its start, or its last file's end). */
type Slot = { worker: PoolWorkerLike; files: number; job: Running | null; hello: boolean; idleSince: number };
type Waiting = { job: ExtractJob; solo: boolean; resolve: (o: ExtractOutcome) => void; reject: (e: Error) => void };

/** Failures that happen before a reader runs leave nothing behind in the worker. */
const BEFORE_READER = new Set(["changing", "over-size", "no-reader", "unreadable"]);
/** A worker that fails this many times in a row before saying hello: workers cannot start here. */
const MAX_START_FAILURES = 3;

export class ExtractionPool implements Extractor {
	readonly size: number;
	readonly bigBytes: number;
	private readonly slots: Slot[] = [];
	private readonly waiting: Waiting[] = [];
	private readonly o: Required<Omit<PoolOptions, "spawn" | "size" | "bigBytes">> & Pick<PoolOptions, "spawn">;
	private nextId = 1;
	private holdUntil = 0;
	private holdTimer: unknown = null;
	private ticker: unknown = null;
	private idleTimer: unknown = null;
	private stopped = false;
	private startFailures = 0;
	private catalog: Promise<ReaderInfo[]>;
	private gotCatalog: (r: ReaderInfo[]) => void = () => {};
	private noCatalog: (e: Error) => void = () => {};
	private known: ReaderInfo[] | null = null;
	private readonly counts = { done: 0, kills: 0, crashes: 0, recycled: 0, idleStops: 0 };

	constructor(o: PoolOptions) {
		this.size = Math.max(1, Math.min(3, o.size ?? 1));
		this.bigBytes = o.bigBytes ?? BIG_FILE_BYTES;
		const g = self as unknown as {
			setTimeout(fn: () => void, ms: number): unknown;
			clearTimeout(h: unknown): void;
		};
		this.o = {
			timers: { set: (fn, ms) => g.setTimeout(fn, ms), clear: (h) => g.clearTimeout(h) },
			now: () => performance.now(),
			graceMs: 2_000,
			stallMs: 15_000,
			tickMs: 250,
			recycleAfter: 200,
			recycleBytes: 30 * 1024 * 1024,
			idleMs: IDLE_MS,
			...o,
		};
		this.catalog = new Promise((res, rej) => {
			this.gotCatalog = res;
			this.noCatalog = rej;
		});
		// Nobody may be waiting on it yet.
		this.catalog.catch(() => undefined);
	}

	readers(): Promise<ReaderInfo[]> {
		if (this.known) return Promise.resolve(this.known);
		if (!this.slots.length && !this.stopped) this.spawn();
		return this.catalog;
	}

	extract(job: Omit<ExtractJob, "id">, opts: { solo?: boolean } = {}): Promise<ExtractOutcome> {
		if (this.stopped) return Promise.reject(new Error("Jet Search: the extraction pool stopped"));
		return new Promise((resolve, reject) => {
			this.waiting.push({ job: { ...job, id: this.nextId++ }, solo: !!opts.solo, resolve, reject });
			this.pump();
		});
	}

	hold(ms: number): void {
		this.holdUntil = Math.max(this.holdUntil, this.o.now() + ms);
	}

	get running(): number {
		return this.slots.filter((s) => s.job).length;
	}

	stats(): PoolStats {
		const now = this.o.now();
		return {
			workers: this.slots.length,
			running: this.running,
			waiting: this.waiting.length,
			...this.counts,
			progress: this.slots.flatMap((s) =>
				s.job ? [{ units: s.job.units, bytes: s.job.bytes, ms: now - s.job.start }] : [],
			),
		};
	}

	stop(): void {
		this.shutdown(new Error("Jet Search: the extraction pool stopped"));
	}

	/** Stops for good: every worker and timer, and whatever waits (for a file or the readers' list) gets `e`. */
	private shutdown(e: Error): void {
		this.stopped = true;
		for (const s of this.slots.splice(0)) {
			s.worker.onmessage = null;
			s.worker.onerror = null;
			s.worker.terminate();
		}
		for (const w of this.waiting.splice(0)) w.reject(e);
		for (const t of [this.ticker, this.holdTimer, this.idleTimer]) if (t !== null) this.o.timers.clear(t);
		this.ticker = this.holdTimer = this.idleTimer = null;
		this.noCatalog(e);
	}

	private spawn(): Slot {
		const worker = this.o.spawn();
		const slot: Slot = { worker, files: 0, job: null, hello: false, idleSince: this.o.now() };
		worker.onmessage = (e) => this.message(slot, e.data);
		worker.onerror = (e) => {
			// Handled here: an error left unhandled in a nested worker is reported again in the doc worker
			// itself, and from there to the main thread, which would stop the whole files worker.
			(e as { preventDefault?: () => void } | null)?.preventDefault?.();
			this.died(slot);
		};
		this.slots.push(slot);
		return slot;
	}

	/** The worker is stopped and taken out; a new one starts when work needs it. */
	private retire(slot: Slot): void {
		const i = this.slots.indexOf(slot);
		if (i >= 0) this.slots.splice(i, 1);
		slot.worker.onmessage = null;
		slot.worker.onerror = null;
		slot.worker.terminate();
	}

	private pump(): void {
		if (this.stopped) return;
		this.startWaiting();
		this.armIdle();
	}

	/** Starts what may start of the waiting jobs, on free workers or new ones up to the pool's size. */
	private startWaiting(): void {
		const now = this.o.now();
		const held = now < this.holdUntil;
		if (held) {
			if (this.holdTimer === null)
				this.holdTimer = this.o.timers.set(
					() => {
						this.holdTimer = null;
						this.pump();
					},
					Math.max(1, this.holdUntil - now),
				);
		}
		while (this.waiting.length) {
			const busy = this.slots.filter((s) => s.job);
			if (held && busy.length) return;
			if (busy.some((s) => s.job?.solo)) return;
			const i = this.startable(busy);
			if (i < 0) return;
			let slot = this.slots.find((s) => !s.job);
			if (!slot) {
				if (this.slots.length >= this.size) return;
				slot = this.spawn();
			}
			const [next] = this.waiting.splice(i, 1) as [Waiting];
			this.start(slot, next);
			if (next.solo) return;
		}
	}

	/** Stops each worker that has had nothing to read for `idleMs`, counted from its own last file. */
	private armIdle(): void {
		if (this.idleTimer !== null || this.stopped) return;
		const idle = this.slots.filter((s) => !s.job && s.hello);
		if (!idle.length) return;
		const due = Math.min(...idle.map((s) => s.idleSince)) + this.o.idleMs;
		this.idleTimer = this.o.timers.set(
			() => {
				this.idleTimer = null;
				const now = this.o.now();
				for (const s of this.slots.filter((x) => !x.job && x.hello && now - x.idleSince >= this.o.idleMs)) {
					this.counts.idleStops++;
					this.retire(s);
				}
				this.armIdle();
			},
			Math.max(1, due - this.o.now()),
		);
	}

	/**
	 * The first waiting job that may start beside the running ones, or -1: a solo job only when nothing
	 * runs (nothing passes it), a big file only when no other big file runs (small files pass it).
	 */
	private startable(busy: readonly Slot[]): number {
		const bigRunning = busy.some((s) => s.job && s.job.job.size >= this.bigBytes);
		for (let i = 0; i < this.waiting.length; i++) {
			const w = this.waiting[i] as Waiting;
			if (w.solo) return busy.length ? -1 : i;
			if (bigRunning && w.job.size >= this.bigBytes) continue;
			return i;
		}
		return -1;
	}

	private start(slot: Slot, w: Waiting): void {
		const now = this.o.now();
		slot.job = { job: w.job, solo: w.solo, start: now, lastBeat: now, units: 0, bytes: 0, resolve: w.resolve };
		const transfer = w.job.bytes ? [w.job.bytes] : [];
		slot.worker.postMessage({ type: "job", job: w.job }, transfer);
		this.arm();
	}

	private arm(): void {
		if (this.ticker !== null || this.stopped) return;
		this.ticker = this.o.timers.set(() => {
			this.ticker = null;
			this.watch();
			if (this.running) this.arm();
		}, this.o.tickMs);
	}

	/** The watchdog's look at every running job. */
	private watch(): void {
		const now = this.o.now();
		for (const slot of this.slots.slice()) {
			const r = slot.job;
			if (!r) continue;
			const over = now - r.start >= r.job.limits.timeMs + this.o.graceMs;
			const stalled = r.units > 0 && now - r.lastBeat >= this.o.stallMs;
			if (!over && !stalled) continue;
			this.counts.kills++;
			slot.job = null;
			this.retire(slot);
			r.resolve({
				ok: false,
				reason: "timeout",
				message: over ? "stopped past its time budget" : "stopped beating",
				ms: now - r.start,
				killed: true,
			});
		}
		this.pump();
	}

	private message(slot: Slot, m: PoolMessage): void {
		if (m.type === "hello") {
			slot.hello = true;
			this.startFailures = 0;
			if (!this.known) {
				this.known = m.readers;
				this.gotCatalog(m.readers);
			}
			// One started only for the readers' list is stopped like any idle worker.
			this.armIdle();
			return;
		}
		const r = slot.job;
		if (!r || r.job.id !== m.id) return;
		if (m.type === "beat") {
			r.lastBeat = this.o.now();
			r.units = m.units;
			r.bytes = m.bytes;
			return;
		}
		slot.job = null;
		slot.idleSince = this.o.now();
		slot.files++;
		this.counts.done++;
		const o = m.outcome;
		if (
			slot.files >= this.o.recycleAfter ||
			r.job.size > this.o.recycleBytes ||
			(!o.ok && !BEFORE_READER.has(o.reason))
		) {
			this.counts.recycled++;
			this.retire(slot);
		}
		r.resolve(o);
		this.pump();
	}

	/** The worker died: its job counts as a crash of that file. */
	private died(slot: Slot): void {
		const r = slot.job;
		slot.job = null;
		this.retire(slot);
		if (r) {
			this.counts.crashes++;
			r.resolve({
				ok: false,
				reason: "crashed",
				message: "the reader stopped",
				ms: this.o.now() - r.start,
				killed: true,
			});
		} else if (!slot.hello && ++this.startFailures >= MAX_START_FAILURES) {
			// Workers cannot start in this environment: nothing waits for ever.
			this.shutdown(new Error("Jet Search: extraction workers cannot start here"));
			return;
		}
		// Someone may be waiting for the readers' list.
		if (!this.known && !this.slots.length) this.spawn();
		this.pump();
	}
}

// Read from main.js only when Files starts its worker (most sessions never do).
import docSource from "lazy-worker:./doc-worker";
import extractSource from "lazy-worker:../pool/extract-worker";
import type { Estimate } from "../pool/estimate";
import type {
	DocAnswer,
	DocAsk,
	DocConfig,
	DocExcerpt,
	DocFileState,
	DocListReply,
	DocQueryReply,
	DocReply,
	DocRequest,
	ListFilesAsk,
	DocStats,
	SkippedFile,
} from "./protocol";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/**
 * The main thread's end of the doc worker, a second worker apart from the notes one. Created only
 * when Files is on; the worker starts on the first call. Queries carry their own sequence numbers: an
 * answer older than the latest query is dropped.
 *
 * API for the window and the settings (all answers come from the worker; nothing here reads files):
 *
 *   open(vaultId, config?)        open the vault's files index; starts the worker and its extraction pool
 *   query(text, {limit, kinds})   hits, or null when a newer query was asked meanwhile. A hit has `pages`
 *                                 (M) and its best `units` (n = page, slide, window; 0 = name). A query
 *                                 also pauses the pool: no new file starts while typing.
 *   list({keep, order, limit})    filters with no word: the first files they keep, in the order, and the total
 *   excerpts(text, items, terms)  one line per {path, n}: label ("page 37"), n, of (M), text, marks.
 *                                 Pass the query reply's `terms` (saves a second query). With a `width`
 *                                 (the preview), a PDF's page gives the lines of it that hold the words.
 *   stats()                       counts by state, index size, writer, pool (workers, running, progress, kills)
 *   skipped()                     the Skipped files list: path, size, mtime, kind, state, reason (SkipReason)
 *   retry(paths, anyway?)         Retry (longer time budget) or Index anyway (no size limit) from that list
 *   configure(config)             "Skip files larger than" (maxFileBytes), the older formats (legacy),
 *                                 Never index (never: paths; their names stay searchable)
 *   file(path)                    one file's row: state, reason, size, pages (Explain "A file I expected")
 *   readAt()                      [path, mtime read at] for files read or left out (what changed since)
 *   rebuild("all" | "changed")    read everything again (old entries answer until replaced), or the changed
 *   pause(on)                     Pause / Resume: running reads finish, no new one starts
 *   onProgress(stats)             pushed by the worker when the state moves on (stats has rebuilding,
 *                                 paused, updatedAt)
 *   remaining()                   the work left: files and bytes by kind, time range per speed, disk
 *
 * Open at a page is on the main thread: `openTarget` / `openFileAt` in ../open.ts. The estimate for the
 * confirm screen is `estimateWork` in ../pool/estimate.ts (pure; JetFiles.estimate() feeds it the vault).
 */
export class DocClient {
	private worker: Worker | null = null;
	private url: string | null = null;
	private id = 0;
	private seq = 0;
	private readonly pending = new Map<number, Pending>();
	/** Called when the worker fails or cannot go on (it is stopped; the next call starts another). */
	onCrash: ((message: string) => void) | null = null;
	/** Called when a new worker starts (it needs opening and a catch-up). */
	onStart: (() => void) | null = null;
	/** Reads a file the worker could not fetch (the vault adapter's readBinary); below 50 MB only. */
	onRead: ((path: string) => Promise<ArrayBuffer>) | null = null;
	/** Whether a file is stored online only (asked before each read when the index was opened with `onlineOnly`). */
	onOnline: ((path: string) => Promise<boolean>) | null = null;
	/** The index's state moved on (the worker's own news: progress, pause, a commit). */
	onProgress: ((stats: DocStats) => void) | null = null;

	get running(): boolean {
		return !!this.worker;
	}

	call<R extends DocRequest>(req: R): Promise<DocReply<R>> {
		const worker = this.start();
		const id = ++this.id;
		// The extraction pool's source goes with the open: the doc worker starts its workers from it.
		const msg = req.op === "docs:open" && !req.poolCode ? { ...req, poolCode: extractSource() } : req;
		return new Promise<DocReply<R>>((resolve, reject) => {
			this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
			worker.postMessage({ id, req: msg });
		});
	}

	open(vaultId: string, config?: DocConfig): Promise<DocStats> {
		return this.call({ op: "docs:open", vaultId, ...(config ? { config } : {}) });
	}

	/** A query; null when a newer one was asked meanwhile. `meaning: false`: by words only. */
	async query(
		text: string,
		opts: {
			limit?: number;
			kinds?: string[];
			meaning?: boolean;
			either?: string[][];
			normal?: string[];
			plain?: true;
		} = {},
	): Promise<DocQueryReply | null> {
		const seq = ++this.seq;
		const r = await this.call({
			op: "docs:query",
			seq,
			text,
			limit: opts.limit ?? 20,
			kinds: opts.kinds,
			...(opts.meaning === false ? { meaning: false } : {}),
			...(opts.either?.length ? { either: opts.either } : {}),
			...(opts.normal?.length ? { normal: opts.normal } : {}),
			...(opts.plain ? { plain: true as const } : {}),
		});
		return r.stale || r.seq !== this.seq ? null : r;
	}

	/** Filters alone, no word: the first files the window's filters keep, in its order, and how many they keep. */
	list(ask: ListFilesAsk): Promise<DocListReply> {
		return this.call({ op: "docs:list", ...ask });
	}

	excerpts(
		text: string,
		items: Array<{ path: string; n: number }>,
		terms?: string[],
		width?: number,
	): Promise<DocExcerpt[]> {
		return this.call({
			op: "docs:excerpts",
			text,
			items,
			...(terms ? { terms } : {}),
			...(width ? { width } : {}),
		});
	}

	stats(): Promise<DocStats> {
		return this.call({ op: "docs:stats" });
	}

	skipped(): Promise<SkippedFile[]> {
		return this.call({ op: "docs:skipped" });
	}

	retry(paths: string[], anyway = false): Promise<unknown> {
		return this.call({ op: "docs:retry", paths, anyway });
	}

	remaining(): Promise<Estimate> {
		return this.call({ op: "docs:estimate" });
	}

	configure(config: DocConfig): Promise<unknown> {
		return this.call({ op: "docs:config", config });
	}

	/** One file's row, or null. */
	file(path: string): Promise<DocFileState | null> {
		return this.call({ op: "docs:file", path });
	}

	/** Path and the modified time each file was read at. */
	readAt(): Promise<Array<[string, number]>> {
		return this.call({ op: "docs:read-at" });
	}

	rebuild(mode: "all" | "changed"): Promise<unknown> {
		return this.call({ op: "docs:rebuild", mode });
	}

	pause(on: boolean): Promise<unknown> {
		return this.call({ op: "docs:pause", on });
	}

	stop(): void {
		this.worker?.terminate();
		this.worker = null;
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = null;
		for (const p of this.pending.values()) p.reject(new Error("Jet Search: the files worker stopped"));
		this.pending.clear();
	}

	/** The worker's own ask: a file read on this thread, handed over (transferred), or whether it is online only. */
	private ask(worker: Worker, a: DocAsk): void {
		if (a.op === "online") {
			const online = this.onOnline;
			// Always answered (a throw is "on this machine"): the worker waits for it before the read.
			void Promise.resolve(a.path)
				.then((p) => (online ? online(p) : false))
				.catch(() => false)
				.then((v) => {
					if (this.worker === worker) worker.postMessage({ answer: a.ask, online: v });
				});
			return;
		}
		const read = this.onRead;
		const reply = (bytes?: ArrayBuffer, error?: string): void => {
			if (this.worker !== worker) return;
			if (bytes) worker.postMessage({ answer: a.ask, bytes }, [bytes]);
			else worker.postMessage({ answer: a.ask, error: error ?? "not read" });
		};
		if (!read) return reply(undefined, "no fallback");
		read(a.path).then(
			(b) => reply(b),
			(e: unknown) => reply(undefined, e instanceof Error ? e.message : "not read"),
		);
	}

	/** The worker failed, or said it cannot go on: it is stopped, and the next call starts another. */
	private crashed(message: string): void {
		this.stop();
		this.onCrash?.(message);
	}

	private start(): Worker {
		if (this.worker) return this.worker;
		this.url = URL.createObjectURL(new Blob([docSource()], { type: "text/javascript" }));
		const worker = new Worker(this.url, { name: "jet-search-files" });
		worker.onmessage = (e: MessageEvent<DocAnswer>) => {
			// A worker already ended may still have had a word on its way: it never ends the one running now.
			if (this.worker !== worker) return;
			const m = e.data;
			if ("ask" in m) return this.ask(worker, m);
			if ("event" in m) return m.event === "progress" ? this.onProgress?.(m.stats) : this.crashed(m.reason);
			const p = this.pending.get(m.id);
			if (!p) return;
			this.pending.delete(m.id);
			if (m.error !== undefined) p.reject(new Error(m.error));
			else p.resolve(m.result);
		};
		worker.onerror = (e) => {
			if (this.worker !== worker) return;
			const message = e.message || "worker error";
			console.error("Jet Search: files worker error", message);
			this.crashed(message);
		};
		this.worker = worker;
		this.onStart?.();
		return worker;
	}
}

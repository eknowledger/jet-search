import type { RankLists } from "../pins/ranks";
import { type App, type PaneType, Platform, type TAbstractFile, TFile } from "obsidian";
import { fail, noted } from "../diag/diag";
import { excluder } from "../index/gather";
import { DocFeeder, wanted } from "./discovery/feeder";
import { type BlockStat, onlineOnly } from "./discovery/online";
import { LEGACY_EXTENSIONS } from "./readers/exts";
import { openFileAt } from "./open";
import { type Estimate, estimateWork } from "./pool/estimate";
import type { FoundLang } from "./ocr/detect";
import { DocClient } from "./worker/doc-client";
import type {
	DocConfig,
	DocExcerpt,
	DocFileState,
	DocListReply,
	DocQueryReply,
	ListFilesAsk,
	DocStats,
	OcrCommit,
	OcrTodo,
	SkippedFile,
} from "./worker/protocol";

/** Find files by meaning as the plugin has it: the model's id, whether long searches go by meaning, its bytes. */
export type FilesMeaningSource = { id: string; long: boolean; read: () => Promise<ArrayBuffer | null> };

/**
 * Files: search inside the vault's other files, off by default. This object exists only while Files is
 * on; with it off there is no worker, no database and no listener (the vault handlers' one branch sees
 * null). The worker starts at the first files search (or when Files is turned on); the first search of
 * a session runs the catch-up, so files changed while Obsidian was closed are found.
 */
/** When files waiting for sync are looked at again: after 1 minute, 10 minutes and an hour, then each hour. */
const SYNC_CHECKS_MS = [60_000, 600_000, 3_600_000];

/**
 * When an index that did not open is tried again: 5 seconds after the first failure (a database held by
 * an older plugin is let go as its window reloads), 30 seconds after the second, then every 2 minutes,
 * so an index that keeps failing never starts a worker at each keystroke or vault event. The tries after
 * the longest wait are a last resort for a failure of the postings files, which may never pass in this
 * window (a lasting storage error): the writer takes it for files missing, at the cost of reading again
 * the files of the segments whose postings fail.
 */
const OPEN_RETRY_MS = [5_000, 30_000, 120_000];

export class JetFiles {
	readonly client = new DocClient();
	readonly feeder: DocFeeder;
	private opened: Promise<unknown> | null = null;
	/** Opens that failed in a row, when the next may start, and why the last one failed. */
	private openFailures = 0;
	private retryAt = 0;
	private openError: Error | null = null;
	private caughtUp: Promise<void> | null = null;
	/** Settings the worker follows, read at each open ("Skip files larger than"); the settings tab sets it. */
	config: () => DocConfig = () => ({});
	/** Jet's excluded folders and Obsidian's excluded files, read again at each catch-up. */
	private excluded: ((path: string) => boolean) | null = null;
	/** Find files by meaning: on (the model to give the worker) or off (null). Asked when the worker opens. */
	meaningSource: (() => FilesMeaningSource | null) | null = null;
	/** What this worker was told about meaning ("" off and never on; "off"; or the model and opt-in). */
	private meaningSent = "";
	/** A worker opened its index (scan and image search starts then, when it is on). */
	onOpened: (() => void) | null = null;
	/** The pins and lower ranks, sent with the open (then by `setRanks` when they change). */
	ranks: (() => RankLists) | null = null;
	/** A files search: the user is busy (scan and image search waits). */
	onActivity: (() => void) | null = null;
	private readonly adapter: {
		getResourcePath?: (p: string) => string;
		readBinary?: (p: string) => Promise<ArrayBuffer>;
	};
	/** A file's blocks on disk (desktop, macOS): how a file stored online only is told; null elsewhere. */
	private readonly blockStat: BlockStat | null;

	constructor(
		private readonly app: App,
		private readonly vaultId: string,
		private readonly excludedFolders: () => readonly string[],
		/** Which extensions are read, by the settings (file type switches); by default the readers' own list. */
		private readonly wantsExt: ((ext: string) => boolean) | null = null,
	) {
		const adapter = (this.adapter = app.vault.adapter as {
			getResourcePath?: (p: string) => string;
			readBinary?: (p: string) => Promise<ArrayBuffer>;
		});
		// iCloud Drive keeps a file stored online only as a "dataless" file: a read would download it.
		const fsAdapter = (app.vault.adapter ?? {}) as {
			getFullPath?: (p: string) => string;
			fsPromises?: { stat(p: string): Promise<{ size: number; blocks?: number }> };
		};
		const fsStat = fsAdapter.fsPromises;
		this.blockStat =
			Platform.isMacOS && Platform.isDesktopApp && fsStat && fsAdapter.getFullPath
				? (full) => fsStat.stat(full)
				: null;
		if (this.blockStat) {
			const stat = this.blockStat;
			// Called on the adapter: its method needs it.
			this.client.onOnline = (p) =>
				onlineOnly(stat, (fsAdapter.getFullPath as (p: string) => string).call(fsAdapter, p));
		}
		this.feeder = new DocFeeder(
			{
				files: () => app.vault.getFiles(),
				file: (p) => app.vault.getFileByPath(p),
				url: (p) => adapter.getResourcePath?.(p) ?? p,
				excluded: (p) => (this.excluded ??= excluder(app, this.excludedFolders()))(p),
				timers: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (h) => window.clearTimeout(h as number) },
				now: () => Date.now(),
				yieldNow: () => new Promise((r) => window.setTimeout(r, 0)),
				wants: (ext) => this.wants(ext),
			},
			{
				diff: (items, done) => this.ready().then(() => this.client.call({ op: "docs:diff", items, done })),
				changed: (items) => this.ready().then(() => this.client.call({ op: "docs:changed", items })),
				deleted: (paths) => this.ready().then(() => this.client.call({ op: "docs:deleted", paths })),
				renamed: (from, to) => this.ready().then(() => this.client.call({ op: "docs:renamed", from, to })),
			},
		);
		// The fallback read of a file the extraction workers could not fetch (the worker asks; below 50 MB).
		this.client.onRead = (p) =>
			adapter.readBinary ? adapter.readBinary(p) : Promise.reject(new Error("no readBinary"));
		// A new worker (first use, or after a crash or sleep) opens the index and catches up again.
		this.client.onStart = () => {
			this.opened = null;
			this.caughtUp = null;
			this.meaningSent = "";
		};
		// The worker is stopped: the next use opens a new one (`ready`); an open it was in fails and is counted.
		this.client.onCrash = () => {
			this.caughtUp = null;
		};
	}

	/** Whether files with this extension are read: the default readers' kinds, the older formats when on. */
	wants(ext: string): boolean {
		const e = ext.toLowerCase();
		if (this.wantsExt) return this.wantsExt(e);
		return wanted(e) || (this.config().legacy === true && LEGACY_EXTENSIONS.has(e));
	}

	/** The vault handlers' branch: a created, modified or deleted file. */
	touch(f: TAbstractFile, op: "upsert" | "delete"): void {
		if (f instanceof TFile) this.feeder.touch(f.path, f.extension, op);
	}

	rename(f: TAbstractFile, old: string): void {
		if (f instanceof TFile) this.feeder.rename(f.path, f.extension, old);
	}

	/** The worker started and its index open (once per worker). */
	private ready(): Promise<unknown> {
		if (!this.client.running) {
			this.opened = null;
			this.caughtUp = null;
		}
		if (this.opened) return this.opened;
		// The last open failed: until its wait is over, a use fails as it did, and no worker starts.
		if (this.openError && Date.now() < this.retryAt) return Promise.reject(this.openError);
		const lastResort = this.openFailures >= OPEN_RETRY_MS.length;
		const ranks = this.ranks?.() ?? null;
		const config = {
			...this.config(),
			...(ranks && (ranks.pinned.length || ranks.notes.length || ranks.folders.length) ? { ranks } : {}),
			...(this.blockStat ? { onlineOnly: true } : {}),
			...(lastResort ? { lastResort: true } : {}),
		};
		const opened = this.client.open(this.vaultId, config).then(async (s) => {
			if (lastResort) noted("files.open-last-resort", this.openError);
			this.openFailures = 0;
			this.retryAt = 0;
			this.openError = null;
			await this.syncMeaning().catch(() => undefined);
			// Only an open that failed ends the worker: a failure of the work started now is noted.
			try {
				this.onOpened?.();
			} catch (e) {
				noted("files.opened", e);
			}
			return s;
		});
		this.opened = opened;
		opened.catch((e: unknown) => {
			// Recorded at each try only: a use during the wait fails without one.
			if (this.openFailed(opened, e)) fail("files.open", "Jet Search: the files index did not open", e);
		});
		return opened;
	}

	/**
	 * The index did not open. Its worker is ended, which lets go of all it held (the writer's lock, the
	 * extraction workers, the database and the postings files), and the next use after the wait opens the
	 * index in a new worker. Not when Files was turned off meanwhile (`stop`): false then.
	 */
	private openFailed(opened: Promise<unknown>, e: unknown): boolean {
		if (this.opened !== opened) return false;
		this.opened = null;
		this.caughtUp = null;
		this.client.stop();
		this.openError = e instanceof Error ? e : new Error(String(e));
		this.retryAt = Date.now() + (OPEN_RETRY_MS[Math.min(this.openFailures, OPEN_RETRY_MS.length - 1)] as number);
		this.openFailures++;
		return true;
	}

	/**
	 * Tell the worker whether files go by meaning, when that changed (the setting, search by meaning, or
	 * long searches). Off and never on: nothing is said or loaded. No worker yet: it is told when it opens.
	 */
	async syncMeaning(): Promise<void> {
		if (!this.client.running) return;
		const src = this.meaningSource?.() ?? null;
		const key = src ? `${src.id}:${src.long}` : this.meaningSent && "off";
		if (key === this.meaningSent) return;
		const before = this.meaningSent;
		// Claimed before the read, so two searches in a row do not both send the model.
		this.meaningSent = key;
		const buf = src ? await src.read() : null;
		const model = src && buf ? { buf, id: src.id, long: src.long } : null;
		if (!model && !before) {
			this.meaningSent = "";
			return;
		}
		if (!model) this.meaningSent = "off";
		await this.client.call({ op: "docs:meaning", model });
	}

	/** The catch-up with the vault, once per worker (the first files search of a session starts it). */
	catchUp(): Promise<void> {
		return (this.caughtUp ??= this.ready().then(() => {
			this.excluded = null;
			return this.feeder.catchUp();
		}));
	}

	/** Warm the worker when the search window opens, so the first files answer does not wait for loading. */
	warm(): void {
		void this.ready().catch(() => undefined);
	}

	/**
	 * A files search. With Find files by meaning on, a question (or a long search, when those go by
	 * meaning) is answered by words and meaning fused; `meaning: false` asks for words only.
	 */
	async search(
		text: string,
		limit = 20,
		opts: { meaning?: boolean; either?: string[][]; normal?: string[]; plain?: true } = {},
	): Promise<DocQueryReply | null> {
		this.onActivity?.();
		await this.ready();
		// A change of "long searches by meaning" reaches the worker here (nothing is sent when nothing changed).
		await this.syncMeaning().catch(() => undefined);
		const reply = this.client.query(text, { limit, ...opts });
		// After the query is sent: the catch-up's first slice of the vault and its first list would hold it.
		void this.catchUp().catch(() => undefined);
		return reply;
	}

	/** A search with filters alone: the first files they keep, as `search` asks (the catch-up after it). */
	async list(ask: ListFilesAsk): Promise<DocListReply> {
		this.onActivity?.();
		await this.ready();
		const reply = this.client.list(ask);
		void this.catchUp().catch(() => undefined);
		return reply;
	}

	/** One line per hit unit, with "page n of m" (`n`, `of`). Pass the reply's `terms` when you have them. */
	async excerpts(
		text: string,
		items: Array<{ path: string; n: number }>,
		terms?: string[],
		width?: number,
	): Promise<DocExcerpt[]> {
		await this.ready();
		return this.client.excerpts(text, items, terms, width);
	}

	/** Open a hit: a PDF at its page, any other file at its start. */
	openAt(path: string, kind: string, n: number, how: PaneType | boolean = false): Promise<boolean> {
		return openFileAt(this.app, path, kind, n, how);
	}

	/** The Skipped files list. */
	async skipped(): Promise<SkippedFile[]> {
		await this.ready();
		return this.client.skipped();
	}

	/** Retry (a longer time budget) or Index anyway (no size limit) for these files. */
	async retry(paths: string[], anyway = false): Promise<void> {
		await this.ready();
		await this.client.retry(paths, anyway);
		// A file waiting for sync is read once its stat is fresh: it is looked at again now.
		this.lookAgain(paths);
	}

	/** Paths to look at again: their stat now, then a read when it holds still (the feeder's settle wait). */
	private lookAgain(paths: readonly string[]): void {
		for (const p of paths) {
			const f = this.app.vault.getFileByPath(p);
			if (f) this.feeder.touch(f.path, f.extension, "upsert");
		}
	}

	/** Files waiting for sync are looked at again after 1 minute, 10 minutes and an hour, then each hour. */
	private syncTimer: number | null = null;
	private syncRound = 0;

	/** The worker said how many files wait for sync (its stats): the next look is timed from it. */
	watchSync(waiting: number): void {
		if (!waiting) {
			if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
			this.syncTimer = null;
			this.syncRound = 0;
			return;
		}
		if (this.syncTimer !== null) return;
		const ms = SYNC_CHECKS_MS[Math.min(this.syncRound, SYNC_CHECKS_MS.length - 1)] as number;
		this.syncTimer = window.setTimeout(() => {
			this.syncTimer = null;
			this.syncRound++;
			void this.skipped()
				.then((list) => {
					const waiting = list.filter((f) => f.reason === "changing").map((f) => f.path);
					this.lookAgain(waiting);
					this.watchSync(waiting.length);
				})
				.catch(() => undefined);
		}, ms);
	}

	/**
	 * The pins and lower ranks changed: told to a worker that is open, never one started for it (a worker
	 * that opens later gets them with its settings).
	 */
	setRanks(lists: RankLists): void {
		const opened = this.client.running ? this.opened : null;
		if (!opened) return;
		void opened.then(() => this.client.configure({ ranks: lists })).catch(() => undefined);
	}

	/** Settings the worker follows ("Skip files larger than", the older formats, Never index). */
	async configure(config: DocConfig): Promise<void> {
		await this.ready();
		await this.client.configure(config);
	}

	/** The vault listed again: after the file types read changed, files of a type turned on come in, others leave. */
	relist(): Promise<void> {
		this.caughtUp = null;
		return this.catchUp();
	}

	/** One file's row in the index (Explain), or null. */
	async fileState(path: string): Promise<DocFileState | null> {
		await this.ready();
		return this.client.file(path);
	}

	/**
	 * The estimate for the confirm screen, before anything is read: the vault's files of the kinds Files
	 * reads (minus left-out folders), by kind, with a time range per speed and the disk. Main thread, no
	 * I/O: Obsidian's own file list. Starts no worker.
	 */
	/** The extensions of the files the index takes (minus left-out folders), with how many of each. Main thread, no I/O. */
	extCounts(): Map<string, number> {
		const excluded = excluder(this.app, this.excludedFolders());
		const n = new Map<string, number>();
		for (const f of this.app.vault.getFiles()) {
			const e = f.extension.toLowerCase();
			if (this.wants(e) && !excluded(f.path)) n.set(e, (n.get(e) ?? 0) + 1);
		}
		return n;
	}

	estimate(opts: { maxFileBytes?: number } = {}): Estimate {
		const excluded = excluder(this.app, this.excludedFolders());
		const items = this.app.vault
			.getFiles()
			.filter((f) => this.wants(f.extension) && !excluded(f.path))
			.map((f) => ({ path: f.path, size: f.stat.size }));
		return estimateWork(items, opts);
	}

	/** The work left while the files are read (progress), calibrated on this computer. */
	async remaining(): Promise<Estimate> {
		await this.ready();
		return this.client.remaining();
	}

	/** Pages and pictures waiting for OCR (scan and image search). */
	async ocrTodo(sig?: string): Promise<OcrTodo[]> {
		await this.ready();
		return this.client.call({ op: "docs:ocr-todo", ...(sig ? { sig } : {}) });
	}

	/** OCR's text for some pages of a file, into the index. */
	async ocrCommit(commit: OcrCommit): Promise<void> {
		await this.ready();
		await this.client.call({ op: "docs:ocr", commit });
	}

	/** Where a worker reads a vault file (its resource URL). */
	urlOf(path: string): string {
		return this.adapter.getResourcePath?.(path) ?? path;
	}

	/** A vault file's bytes, read by the vault adapter (a picture for OCR). */
	readBinary(path: string): Promise<ArrayBuffer> {
		return this.adapter.readBinary ? this.adapter.readBinary(path) : Promise.reject(new Error("no readBinary"));
	}

	/** The languages the indexed words are written in (scripts only). */
	async langs(): Promise<FoundLang[]> {
		await this.ready();
		return this.client.call({ op: "docs:langs" });
	}

	async stats(): Promise<DocStats> {
		await this.ready();
		const s = await this.client.call({ op: "docs:stats" });
		this.watchSync(s.syncing ?? 0);
		return s;
	}

	stop(): void {
		this.watchSync(0);
		this.feeder.stop();
		this.client.stop();
		this.opened = null;
		this.caughtUp = null;
	}
}

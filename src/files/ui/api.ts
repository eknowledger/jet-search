/**
 * What Files' window, settings and dialogs ask of the files index, in one typed place, answered by the
 * doc worker (plugin.files and its client): the skipped list, a file's state, Retry and Index anyway,
 * Never index (the name stays searchable), Rebuild (the old index answers meanwhile), Pause, and the
 * index's state, which the worker pushes as it moves on. The estimate is worked out here from the vault
 * listing and the worker's record of what it read.
 */
import type { App, TFile } from "obsidian";
import type { JetSettings } from "../../data";
import type { JetFiles } from "../files";
import type { FileRow } from "../worker/store";
import type { DocExcerpt, DocListReply, DocQueryReply, DocStats, ListFilesAsk } from "../worker/protocol";
import { FILE_LIMITS, HARD_MAX_FILE_BYTES, HARD_MAX_FILE_MB, MB, readCost } from "../pool/budget";
import { memoryTime } from "../pool/estimate";
import { IMAGE_EXTENSIONS } from "../readers/exts";
import { extOf, kindOf } from "./kinds";
import { FAMILIES, type FamilyId, familyOf, wantedExt } from "./families";
import type { IndexPhase } from "./layout";
import type { OcrRunState } from "../ocr/run";

export type IndexState = {
	phase: IndexPhase;
	/** Files in the job table, and those read (indexed, skipped or failed). */
	files: number;
	done: number;
	/** Files whose bytes are still changing (sync): checked again later. */
	waiting: number;
	/** The index's size on this device, in bytes. */
	bytes: number;
	skipped: number;
	updatedAt: number | null;
	/** Find files by meaning, when it is on: pages with a meaning of the pages searchable, still working. */
	meaning?: { pages: number; allPages: number; waiting: number; building: boolean };
	/**
	 * Scan and image search: scanned pages and pictures in the index and those OCR has done (the index's
	 * count), what OCR is doing now and the time left (null when it is not running in this window).
	 */
	ocr?: {
		pages: number;
		images: number;
		done: number;
		run: { state: OcrRunState["state"]; missing: boolean; secondsLeft: [number, number] | null } | null;
	};
};

/**
 * Why a file's text is not searchable, as the Skipped window groups them. "size" is over the size limit (Index
 * anyway can help); "reading" is over a limit on the read itself: pages, unzipped size or time.
 */
export type SkipReason = "scan" | "password" | "size" | "reading" | "damaged" | "unsupported" | "long" | "sync";

export type SkippedFile = {
	path: string;
	size: number;
	mtime: number;
	reason: SkipReason;
	/** The reader's or the router's own code ("encrypted", "size"…), for Report issue. */
	code: string;
	pages?: number;
};

export type NeverRule = { path: string; at: number };

export type Speed = "gently" | "balanced" | "fast";

export type FamilyCount = { id: FamilyId | "image"; label: string; files: number; bytes: number };

/** What a first build or a Rebuild will do: the work by kind, the time at each speed, the disk. */
export type Estimate = {
	files: number;
	bytes: number;
	families: FamilyCount[];
	/** Seconds, as a range (the central estimate times 0.6 to 1.6). */
	seconds: Record<Speed, [number, number]>;
	/** The index's size on this device afterwards, in bytes. */
	disk: number;
	/** Pictures and scanned PDFs: their text is not read without scan and image search. */
	images: number;
	scannedPdfs: number;
	/** Files changed since they were read, and the time to read only those. */
	changed: { files: number; seconds: [number, number] };
	/** Cores this computer has; Fast is offered from 12. */
	cores: number;
};

/** The reader's and the router's codes, as the window names the reason. */
export const reasonOf = (code: string): SkipReason => {
	switch (code) {
		case "encrypted":
		case "password":
			return "password";
		case "size":
		case "over-size":
			return "size";
		case "limit":
		case "over-limit":
		case "timeout":
		case "pages":
			return "reading";
		case "unsupported":
		case "no-reader":
			return "unsupported";
		case "changing":
		case "sync":
			return "sync";
		case "scan":
		case "no-text":
		case "ocr-needed":
			return "scan";
		case "long":
		case "too-long":
		case "over-text":
			return "long";
		default:
			// corrupt, crashed, reader-bug, unreadable
			return "damaged";
	}
};

/**
 * Bytes per second each family is read at, gently (one worker). From the measured 5,000 PDFs (10.2 GB
 * in about 10.6 minutes); Balanced (two workers) and Fast (three) assume 85% parallel efficiency.
 */
const RATE: Readonly<Record<FamilyId, number>> = {
	pdf: 16e6,
	office: 20e6,
	ebook: 20e6,
	text: 50e6,
	canvas: 50e6,
	mail: 30e6,
	legacy: 12e6,
};
const SPEEDUP: Readonly<Record<Speed, number>> = { gently: 1, balanced: 2 * 0.85, fast: 3 * 0.85 };
/** The index takes about 1.8% of the bytes read (200 MB for 11 GB of files). */
const DISK_SHARE = 0.018;

/** A worker's answer, or `fallback` after `ms` (a confirm opens without waiting for a busy or opening index). */
export const within = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
	new Promise((resolve) => {
		const t = window.setTimeout(() => resolve(fallback), ms);
		p.then(
			(v) => {
				window.clearTimeout(t);
				resolve(v);
			},
			() => {
				window.clearTimeout(t);
				resolve(fallback);
			},
		);
	});

/** A central estimate as Jet says it: 0.6 to 1.6 times (the estimate's error was 15% typical, 60% at the 90th percentile). */
export const range = (seconds: number): [number, number] => [seconds * 0.6, seconds * 1.6];

/** "6 to 17 minutes", "30 to 80 seconds", "about a minute". */
export const spanText = ([lo, hi]: readonly [number, number]): string => {
	if (hi < 1) return "under a second";
	if (hi < 90) return `${Math.max(1, Math.round(lo))} to ${Math.max(2, Math.round(hi))} seconds`;
	const a = Math.max(1, Math.round(lo / 60));
	const b = Math.max(a + 1, Math.round(hi / 60));
	if (b < 120) return `${a} to ${b} minutes`;
	return `${Math.round(lo / 3600)} to ${Math.max(Math.round(lo / 3600) + 1, Math.round(hi / 3600))} hours`;
};

/** The size limit as the setting says it: "200 MB", "1 GB". */
export const limitText = (mb: number): string => (mb >= 1024 ? `${Math.round(mb / 1024)} GB` : `${mb} MB`);

/** Whether a file is larger than Jet reads at all: Index anyway cannot help it. */
export const overMost = (size: number): boolean => size > HARD_MAX_FILE_BYTES;

/** That most, as said of such a file: "2 GB, the most Jet reads". */
export const MOST_TEXT = `${limitText(HARD_MAX_FILE_MB)}, the most Jet reads`;

/**
 * The limits on a read itself, as said: the best known of those nothing lifts (pages, unzipped size; a reader
 * has others, such as a sheet's cells), and the time a first read gets (a Retry gives longer).
 */
export const READ_LIMITS = {
	pages: `${FILE_LIMITS.maxUnits.toLocaleString("en-US")} pages`,
	unzipped: `${limitText(FILE_LIMITS.maxInflatedBytes / MB)} unzipped`,
	seconds: FILE_LIMITS.timeMs / 1000,
} as const;

/**
 * What can help a skipped file be read: Index anyway lifts the size limit (not past the most Jet reads), Retry
 * reads it again (with longer for a slow file), and nothing helps a file over a page or unzip limit.
 */
export const remedyOf = (f: { reason: SkipReason; code: string; size: number }): "anyway" | "retry" | null => {
	switch (f.reason) {
		case "size":
			return overMost(f.size) ? null : "anyway";
		case "reading":
			return f.code === "timeout" ? "retry" : null;
		default:
			return "retry";
	}
};

/** "about 10 minutes", "about 40 seconds". */
export const aboutText = (seconds: number): string => {
	if (seconds < 90) return `about ${Math.max(1, Math.round(seconds))} seconds`;
	if (seconds < 7200) return `about ${Math.round(seconds / 60)} minutes`;
	return `about ${Math.round(seconds / 3600)} hours`;
};

/** "10.2 GB", "612 MB", "88 KB". */
export const sizeText = (bytes: number): string => {
	if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
	if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
	if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
	return `${bytes} B`;
};

/** The estimate from the vault listing alone (pure, for tests): files by family, their bytes, the times. */
export const estimateOf = (
	files: ReadonlyArray<{ path: string; size: number; mtime: number }>,
	s: Pick<JetSettings, "filesFamilies" | "filesTextExts" | "filesMaxMB">,
	readAt: ReadonlyMap<string, number> = new Map(),
	cores = 8,
): Estimate => {
	const by = new Map<FamilyId, FamilyCount>();
	let images = 0;
	let secs = 0;
	/** Each read's time by its memory, summed. */
	let held = 0;
	let changedFiles = 0;
	let changedSecs = 0;
	const max = s.filesMaxMB * 1024 * 1024;
	const fam = { families: s.filesFamilies, textExts: s.filesTextExts };
	for (const f of files) {
		const ext = extOf(f.path);
		if (ext === "md") continue;
		if (kindOf(f.path) === "image") {
			images++;
			continue;
		}
		if (!wantedExt(ext, fam) || f.size > max) continue;
		const id = familyOf(ext, s.filesTextExts);
		if (!id) continue;
		const c = by.get(id) ?? { id, label: LABEL[id], files: 0, bytes: 0 };
		c.files++;
		c.bytes += f.size;
		by.set(id, c);
		const t = f.size / RATE[id] + 0.01;
		secs += t;
		held += t * readCost(ext, f.size);
		const at = readAt.get(f.path);
		if (at === undefined || at < f.mtime) {
			changedFiles++;
			changedSecs += t;
		}
	}
	// The confirm's rows: PDF, Office files, Ebooks and web pages, then text and data together.
	const rows: FamilyCount[] = [];
	const add = (label: string, ids: FamilyId[]): void => {
		const parts = ids.flatMap((i) => by.get(i) ?? []);
		if (!parts.length) return;
		rows.push({
			id: ids[0] as FamilyId,
			label,
			files: parts.reduce((a, x) => a + x.files, 0),
			bytes: parts.reduce((a, x) => a + x.bytes, 0),
		});
	};
	add("PDF", ["pdf"]);
	add("Office files", ["office", "legacy"]);
	add("Ebooks, web pages", ["ebook"]);
	add("Text and data", ["text", "canvas", "mail"]);
	const n = rows.reduce((a, x) => a + x.files, 0);
	const bytes = rows.reduce((a, x) => a + x.bytes, 0);
	// However many workers, the reads side by side stay within their memory budget.
	const at = (sp: Speed): [number, number] =>
		range(sp === "gently" ? secs : Math.max(secs / SPEEDUP[sp], memoryTime(held)));
	return {
		files: n,
		bytes,
		families: rows,
		seconds: { gently: at("gently"), balanced: at("balanced"), fast: at("fast") },
		disk: bytes * DISK_SHARE,
		images,
		scannedPdfs: 0,
		changed: { files: changedFiles, seconds: range(changedSecs) },
		cores,
	};
};

const LABEL: Readonly<Record<FamilyId, string>> = Object.fromEntries(FAMILIES.map((f) => [f.id, f.name])) as Record<
	FamilyId,
	string
>;

/** What the window and settings ask of Files. */
export type FilesApi = {
	/** Files is on (its object exists). */
	on(): boolean;
	/** The vault's files the index takes: of the types it reads, outside the left-out folders (none while off). */
	listable(): ReadonlyArray<{ path: string; stat: { mtime: number; ctime: number } }>;
	/** The doc worker is running: a files answer can come in a few ms (a cold one never holds the notes). */
	warm(): boolean;
	/** Start the worker when the window opens. */
	wake(): void;
	/** The index's state as last seen (no wait). */
	state(): IndexState;
	/** Ask the worker for its state again. */
	refresh(): Promise<IndexState>;
	/**
	 * `meaning: false`: by words only (the window's choice for this search); `normal`: the lowered folders
	 * the search lies wholly inside, ranked normally for it; `plain`: ranked as if nothing were pinned or lowered.
	 */
	query(
		text: string,
		opts: {
			limit: number;
			kinds?: string[];
			meaning?: boolean;
			either?: string[][];
			normal?: string[];
			plain?: true;
		},
	): Promise<DocQueryReply | null>;
	/** Filters alone, no word: the first files they keep, in the order asked, and how many (null: Files off). */
	list(ask: ListFilesAsk): Promise<DocListReply | null>;
	/** One line around the words in each page asked for, with the page's own label. */
	/** `width`: about how many characters (a line by default). */
	/** `terms`: the query reply's, so the lines are marked with the words the search found (chips included). */
	excerpts(
		text: string,
		items: ReadonlyArray<{ path: string; n: number }>,
		width?: number,
		terms?: readonly string[],
	): Promise<DocExcerpt[]>;
	estimate(): Promise<Estimate>;
	skipped(): Promise<SkippedFile[]>;
	/** A file's row in the job table, or null. */
	fileState(path: string): Promise<{ state: FileRow["state"]; code?: string; size: number; readAt?: number } | null>;
	retry(paths: readonly string[]): Promise<void>;
	/** Read these files with no size limit (a lift that stays with each file). */
	indexAnyway(paths: readonly string[]): Promise<void>;
	/** Pause or resume reading (the files being read finish). */
	pause(on: boolean): Promise<void>;
	/** Pause or resume scan and image search (the picture in hand finishes). */
	ocrPause(on: boolean): void;
	/** Never index: a standing rule (the name stays searchable); Undo takes it back. */
	never(paths: readonly string[]): Promise<void>;
	unnever(paths: readonly string[]): Promise<void>;
	neverRules(): readonly NeverRule[];
	rebuild(mode: "all" | "changed"): Promise<void>;
	clear(): Promise<void>;
	/**
	 * Called when the state changes (a build moves on): the settings draw it. `found`: what a search finds
	 * may have changed too (the index took new text, or the build started or ended): the open window asks again.
	 * A count that moved (an OCR picture done, a file waiting) is not that.
	 */
	onChange: ((found: boolean) => void) | null;
};

export type ApiDeps = {
	app: App;
	files: () => JetFiles | null;
	settings: () => JetSettings;
	save: () => void;
	vaultId: string;
	/** The settings the worker follows changed (Never index): tell it. */
	configure(): Promise<void>;
	/** Scan and image search at work in this window, or null. */
	ocr?: () => OcrRunState | null;
	ocrPause?: (on: boolean) => void;
};

/** How long a confirm waits for the worker's counts before it opens with what it has. */
export const ASK_MS = 300;

/**
 * The most the scan and image confirm waits for this window's WebGPU check (an adapter and its features),
 * beside the worker's counts; without an answer it offers the set of the runtime installed (full precision when
 * none is). A first `requestAdapter` right after Obsidian starts took 1 to 3 ms on macOS (five cold starts);
 * the bound leaves room for slower first answers elsewhere, as a discrete GPU waking up. A later answer that
 * found an adapter is kept for the next confirm.
 */
export const GPU_ASK_MS = 1000;

const EMPTY: IndexState = { phase: "ready", files: 0, done: 0, waiting: 0, bytes: 0, skipped: 0, updatedAt: null };

/** The files index as the window sees it, over today's doc worker. */
export class FilesUiApi implements FilesApi {
	private last: IndexState = EMPTY;
	private poll: number | null = null;
	/** The files object whose worker news this listens to. */
	private heard: JetFiles | null = null;
	/** The worker's `listed` last heard or listed at (null before either): another one means a list may differ. */
	private listed: number | null = null;
	onChange: ((found: boolean) => void) | null = null;

	constructor(private readonly d: ApiDeps) {}

	on(): boolean {
		return this.d.files() !== null;
	}

	listable(): ReadonlyArray<{ path: string; stat: { mtime: number; ctime: number } }> {
		return this.d.files()?.listable() ?? [];
	}

	warm(): boolean {
		return this.d.files()?.client.running ?? false;
	}

	wake(): void {
		const f = this.d.files();
		if (!f) return;
		f.warm();
		void this.refresh().catch(() => undefined);
	}

	state(): IndexState {
		if (!this.on()) return EMPTY;
		const run = this.d.ocr?.() ?? null;
		const o = this.last.ocr;
		if (!o && !run) return this.last;
		return {
			...this.last,
			ocr: {
				...(o ?? { pages: 0, images: 0, done: 0 }),
				run: run ? { state: run.state, missing: run.missing, secondsLeft: run.secondsLeft } : null,
			},
		};
	}

	ocrPause(on: boolean): void {
		this.d.ocrPause?.(on);
		this.onChange?.(false);
	}

	async refresh(): Promise<IndexState> {
		const f = this.d.files();
		if (!f) return EMPTY;
		this.listen(f);
		return this.apply(await f.stats());
	}

	/** The worker pushes its state as it moves on (a commit, a pause, the end of the work). */
	private listen(f: JetFiles): void {
		if (this.heard === f) return;
		this.heard = f;
		// Another files object, another worker: its count starts again.
		this.listed = null;
		f.client.onProgress = (s) => {
			f.watchSync(s.syncing ?? 0);
			if (this.d.files() === f) this.apply(s);
		};
	}

	private apply(s: DocStats): IndexState {
		const done = s.indexed + s.failed + s.skipped;
		const busy = s.queued + s.reading > 0 && !s.paused;
		const next: IndexState = {
			phase: busy ? (s.rebuilding ? "rebuilding" : "building") : "ready",
			files: s.files,
			done,
			waiting: 0,
			bytes: s.bytes,
			skipped: s.skipped + s.failed,
			updatedAt: s.updatedAt ?? this.last.updatedAt,
			...(s.meaning?.on
				? {
						meaning: {
							pages: s.meaning.pages,
							allPages: s.meaning.allPages,
							waiting: s.meaning.waiting,
							building: s.meaning.building,
						},
					}
				: {}),
			...(s.ocr ? { ocr: { ...s.ocr, run: null } } : {}),
		};
		const changed = JSON.stringify({ ...next, updatedAt: 0 }) !== JSON.stringify({ ...this.last, updatedAt: 0 });
		// The index committed new text, a build began or ended, or the files a list finds changed: what a search
		// finds may differ.
		const listed = this.listed !== null && s.listed !== undefined && s.listed !== this.listed;
		const found = next.updatedAt !== this.last.updatedAt || next.phase !== this.last.phase || listed;
		this.listed = s.listed ?? this.listed;
		this.last = next;
		if (changed || found) this.onChange?.(found);
		// The worker's news carries the state; a slow ask now and then covers a worker that went away.
		if (busy && this.poll === null)
			this.poll = window.setTimeout(() => {
				this.poll = null;
				void this.refresh().catch(() => undefined);
			}, 5000);
		return next;
	}

	async query(
		text: string,
		opts: {
			limit: number;
			kinds?: string[];
			meaning?: boolean;
			either?: string[][];
			normal?: string[];
			plain?: true;
		},
	): Promise<DocQueryReply | null> {
		const f = this.d.files();
		if (!f) return null;
		const r = await f.search(text, opts.limit, {
			...(opts.meaning === false ? { meaning: false } : {}),
			...(opts.either?.length ? { either: opts.either } : {}),
			...(opts.normal?.length ? { normal: opts.normal } : {}),
			...(opts.plain ? { plain: true as const } : {}),
		});
		void this.refresh().catch(() => undefined);
		return r;
	}

	async list(ask: ListFilesAsk): Promise<DocListReply | null> {
		const f = this.d.files();
		if (!f) return null;
		const r = await f.list(ask);
		// Its news heard first: hearing a new files object starts the count again, which would forget this one.
		this.listen(f);
		// What is drawn now is the index at the count this list was made at: news of another count runs the search
		// again (a worker started since counts from 0; a count already heard again costs one search that draws nothing).
		this.listed = r.listed;
		void this.refresh().catch(() => undefined);
		return r;
	}

	async excerpts(
		text: string,
		items: ReadonlyArray<{ path: string; n: number }>,
		width?: number,
		terms?: readonly string[],
	): Promise<DocExcerpt[]> {
		const f = this.d.files();
		if (!f || !items.length) return [];
		return f.excerpts(text, [...items], terms ? [...terms] : undefined, width);
	}

	async estimate(): Promise<Estimate> {
		const files = this.d.app.vault
			.getFiles()
			.map((f: TFile) => ({ path: f.path, size: f.stat.size, mtime: f.stat.mtime }));
		const cores = typeof navigator === "undefined" ? 8 : (navigator.hardwareConcurrency ?? 8);
		// From the running worker only: the confirm never waits for the index to open.
		const live = this.warm();
		const f = this.d.files();
		// When each file was last read (its stat then): a file whose stat moved on changed since.
		const readAt = new Map(f && live ? await within(f.client.readAt(), ASK_MS, []) : []);
		const e = estimateOf(files, this.d.settings(), readAt, cores);
		e.scannedPdfs = (live ? await within(this.skipped(), ASK_MS, []) : []).filter(
			(r) => r.reason === "scan" && r.path.toLowerCase().endsWith(".pdf"),
		).length;
		return e;
	}

	async skipped(): Promise<SkippedFile[]> {
		const f = this.d.files();
		if (!f) return [];
		// With scan and image search off a picture is found by its name and kind, as meant: not a skipped file.
		const ocr = this.d.settings().filesOcr;
		const meant = (r: { path: string; reason: string }): boolean =>
			!ocr && r.reason === "ocr-needed" && IMAGE_EXTENSIONS.has(extOf(r.path));
		return (await f.skipped())
			.filter((r) => !meant(r))
			.map((r) => ({
				path: r.path,
				size: r.size,
				mtime: r.mtime,
				reason: reasonOf(r.reason),
				code: r.reason,
			}));
	}

	async fileState(
		path: string,
	): Promise<{ state: FileRow["state"]; code?: string; size: number; readAt?: number } | null> {
		const f = this.d.files();
		if (!f) return null;
		const r = await f.fileState(path).catch(() => null);
		return r
			? {
					state: r.state,
					size: r.size,
					...(r.reason ? { code: r.reason } : {}),
					...(r.readAt ? { readAt: r.readAt } : {}),
				}
			: null;
	}

	async retry(paths: readonly string[]): Promise<void> {
		const f = this.d.files();
		if (!f || !paths.length) return;
		// Read again with the longer time budget, attempts counted afresh.
		await f.retry([...paths]);
		await this.refresh();
	}

	async indexAnyway(paths: readonly string[]): Promise<void> {
		const f = this.d.files();
		if (!f || !paths.length) return;
		await f.retry([...paths], true);
		await this.refresh();
	}

	async pause(on: boolean): Promise<void> {
		const f = this.d.files();
		if (!f) return;
		await f.client.pause(on);
		await this.refresh();
	}

	neverRules(): readonly NeverRule[] {
		return this.d.settings().filesNever;
	}

	async never(paths: readonly string[]): Promise<void> {
		const s = this.d.settings();
		const now = Date.now();
		const had = new Set(s.filesNever.map((r) => r.path));
		s.filesNever = [...s.filesNever, ...paths.filter((p) => !had.has(p)).map((path) => ({ path, at: now }))];
		this.d.save();
		// The worker drops their text and keeps their names searchable.
		await this.d.configure();
		await this.refresh().catch(() => undefined);
	}

	async unnever(paths: readonly string[]): Promise<void> {
		const s = this.d.settings();
		const drop = new Set(paths);
		s.filesNever = s.filesNever.filter((r) => !drop.has(r.path));
		this.d.save();
		// Read again.
		await this.d.configure();
		await this.refresh().catch(() => undefined);
	}

	async rebuild(mode: "all" | "changed"): Promise<void> {
		const f = this.d.files();
		if (!f) return;
		// The vault listed again (changed files queued), then, for everything, every file read again while
		// the old entries keep answering.
		await f.relist();
		if (mode === "all") await f.client.rebuild("all");
		await this.refresh().catch(() => undefined);
	}

	async clear(): Promise<void> {
		const f = this.d.files();
		if (!f) return;
		await f.client.call({ op: "docs:clear" });
		this.last = EMPTY;
		this.onChange?.(true);
	}

	stop(): void {
		if (this.poll !== null) window.clearTimeout(this.poll);
		this.poll = null;
	}
}

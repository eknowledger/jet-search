/**
 * What Files' window, settings and dialogs ask of the files index, in one typed place. Today it is
 * answered over the doc worker's client and the vault listing; calls the worker does not answer yet
 * (the skipped list, a file's state, Never index keeping the name, the estimate) have a plain stand-in
 * here, so the drawing code does not change when the worker answers them itself.
 */
import type { App, TFile } from "obsidian";
import type { JetSettings } from "../../data";
import type { JetFiles } from "../files";
import { DB_PREFIX, type FileRow } from "../worker/store";
import type { DocExcerpt, DocQueryReply, DocStats } from "../worker/protocol";
import { extOf, kindOf } from "./kinds";
import { FAMILIES, type FamilyId, familyOf, wantedExt } from "./families";
import type { IndexPhase } from "./layout";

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
};

/** Why a file's text is not searchable, as the Skipped window groups them. */
export type SkipReason = "scan" | "password" | "limit" | "damaged" | "unsupported" | "long" | "sync";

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
			return "password";
		case "limit":
		case "size":
		case "timeout":
		case "pages":
			return "limit";
		case "unsupported":
		case "no-reader":
			return "unsupported";
		case "changing":
		case "sync":
			return "sync";
		case "scan":
		case "no-text":
			return "scan";
		case "long":
		case "too-long":
			return "long";
		default:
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

/** The size limit as the setting says it: "200 MB", "1 GB", "No limit". */
export const limitText = (mb: number): string =>
	mb <= 0 ? "No limit" : mb >= 1024 ? `${Math.round(mb / 1024)} GB` : `${mb} MB`;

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
	let changedFiles = 0;
	let changedSecs = 0;
	const max = s.filesMaxMB > 0 ? s.filesMaxMB * 1024 * 1024 : Number.POSITIVE_INFINITY;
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
	const at = (sp: Speed): [number, number] => range(secs / SPEEDUP[sp]);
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
	/** The doc worker is running: a files answer can come in a few ms (a cold one never holds the notes). */
	warm(): boolean;
	/** Start the worker when the window opens. */
	wake(): void;
	/** The index's state as last seen (no wait). */
	state(): IndexState;
	/** Ask the worker for its state again. */
	refresh(): Promise<IndexState>;
	query(text: string, opts: { limit: number; kinds?: string[] }): Promise<DocQueryReply | null>;
	/** One line around the words in each page asked for, with the page's own label. */
	excerpts(text: string, items: ReadonlyArray<{ path: string; n: number }>): Promise<DocExcerpt[]>;
	estimate(): Promise<Estimate>;
	skipped(): Promise<SkippedFile[]>;
	/** A file's row in the job table, or null. */
	fileState(path: string): Promise<{ state: FileRow["state"]; code?: string; size: number } | null>;
	retry(paths: readonly string[]): Promise<void>;
	/** Never index: a standing rule (the name stays searchable); Undo takes it back. */
	never(paths: readonly string[]): Promise<void>;
	unnever(paths: readonly string[]): Promise<void>;
	neverRules(): readonly NeverRule[];
	rebuild(mode: "all" | "changed"): Promise<void>;
	clear(): Promise<void>;
	/** Called when the state changes (a build moves on): the window and settings draw it. */
	onChange: (() => void) | null;
};

export type ApiDeps = {
	app: App;
	files: () => JetFiles | null;
	settings: () => JetSettings;
	save: () => void;
	vaultId: string;
	/** Files stops and starts again (a new worker, a new catch-up); `clear` empties the index first. */
	restart(clear: boolean): Promise<void>;
};

const EMPTY: IndexState = { phase: "ready", files: 0, done: 0, waiting: 0, bytes: 0, skipped: 0, updatedAt: null };

/** The files index as the window sees it, over today's doc worker. */
export class FilesUiApi implements FilesApi {
	private last: IndexState = EMPTY;
	private rebuilding = false;
	private poll: number | null = null;
	onChange: (() => void) | null = null;

	constructor(private readonly d: ApiDeps) {}

	on(): boolean {
		return this.d.files() !== null;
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
		return this.on() ? this.last : EMPTY;
	}

	async refresh(): Promise<IndexState> {
		const f = this.d.files();
		if (!f) return EMPTY;
		const s: DocStats = await f.stats();
		const done = s.indexed + s.failed + s.skipped;
		const busy = s.queued + s.reading > 0;
		if (!busy) this.rebuilding = false;
		const next: IndexState = {
			phase: busy ? (this.rebuilding ? "rebuilding" : "building") : "ready",
			files: s.files,
			done,
			waiting: 0,
			bytes: s.bytes,
			skipped: s.skipped + s.failed,
			updatedAt: busy ? this.last.updatedAt : Date.now(),
		};
		const changed = JSON.stringify({ ...next, updatedAt: 0 }) !== JSON.stringify({ ...this.last, updatedAt: 0 });
		this.last = next;
		if (changed) this.onChange?.();
		// While it reads, ask again now and then: the window's line and the settings follow.
		if (busy && this.poll === null)
			this.poll = window.setTimeout(() => {
				this.poll = null;
				void this.refresh().catch(() => undefined);
			}, 1500);
		return next;
	}

	async query(text: string, opts: { limit: number; kinds?: string[] }): Promise<DocQueryReply | null> {
		const f = this.d.files();
		if (!f) return null;
		const r = await f.search(text, opts.limit);
		void this.refresh().catch(() => undefined);
		return r;
	}

	async excerpts(text: string, items: ReadonlyArray<{ path: string; n: number }>): Promise<DocExcerpt[]> {
		const f = this.d.files();
		if (!f || !items.length) return [];
		return f.excerpts(text, [...items]);
	}

	async estimate(): Promise<Estimate> {
		const files = this.d.app.vault
			.getFiles()
			.map((f: TFile) => ({ path: f.path, size: f.stat.size, mtime: f.stat.mtime }));
		const cores = typeof navigator === "undefined" ? 8 : (navigator.hardwareConcurrency ?? 8);
		const rows = await this.rows();
		// When each file was last read (its stat then): a file whose stat moved on changed since.
		const readAt = new Map(rows.filter((r) => r.state !== "queued").map((r) => [r.path, r.mtime]));
		const e = estimateOf(files, this.d.settings(), readAt, cores);
		e.scannedPdfs = rows.filter(
			(r) => reasonOf(r.reason ?? "") === "scan" && r.path.toLowerCase().endsWith(".pdf"),
		).length;
		return e;
	}

	/** The job table's rows, read from the files index's own database (read only, when asked). */
	private async rows(): Promise<FileRow[]> {
		if (!this.on() || typeof indexedDB === "undefined") return [];
		const name = `${DB_PREFIX}/${this.d.vaultId}`;
		const list = await indexedDB.databases?.().catch(() => null);
		if (list && !list.some((x) => x.name === name)) return [];
		return new Promise((resolve) => {
			const r = indexedDB.open(name);
			r.onerror = () => resolve([]);
			// No index yet: nothing is made here (the worker makes it).
			r.onupgradeneeded = () => r.transaction?.abort();
			r.onsuccess = () => {
				const db = r.result;
				if (!db.objectStoreNames.contains("files")) {
					db.close();
					resolve([]);
					return;
				}
				const q = db.transaction("files", "readonly").objectStore("files").getAll() as IDBRequest<FileRow[]>;
				q.onsuccess = () => {
					resolve(q.result ?? []);
					db.close();
				};
				q.onerror = () => {
					resolve([]);
					db.close();
				};
			};
		});
	}

	async skipped(): Promise<SkippedFile[]> {
		const out: SkippedFile[] = [];
		for (const r of await this.rows()) {
			if (r.state !== "skipped" && r.state !== "failed" && !(r.state === "queued" && r.reason === "changing"))
				continue;
			const code = r.reason ?? "unknown";
			out.push({ path: r.path, size: r.size, mtime: r.mtime, reason: reasonOf(code), code });
		}
		return out;
	}

	async fileState(path: string): Promise<{ state: FileRow["state"]; code?: string; size: number } | null> {
		const r = (await this.rows()).find((x) => x.path === path);
		return r ? { state: r.state, code: r.reason, size: r.size } : null;
	}

	private items(paths: readonly string[]): Array<{ path: string; size: number; mtime: number; url?: string }> {
		const adapter = this.d.app.vault.adapter as { getResourcePath?: (p: string) => string };
		return paths.flatMap((p) => {
			const f = this.d.app.vault.getFileByPath(p);
			return f
				? [{ path: p, size: f.stat.size, mtime: f.stat.mtime, url: adapter.getResourcePath?.(p) ?? p }]
				: [];
		});
	}

	async retry(paths: readonly string[]): Promise<void> {
		const f = this.d.files();
		if (!f || !paths.length) return;
		// Out of the table, then in again: it is read at once, its attempts counted afresh.
		await f.client.call({ op: "docs:deleted", paths: [...paths] });
		await f.client.call({ op: "docs:changed", items: this.items(paths) });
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
		const f = this.d.files();
		if (f && paths.length) await f.client.call({ op: "docs:deleted", paths: [...paths] });
		await this.refresh().catch(() => undefined);
	}

	async unnever(paths: readonly string[]): Promise<void> {
		const s = this.d.settings();
		const drop = new Set(paths);
		s.filesNever = s.filesNever.filter((r) => !drop.has(r.path));
		this.d.save();
		const f = this.d.files();
		if (f && paths.length) await f.client.call({ op: "docs:changed", items: this.items(paths) });
		await this.refresh().catch(() => undefined);
	}

	async rebuild(mode: "all" | "changed"): Promise<void> {
		this.rebuilding = mode === "all";
		await this.d.restart(mode === "all");
		await this.refresh().catch(() => undefined);
	}

	async clear(): Promise<void> {
		const f = this.d.files();
		if (!f) return;
		await f.client.call({ op: "docs:clear" });
		this.last = EMPTY;
		this.onChange?.();
	}

	stop(): void {
		if (this.poll !== null) window.clearTimeout(this.poll);
		this.poll = null;
	}
}

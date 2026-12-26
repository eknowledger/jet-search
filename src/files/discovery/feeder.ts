import { FILE_EXTENSIONS } from "../readers/exts";
import type { DocItem } from "../worker/protocol";

/**
 * Finding files for the files index, on the main thread, without reading any of them. A vault event
 * for a file of an enabled kind only records its path and arms a timer (the one branch the event
 * handlers have). A path is sent when it has been quiet for 1.5 s and its stat (size, modified time)
 * is the same as when the wait began: a file still being written waits again. The catch-up lists the
 * vault's files in 8 ms slices and sends them in batches of 2,000; the worker compares them with its
 * table. Pure of Obsidian: the host gives the files.
 */

export const SETTLE_MS = 1500;
const SLICE_MS = 8;
const BATCH = 2000;

export type FileLike = { path: string; extension: string; stat: { size: number; mtime: number; ctime?: number } };

export type DiscoveryHost = {
	/** Every file of the vault (no I/O: Obsidian's own list). */
	files(): FileLike[];
	file(path: string): FileLike | null;
	/** The address the worker fetches the file's bytes from. */
	url(path: string): string;
	/** Left out of the index (Jet's excluded folders and Obsidian's excluded files). */
	excluded(path: string): boolean;
	timers: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void };
	now(): number;
	/** A turn for the window between slices. */
	yieldNow(): Promise<void>;
	/** Whether files with this extension (lower case) are read, by the settings; by default the readers' list. */
	wants?(ext: string): boolean;
};

/** What discovery sends to the doc worker. */
export type DiscoverySink = {
	diff(items: DocItem[], done: boolean): Promise<unknown>;
	changed(items: DocItem[]): Promise<unknown>;
	deleted(paths: string[]): Promise<unknown>;
	renamed(from: string, to: DocItem): Promise<unknown>;
};

type Pending = { op: "upsert" | "delete" | "rename"; from?: string; due: number; size: number; mtime: number };

/** A send whose failure (the worker stopped) is not this caller's to handle: the next catch-up repairs it. */
const quiet = (p: Promise<unknown>): void => {
	p.catch(() => undefined);
};

/** The extensions the default readers take (the older formats are off by default). */
export const wanted = (ext: string): boolean => FILE_EXTENSIONS.has(ext.toLowerCase());

export class DocFeeder {
	private readonly pending = new Map<string, Pending>();
	private timer: unknown = null;
	private timerDue = 0;
	private stopped = false;

	constructor(
		private readonly host: DiscoveryHost,
		private readonly sink: DiscoverySink,
	) {}

	private wants(ext: string): boolean {
		const e = ext.toLowerCase();
		return this.host.wants ? this.host.wants(e) : wanted(e);
	}

	/** The event branch: a file of an enabled kind was created, modified or deleted. No I/O. */
	touch(path: string, extension: string, op: "upsert" | "delete"): void {
		if (this.stopped || !this.wants(extension)) return;
		const f = op === "upsert" ? this.host.file(path) : null;
		const prev = this.pending.get(path);
		this.pending.set(path, {
			op: prev?.op === "rename" && op === "upsert" ? "rename" : op,
			...(prev?.from ? { from: prev.from } : {}),
			due: this.host.now() + SETTLE_MS,
			size: f?.stat.size ?? -1,
			mtime: f?.stat.mtime ?? -1,
		});
		this.arm();
	}

	/** A rename (or move): the old path's row moves to the new one. */
	rename(path: string, extension: string, old: string): void {
		if (this.stopped) return;
		const oldExt = old.split(".").pop() ?? "";
		if (!this.wants(extension)) {
			// Renamed to a kind not indexed: gone from the files index.
			if (this.wants(oldExt)) this.touch(old, oldExt, "delete");
			return;
		}
		const prev = this.pending.get(old);
		this.pending.delete(old);
		const f = this.host.file(path);
		this.pending.set(path, {
			op: this.wants(oldExt) ? "rename" : "upsert",
			from: prev?.from ?? old,
			due: this.host.now() + SETTLE_MS,
			size: f?.stat.size ?? -1,
			mtime: f?.stat.mtime ?? -1,
		});
		this.arm();
	}

	private arm(): void {
		let next = Number.POSITIVE_INFINITY;
		for (const p of this.pending.values()) next = Math.min(next, p.due);
		if (!Number.isFinite(next)) return;
		if (this.timer !== null && this.timerDue <= next) return;
		if (this.timer !== null) this.host.timers.clear(this.timer);
		this.timerDue = next;
		this.timer = this.host.timers.set(() => this.fire(), Math.max(0, next - this.host.now()));
	}

	private item(f: FileLike): DocItem {
		const ctime = f.stat.ctime === undefined ? {} : { ctime: f.stat.ctime };
		return { path: f.path, size: f.stat.size, mtime: f.stat.mtime, ...ctime, url: this.host.url(f.path) };
	}

	/** Send the paths that settled; one whose stat moved since the wait began waits again. */
	private fire(): void {
		this.timer = null;
		const now = this.host.now();
		const changed: DocItem[] = [];
		const deleted: string[] = [];
		for (const [path, p] of this.pending) {
			if (p.due > now) continue;
			const f = this.host.file(path);
			if (p.op !== "delete" && f && (f.stat.size !== p.size || f.stat.mtime !== p.mtime)) {
				p.due = now + SETTLE_MS;
				p.size = f.stat.size;
				p.mtime = f.stat.mtime;
				continue;
			}
			this.pending.delete(path);
			if (!f || p.op === "delete" || this.host.excluded(path)) {
				deleted.push(path);
				if (p.from) deleted.push(p.from);
			} else if (p.op === "rename" && p.from) quiet(this.sink.renamed(p.from, this.item(f)));
			else changed.push(this.item(f));
		}
		if (changed.length) quiet(this.sink.changed(changed));
		if (deleted.length) quiet(this.sink.deleted(deleted));
		this.arm();
	}

	/** List the vault's files of enabled kinds in slices and send them; files the worker has and the vault does not are dropped. */
	async catchUp(): Promise<void> {
		// A turn first: a search that waited for the same open is sent before the first slice of the list.
		await this.host.yieldNow();
		const all = this.host.files();
		let batch: DocItem[] = [];
		let start = this.host.now();
		for (const f of all) {
			if (this.stopped) return;
			if (!this.wants(f.extension) || this.host.excluded(f.path)) continue;
			batch.push(this.item(f));
			if (batch.length >= BATCH) {
				await this.sink.diff(batch, false);
				batch = [];
				start = this.host.now();
			}
			if (this.host.now() - start > SLICE_MS) {
				await this.host.yieldNow();
				start = this.host.now();
			}
		}
		await this.sink.diff(batch, true);
	}

	/** Paths waiting to settle (for tests and the status line). */
	get waiting(): number {
		return this.pending.size;
	}

	stop(): void {
		this.stopped = true;
		if (this.timer !== null) this.host.timers.clear(this.timer);
		this.timer = null;
		this.pending.clear();
	}
}

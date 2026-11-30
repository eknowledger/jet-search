import type { FileUnit } from "../readers/types";
import type { OcrCommit, OcrTodo } from "../worker/protocol";
import type { LangPlan } from "./langs";
import type { OcrImage, OcrOutcome } from "./protocol";
import { ActivityIdle, type OcrItem, type OcrProgress, type OcrQueue } from "./queue";
import { OCR_KEEP_CONF } from "./cache";
import { route, routePacks } from "./route";

/**
 * Scan and image search at work: the pages and pictures the files index lists for OCR go to the OCR queue (in
 * the background, only while the user is idle), and what OCR reads goes back to the index as the file's pages.
 * Main thread, but it only passes messages: a PDF page is read and decoded in the OCR worker (it gets the file's
 * resource URL and the page number), a picture's bytes are read by the vault adapter and handed over.
 */

export type OcrRunState = OcrProgress & {
	/** The packs this needs are not all installed: nothing runs until they are (Set up…). */
	missing: boolean;
};

export type OcrRunDeps = {
	plan: LangPlan;
	/** The installed packs. */
	installed(): Promise<ReadonlySet<string>>;
	/** The queue, from the OCR client (`Ocr.queue`). */
	queue(o: {
		idle: ActivityIdle;
		onResult: (item: OcrItem, outcome: OcrOutcome) => void;
		onProgress: (p: OcrProgress) => void;
	}): OcrQueue;
	/** The files index: what waits for OCR, and OCR's text for it. */
	todo(): Promise<OcrTodo[]>;
	commit(c: OcrCommit): Promise<void>;
	/** Where the OCR worker reads a file (its resource URL), and a picture's bytes. */
	url(path: string): string;
	read(path: string): Promise<ArrayBuffer>;
	/** The state moved on (a picture done, a pause); `indexed`: text went into the index. */
	onChange(state: OcrRunState, indexed: boolean): void;
	timers: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void };
	/** How often the index is asked again for new work while nothing waits, in ms. */
	pollMs?: number;
	/** Pages of one file sent to the index together, at most (a long scan is indexed as it goes). */
	commitEvery?: number;
	idleMs?: number;
};

type Pending = { size: number; mtime: number; left: Set<number>; units: FileUnit[]; done: number[] };

/** Outcomes after which a page is not tried again for this file's read (a later change of the file lists it again). */
const final = (o: OcrOutcome): boolean => o.ok || o.reason !== "engine";

const EMPTY: OcrProgress = { state: "stopped", done: 0, total: 0, cached: 0, noText: 0, failed: 0, secondsLeft: null };

export class OcrRun {
	/** OCR waits while this was poked lately: every key in Obsidian and every search pokes it. */
	readonly idle: ActivityIdle;
	private q: OcrQueue | null = null;
	private progress: OcrProgress = EMPTY;
	private missing = false;
	private stopped = false;
	private timer: unknown = null;
	private readonly files = new Map<string, Pending>();
	/** Pages whose engine failed this session: not queued again until the next start. */
	private readonly failed = new Set<string>();
	private refreshing: Promise<void> | null = null;
	private chain: Promise<unknown> = Promise.resolve();

	constructor(private readonly d: OcrRunDeps) {
		this.idle = new ActivityIdle(d.idleMs ?? 2000);
	}

	/** Starts when its packs are installed; false (and `missing`) when they are not. */
	async start(): Promise<boolean> {
		const installed = await this.d.installed();
		const need = new Set([
			...routePacks(route("pdf-page", this.d.plan)),
			...routePacks(route("image", this.d.plan)),
		]);
		this.missing = [...need].some((p) => !installed.has(p));
		if (this.stopped) return false;
		if (this.missing) {
			this.changed(false);
			return false;
		}
		this.q ??= this.d.queue({
			idle: this.idle,
			onResult: (item, outcome) => this.result(item, outcome),
			onProgress: (p) => {
				this.progress = p;
				this.changed(false);
				if (p.state === "done") this.later();
			},
		});
		await this.refresh();
		return true;
	}

	state(): OcrRunState {
		return { ...this.progress, missing: this.missing };
	}

	/** Activity (a key, a search): OCR waits until a quiet moment. */
	poke(): void {
		this.idle.poke();
	}

	pause(): void {
		this.q?.pause();
	}

	resume(): void {
		this.q?.resume();
	}

	get paused(): boolean {
		return this.progress.state === "paused";
	}

	stop(): void {
		this.stopped = true;
		if (this.timer !== null) this.d.timers.clear(this.timer);
		this.timer = null;
		this.q?.stop();
	}

	/** Ask the index again for pages and pictures that wait (new files read, files changed). */
	refresh(): Promise<void> {
		return (this.refreshing ??= this.list().finally(() => (this.refreshing = null)));
	}

	private async list(): Promise<void> {
		const q = this.q;
		if (!q || this.stopped) return;
		const todo = await this.d.todo();
		const items: OcrItem[] = [];
		const listed = new Set<string>();
		for (const t of todo) {
			listed.add(t.path);
			let f = this.files.get(t.path);
			if (f && (f.size !== t.size || f.mtime !== t.mtime)) {
				// Changed since: what was waiting for its old read goes.
				q.drop(t.path);
				f = undefined;
			}
			if (!f) {
				f = { size: t.size, mtime: t.mtime, left: new Set(), units: [], done: [] };
				this.files.set(t.path, f);
			}
			for (const n of t.pages) {
				const key = `${t.path}\u0000${t.size}:${t.mtime}\u0000${n}`;
				if (f.left.has(n) || this.failed.has(key)) continue;
				f.left.add(n);
				items.push(this.item(t, n));
			}
		}
		// Files gone from the list (deleted, changed and not read yet, Never index): nothing waits for them.
		for (const [p, f] of this.files)
			if (!listed.has(p) && !f.units.length) {
				q.drop(p);
				this.files.delete(p);
			}
		if (!items.length) {
			this.later();
			return;
		}
		q.add(items);
		q.start();
	}

	private item(t: OcrTodo, n: number): OcrItem {
		const { path, size } = t;
		// A TIFF is a scan or a fax: its pages are read as scanned pages are.
		if (t.image && /\.tiff?$/i.test(path))
			return {
				path,
				unit: n,
				label: `page ${n}`,
				source: "pdf-page",
				image: async (): Promise<OcrImage> => ({ type: "tiff", bytes: await this.d.read(path), page: n - 1 }),
			};
		return t.image
			? {
					path,
					unit: n,
					label: "image",
					source: "image",
					image: async (): Promise<OcrImage> => ({ type: "encoded", bytes: await this.d.read(path) }),
				}
			: {
					path,
					unit: n,
					label: `page ${n}`,
					source: "pdf-page",
					image: async (): Promise<OcrImage> => ({ type: "pdf", url: this.d.url(path), size, page: n }),
				};
	}

	private result(item: OcrItem, o: OcrOutcome): void {
		const f = this.files.get(item.path);
		if (!f) return;
		f.left.delete(item.unit);
		if (final(o)) {
			f.done.push(item.unit);
			const text = o.ok && !o.noText && o.conf >= OCR_KEEP_CONF ? o.text.trim() : "";
			if (text) f.units.push({ n: item.unit, label: item.label, text });
		} else this.failed.add(`${item.path}\u0000${f.size}:${f.mtime}\u0000${item.unit}`);
		if (!f.left.size || f.done.length >= (this.d.commitEvery ?? 16)) this.send(item.path, f);
	}

	/** What OCR read of a file goes to the index (in order, one file at a time). */
	private send(path: string, f: Pending): void {
		const c: OcrCommit = { path, size: f.size, mtime: f.mtime, units: f.units, done: f.done };
		f.units = [];
		f.done = [];
		if (!f.left.size) this.files.delete(path);
		if (!c.done.length) return;
		const indexed = c.units.length > 0;
		this.chain = this.chain
			.then(() => this.d.commit(c))
			.then(
				() => this.changed(indexed),
				() => undefined,
			);
	}

	private changed(indexed: boolean): void {
		this.d.onChange(this.state(), indexed);
	}

	/** Nothing waits: ask the index again in a while (files still being read list their scans then). */
	private later(): void {
		if (this.stopped || this.timer !== null) return;
		this.timer = this.d.timers.set(() => {
			this.timer = null;
			void this.refresh().catch(() => undefined);
		}, this.d.pollMs ?? 10_000);
	}
}

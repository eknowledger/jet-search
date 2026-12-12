import { timeLeft } from "./estimate";
import type { LangPlan } from "./langs";
import type { OcrImage, OcrJob, OcrOutcome } from "./protocol";
import { type OcrSource, route } from "./route";

/** Timers of whatever scope this runs in (the window or a worker). */
const timers = self as unknown as { setTimeout(fn: () => void, ms: number): number; clearTimeout(h: number): void };

/**
 * The OCR queue: background only, one picture at a time, only while the user is idle; pause and resume;
 * counts and the time left for the progress line. It knows nothing of files or the index: the pool adds
 * pictures and takes the results.
 */

export type OcrItem = {
	/** The file's vault path, and the unit the text belongs to (a page number; 1 for an image file). */
	path: string;
	unit: number;
	/** The unit's label, for example "page 37" or "image". */
	label: string;
	source: OcrSource;
	/** The picture's bytes, read when its turn comes (not held while it waits). */
	image: () => Promise<OcrImage>;
};

/** What runs a picture: the OCR client (a worker), or a stand-in in tests. `caps`: what its worker can do, once open. */
export type OcrRunner = {
	run(job: Omit<OcrJob, "id">): Promise<OcrOutcome>;
	readonly caps?: { webgpu: boolean } | null;
};

/** When the user is idle. OCR waits while they type or search. */
export type Idle = { isIdle(): boolean; whenIdle(): Promise<void> };

export type OcrState = "stopped" | "waiting" | "running" | "paused" | "done";

export type OcrProgress = {
	state: OcrState;
	/** Pictures done (read, found without text, or failed), of all added. */
	done: number;
	total: number;
	/** Of the done: read from the cache, found without text by the checker, failed. */
	cached: number;
	noText: number;
	failed: number;
	/** Seconds left, low and high; null when nothing is left. */
	secondsLeft: [number, number] | null;
};

export type OcrQueueOptions = {
	runner: OcrRunner;
	plan: LangPlan;
	idle: Idle;
	/** Each picture's outcome, in the order they finish. */
	onResult: (item: OcrItem, outcome: OcrOutcome) => void;
	onProgress?: (p: OcrProgress) => void;
	/** Whether PP-OCR runs on WebGPU (from the worker), for the time left. */
	webgpu?: boolean | null;
	/** Time limit per picture, in ms. */
	timeMs?: (item: OcrItem) => number;
};

/** Default time limit per picture: generous for the CPU runtime (3.8 s per image is typical there). */
export const PICTURE_TIME_MS = 60_000;

export class OcrQueue {
	private readonly pending: OcrItem[] = [];
	private readonly keys = new Set<string>();
	private state: OcrState = "stopped";
	private total = 0;
	private done = 0;
	private cached = 0;
	private noText = 0;
	private failed = 0;
	private readonly pageMs: number[] = [];
	private readonly imageMs: number[] = [];
	private wake: (() => void) | null = null;
	private loop: Promise<void> | null = null;
	webgpu: boolean | null;

	constructor(private readonly o: OcrQueueOptions) {
		this.webgpu = o.webgpu ?? null;
	}

	/** Adds pictures (a picture already waiting is not added twice). */
	add(items: Iterable<OcrItem>): void {
		for (const it of items) {
			const k = `${it.path}\u0000${it.unit}`;
			if (this.keys.has(k)) continue;
			this.keys.add(k);
			this.pending.push(it);
			this.total++;
		}
		this.emit();
		this.kick();
	}

	/** Drops a file's waiting pictures (the file changed or went). */
	drop(path: string): void {
		for (let i = this.pending.length - 1; i >= 0; i--) {
			const it = this.pending[i]!;
			if (it.path !== path) continue;
			this.pending.splice(i, 1);
			this.keys.delete(`${it.path}\u0000${it.unit}`);
			this.total--;
		}
		this.emit();
	}

	/** Starts (or restarts) the background loop. */
	start(): void {
		if (this.state === "paused") return;
		if (!this.loop) this.loop = this.run().finally(() => (this.loop = null));
	}

	pause(): void {
		if (this.state === "stopped" || this.state === "done") return;
		this.state = "paused";
		this.emit();
	}

	resume(): void {
		if (this.state !== "paused") return;
		this.state = this.pending.length ? "waiting" : "done";
		this.emit();
		this.kick();
		this.start();
	}

	/** Stops after the picture in hand; what waits stays queued for a later start. */
	stop(): void {
		this.state = "stopped";
		this.kick();
	}

	/** Resolves when the loop has ended (stopped, or nothing left). */
	idle(): Promise<void> {
		return this.loop ?? Promise.resolve();
	}

	progress(): OcrProgress {
		const left = this.pending.reduce(
			(a, it) => (it.source === "pdf-page" ? { ...a, pages: a.pages + 1 } : { ...a, images: a.images + 1 }),
			{ pages: 0, images: 0 },
		);
		const secondsLeft =
			left.pages + left.images
				? timeLeft(
						left,
						{ pageMs: this.pageMs, imageMs: this.imageMs },
						this.o.plan,
						this.webgpu,
						this.total ? this.done / this.total : 0,
					)
				: null;
		return {
			state: this.state,
			done: this.done,
			total: this.total,
			cached: this.cached,
			noText: this.noText,
			failed: this.failed,
			secondsLeft,
		};
	}

	private emit(): void {
		this.o.onProgress?.(this.progress());
	}

	private kick(): void {
		const w = this.wake;
		this.wake = null;
		w?.();
	}

	private sleep(): Promise<void> {
		return new Promise((r) => (this.wake = r));
	}

	private async run(): Promise<void> {
		if (this.state !== "paused") this.state = "waiting";
		this.emit();
		for (;;) {
			const st = this.state as OcrState;
			if (st === "stopped") break;
			if (st === "paused") {
				await this.sleep();
				continue;
			}
			if (!this.pending.length) {
				this.state = "done";
				this.emit();
				break;
			}
			if (!this.o.idle.isIdle()) {
				this.state = "waiting";
				this.emit();
				await Promise.race([this.o.idle.whenIdle(), this.sleep()]);
				continue;
			}
			const item = this.pending.shift()!;
			this.keys.delete(`${item.path}\u0000${item.unit}`);
			this.state = "running";
			this.emit();
			const outcome = await this.one(item);
			// The worker starts with the first picture: whether it reads on the GPU is known from then on.
			const caps = this.o.runner.caps;
			if (caps) this.webgpu = caps.webgpu;
			this.done++;
			if (outcome.ok && outcome.cached) this.cached++;
			else if (outcome.ok && outcome.noText) this.noText++;
			else if (!outcome.ok) this.failed++;
			if (outcome.ok && !outcome.cached)
				(item.source === "pdf-page" ? this.pageMs : this.imageMs).push(outcome.ms);
			this.o.onResult(item, outcome);
			if ((this.state as OcrState) === "running") this.state = "waiting";
			this.emit();
		}
	}

	private async one(item: OcrItem): Promise<OcrOutcome> {
		let image: OcrImage;
		try {
			image = await item.image();
		} catch (e) {
			return { ok: false, reason: "bad-image", message: e instanceof Error ? e.message : String(e), ms: 0 };
		}
		try {
			return await this.o.runner.run({
				source: item.source,
				image,
				route: route(item.source, this.o.plan),
				timeMs: this.o.timeMs?.(item) ?? PICTURE_TIME_MS,
			});
		} catch (e) {
			return { ok: false, reason: "engine", message: e instanceof Error ? e.message : String(e), ms: 0 };
		}
	}
}

/**
 * Idle as "no user activity for a while": the window pokes it on every key, search and scroll; OCR runs
 * only after `quietMs` without a poke.
 */
export class ActivityIdle implements Idle {
	private last: number;
	constructor(
		private readonly quietMs = 2000,
		private readonly now: () => number = () => Date.now(),
	) {
		this.last = -Infinity;
	}
	poke(): void {
		this.last = this.now();
	}
	isIdle(): boolean {
		return this.now() - this.last >= this.quietMs;
	}
	whenIdle(): Promise<void> {
		return new Promise((resolve) => {
			const tick = (): void => {
				const wait = this.quietMs - (this.now() - this.last);
				if (wait <= 0) resolve();
				else timers.setTimeout(tick, wait);
			};
			tick();
		});
	}
}

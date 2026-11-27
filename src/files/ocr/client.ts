// Read from main.js only when OCR starts its worker.
import code from "lazy-worker:./ocr-worker";
import type { PackBytes } from "./packs";
import type { OcrCaps, OcrJob, OcrMessage, OcrOutcome, OcrRequest } from "./protocol";
import type { OcrRunner } from "./queue";

/** Timers of whatever scope this runs in (the window or a worker). */
const timers = self as unknown as { setTimeout(fn: () => void, ms: number): number; clearTimeout(h: number): void };

/**
 * The OCR worker's other end. Starts the worker on first use with the packs it is given (read from disk by
 * `load`, checked by the worker), runs one picture at a time, and kills the worker when a picture overruns
 * its time by `graceMs` (an engine step cannot be interrupted): that picture fails as "killed", the next
 * one starts a fresh worker.
 */
export type OcrClientOptions = {
	/** The installed packs' bytes, read again whenever a worker starts. */
	load: () => Promise<Record<string, PackBytes>>;
	/** The IndexedDB name for the result cache; null: no cache. */
	cacheName: string | null;
	/**
	 * Pad the detector's input to a few fixed sizes on WebGPU. Off by default: in Obsidian (onnxruntime-web 1.31,
	 * Apple GPU) it was 9% slower per image than the image's own size, and it changes the text on some images.
	 */
	fixedShapes?: boolean;
	/** False: never use WebGPU. */
	webgpu?: boolean;
	graceMs?: number;
	/** The worker's source (tests and labs pass their own). */
	source?: string;
};

/** Opening the packs (checking about 40 MB) and starting the engines' code. */
const INIT_MS = 120_000;

type Waiter = { resolve: (m: OcrMessage) => void; reject: (e: Error) => void };

export class OcrClient implements OcrRunner {
	private worker: Worker | null = null;
	private url: string | null = null;
	private ready: Promise<OcrCaps> | null = null;
	private waiting: Waiter | null = null;
	private id = 0;
	private chain: Promise<unknown> = Promise.resolve();
	/** What the last worker could do. */
	caps: OcrCaps | null = null;

	constructor(private readonly o: OcrClientOptions) {}

	get running(): boolean {
		return !!this.worker;
	}

	/** Starts the worker (if needed) and opens the packs: what it can do. */
	open(): Promise<OcrCaps> {
		if (this.ready) return this.ready;
		const ready = (async () => {
			const packs = await this.o.load();
			const transfer: ArrayBuffer[] = [];
			for (const p of Object.values(packs)) transfer.push(p.manifest, ...Object.values(p.files));
			const m = await this.send(
				{
					op: "init",
					packs,
					cacheName: this.o.cacheName,
					fixedShapes: this.o.fixedShapes,
					webgpu: this.o.webgpu,
				},
				transfer,
				INIT_MS,
			);
			if (m.op !== "ready") throw new Error("the OCR worker did not start");
			this.caps = m.caps;
			return m.caps;
		})();
		ready.catch(() => {
			if (this.ready === ready) this.stop();
		});
		this.ready = ready;
		return ready;
	}

	/** Reads one picture (one at a time: calls wait their turn). */
	run(job: Omit<OcrJob, "id">): Promise<OcrOutcome> {
		const next = this.chain.then(() => this.runNow(job));
		this.chain = next.catch(() => undefined);
		return next;
	}

	private async runNow(job: Omit<OcrJob, "id">): Promise<OcrOutcome> {
		const t0 = performance.now();
		try {
			await this.open();
		} catch (e) {
			return { ok: false, reason: "engine", message: e instanceof Error ? e.message : String(e), ms: 0 };
		}
		const id = ++this.id;
		const img = job.image;
		const transfer = img.type === "pdf" ? [] : [img.type === "pixels" ? img.data : img.bytes];
		try {
			const m = await this.send(
				{ op: "job", job: { ...job, id } },
				transfer,
				job.timeMs + (this.o.graceMs ?? 5000),
			);
			if (m.op === "done" && m.id === id) return m.outcome;
			return {
				ok: false,
				reason: "engine",
				message: m.op === "error" ? m.message : "unexpected reply",
				ms: performance.now() - t0,
			};
		} catch (e) {
			return {
				ok: false,
				reason: "killed",
				message: e instanceof Error ? e.message : String(e),
				ms: performance.now() - t0,
			};
		}
	}

	/** Whether WebGPU opens in a worker here (a worker of its own, without packs). */
	async probe(): Promise<{ webgpu: boolean; gpu?: string }> {
		if (this.caps) return { webgpu: this.caps.webgpu, gpu: this.caps.gpu };
		const m = await this.send({ op: "probe" }, [], 10_000);
		return m.op === "probe" ? { webgpu: m.webgpu, gpu: m.gpu } : { webgpu: false };
	}

	stop(): void {
		this.worker?.terminate();
		this.worker = null;
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = null;
		this.ready = null;
		this.caps = null;
		const w = this.waiting;
		this.waiting = null;
		w?.reject(new Error("the OCR worker stopped"));
	}

	private start(): Worker {
		if (this.worker) return this.worker;
		this.url = URL.createObjectURL(new Blob([this.o.source ?? code()], { type: "text/javascript" }));
		const worker = new Worker(this.url, { name: "jet-search-ocr" });
		worker.onmessage = (e: MessageEvent<OcrMessage>) => {
			const w = this.waiting;
			this.waiting = null;
			w?.resolve(e.data);
		};
		worker.onerror = (e) => {
			e.preventDefault?.();
			const w = this.waiting;
			this.stop();
			w?.reject(new Error(e.message || "the OCR worker failed"));
		};
		this.worker = worker;
		return worker;
	}

	/** One request, one reply; kills the worker when the reply is later than `timeoutMs`. */
	private send(req: OcrRequest, transfer: Transferable[], timeoutMs: number): Promise<OcrMessage> {
		const worker = this.start();
		return new Promise<OcrMessage>((resolve, reject) => {
			const timer = timers.setTimeout(() => {
				this.stop();
				reject(new Error("the OCR worker took too long and was stopped"));
			}, timeoutMs);
			this.waiting = {
				resolve: (m) => {
					timers.clearTimeout(timer);
					resolve(m);
				},
				reject: (e) => {
					timers.clearTimeout(timer);
					reject(e);
				},
			};
			worker.postMessage(req, transfer);
		});
	}
}

// Read from main.js only when OCR starts its worker.
import code from "lazy-worker:./ocr-worker";
import { type GpuProbe, NO_GPU } from "./gpu-probe";
import type { PackBytes, PackSet } from "./packs";
import type { OcrCaps, OcrJob, OcrMessage, OcrOutcome, OcrRequest } from "./protocol";
import type { OcrRunner } from "./queue";

/** Timers of whatever scope this runs in (the window or a worker). */
const timers = self as unknown as { setTimeout(fn: () => void, ms: number): number; clearTimeout(h: number): void };

/**
 * The OCR worker's other end. Starts the worker on first use with the packs it is given (read from disk by
 * `load`, checked by the worker), runs one picture at a time, and kills the worker when a picture overruns
 * its time by `graceMs` (an engine step cannot be interrupted): that picture fails as "killed", the next
 * one starts a fresh worker. With nothing to read for `releaseMs`, the worker stops: the models it ran hold
 * gigabytes (most of them on the GPU), and opening them again takes well under a second.
 */
export type OcrClientOptions = {
	/**
	 * The installed packs' bytes and the set their PP-OCR packs are of, read again whenever a worker starts, for
	 * what its WebGPU check found.
	 */
	load: (gpu: GpuProbe) => Promise<{ packs: Record<string, PackBytes>; set: PackSet }>;
	/** A pack's manifest and some of its files, which a worker asks for again (a model it let go of). */
	loadFiles: (pack: string, names: readonly string[]) => Promise<PackBytes>;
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
	/** How long the worker is kept with nothing to read (default 30 s). */
	releaseMs?: number;
	/** The worker's source (tests and labs pass their own). */
	source?: string;
};

/**
 * Each step of opening a worker: its WebGPU check (which the worker gives up on after 10 s; this bounds a worker
 * that does not answer), then opening the packs (checking about 40 MB) and starting the engines' code.
 */
const INIT_MS = 120_000;
/** The worker is stopped after this long with nothing to read. */
const RELEASE_MS = 30_000;

type Waiter = {
	resolve: (m: OcrMessage) => void;
	reject: (e: Error) => void;
	/** The worker rests `ms`: the wait for its reply moves on by as much. */
	extend: (ms: number) => void;
};

/** A pack's buffers, handed to the worker (not copied). */
const buffers = (p: PackBytes): ArrayBuffer[] => [p.manifest, ...Object.values(p.files)];

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class OcrClient implements OcrRunner {
	private worker: Worker | null = null;
	private url: string | null = null;
	private ready: Promise<OcrCaps> | null = null;
	private waiting: Waiter | null = null;
	private id = 0;
	private chain: Promise<unknown> = Promise.resolve();
	/** Requests in hand (an open, a picture, a check); the worker is never stopped under one. */
	private busy = 0;
	private release: number | null = null;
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
			// One WebGPU check per worker, its first request: it picks the packs read, and the worker runs them on the
			// adapter it checked. It fails the open only past the open's own time.
			const gpu = this.o.webgpu === false ? NO_GPU : await this.check();
			const { packs, set } = await this.o.load(gpu);
			const m = await this.send(
				{
					op: "init",
					packs,
					set,
					gpu,
					cacheName: this.o.cacheName,
					fixedShapes: this.o.fixedShapes,
				},
				Object.values(packs).flatMap(buffers),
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
		const next = this.chain.then(() => this.held(() => this.runNow(job)));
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

	/** Whether WebGPU opens in the worker, and with `shader-f16`, before it has packs. */
	private async check(): Promise<GpuProbe> {
		const m = await this.send({ op: "probe" }, [], INIT_MS);
		return m.op === "probe" ? { webgpu: m.webgpu, gpu: m.gpu, f16: m.f16 } : NO_GPU;
	}

	/** Runs `fn` with the worker held; after the last one, the worker stops once `releaseMs` passed idle. */
	private async held<T>(fn: () => Promise<T>): Promise<T> {
		this.busy++;
		this.cancelRelease();
		try {
			return await fn();
		} finally {
			if (--this.busy === 0 && this.worker)
				this.release = timers.setTimeout(() => {
					this.release = null;
					if (this.busy === 0) this.stop();
				}, this.o.releaseMs ?? RELEASE_MS);
		}
	}

	private cancelRelease(): void {
		if (this.release !== null) timers.clearTimeout(this.release);
		this.release = null;
	}

	stop(): void {
		this.cancelRelease();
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
			// packs asked for again are answered on the side: the picture being read waits for them
			if (e.data.op === "need") return void this.reload(worker, e.data);
			if (e.data.op === "rest") return void this.waiting?.extend(e.data.ms);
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

	/**
	 * Reads the files a worker asks for again and hands them over, unless that worker stopped meanwhile. A
	 * failure is answered too, with why: the worker's picture waits for the answer.
	 */
	private async reload(worker: Worker, need: Extract<OcrMessage, { op: "need" }>): Promise<void> {
		const failed = (e: unknown): OcrRequest => ({ op: "files", id: need.id, pack: null, message: message(e) });
		let reply: OcrRequest;
		try {
			reply = { op: "files", id: need.id, pack: await this.o.loadFiles(need.pack, need.names) };
		} catch (e) {
			reply = failed(e);
		}
		if (this.worker !== worker) return;
		try {
			worker.postMessage(reply, reply.op === "files" && reply.pack ? buffers(reply.pack) : []);
		} catch (e) {
			worker.postMessage(failed(e));
		}
	}

	/**
	 * One request, one reply; kills the worker when the reply is later than `timeoutMs`, plus the time the
	 * worker said it rested meanwhile.
	 */
	private send(req: OcrRequest, transfer: Transferable[], timeoutMs: number): Promise<OcrMessage> {
		const worker = this.start();
		return new Promise<OcrMessage>((resolve, reject) => {
			/** Rests the worker told of that the wait has not yet added. */
			let rested = 0;
			const late = (): void => {
				if (rested > 0) {
					timer = timers.setTimeout(late, rested);
					rested = 0;
					return;
				}
				this.stop();
				reject(new Error("the OCR worker took too long and was stopped"));
			};
			let timer = timers.setTimeout(late, timeoutMs);
			this.waiting = {
				resolve: (m) => {
					timers.clearTimeout(timer);
					resolve(m);
				},
				reject: (e) => {
					timers.clearTimeout(timer);
					reject(e);
				},
				extend: (ms) => {
					rested += ms;
				},
			};
			worker.postMessage(req, transfer);
		});
	}
}

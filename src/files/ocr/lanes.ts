import type { Decoded, LaneResult, Lanes } from "./core";
import type { RecModel } from "./langs";
import type { GpuAdapter } from "./gpu-probe";
import { inSet, type PackSet } from "./packs";
import type { OpenJpegModule } from "./pageimage";
import {
	DB_GATE,
	DB_V5,
	DB_V6,
	detect,
	detShape,
	gateSaysText,
	OcrTimeout,
	parseDict,
	ppocr,
	type PpInput,
	type Recogniser,
	Scratch,
	type Session,
} from "./ppocr";
import { GATE_LIMIT, type PpRoute, type TessRoute } from "./route";
import { type OpenPacks, PackFiles, type Reload } from "./pack-files";
import { runtimeLoader, runtimeScript } from "./runtime-code";
import { UnexpectedCode } from "./runtime-patch";
import { wait } from "../worker/timers";

/**
 * The engines, in the OCR worker, loaded only from the opened packs' bytes (checked against their pins
 * before they get here): tesseract-wasm on one thread, and onnxruntime-web with WebGPU when the machine
 * has it, else wasm on one thread (Obsidian is not cross-origin isolated, so wasm threads are not there).
 * Code from a pack is loaded from a blob of its checked bytes; nothing is fetched. The runtime's code and
 * binary and each model are let go of once loaded (pack-files.ts).
 */

type TessEngine = {
	loadModel(model: Uint8Array): void;
	loadImage(image: ImageData): void;
	setVariable(name: string, value: string): void;
	getText(): string;
	getTextBoxes(unit: "line" | "word"): Array<{ text: string; confidence: number }>;
	clearImage(): void;
	destroy(): void;
};
type TessLib = { createOCREngine(o: { wasmBinary: Uint8Array }): Promise<TessEngine> };

export type OrtSessionOptions = {
	executionProviders: string[];
	graphOptimizationLevel: string;
	logSeverityLevel?: number;
	/** The model's weights, by the file name the model gives them. */
	externalData?: Array<{ path: string; data: Uint8Array }>;
};
/** What the OCR lanes use of onnxruntime-web. */
export type Ort = {
	env: {
		wasm: { numThreads: number; proxy: boolean; wasmPaths?: unknown; wasmBinary?: ArrayBufferLike | Uint8Array };
		/** The adapter WebGPU sessions run on (`env.webgpu.adapter`). */
		webgpu: { adapter?: unknown };
		logLevel?: string;
	};
	Tensor: new (type: "float32" | "uint8", data: Float32Array | Uint8Array, dims: number[]) => unknown;
	InferenceSession: { create(model: Uint8Array, o: OrtSessionOptions): Promise<Session> };
};

type OpenJpegFactory = (o: {
	instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) => object;
	warn: () => void;
}) => Promise<OpenJpegModule>;

/**
 * Where the engines' code runs: the OCR worker's own scope (`workerScope`). Running a pack's script sets
 * the engine it holds on the scope.
 */
export type EngineScope = {
	/** Runs a classic script from its bytes. */
	run(code: Uint8Array): void;
	/** A URL to import a module from (the runtime's wasm loader), until it is revoked. */
	moduleUrl(code: Uint8Array): string;
	revoke(url: string): void;
	readonly ort?: Ort;
	readonly tesseractWasm?: TessLib;
	readonly OpenJPEGModule?: { default: OpenJpegFactory };
};

const blobUrl = (bytes: Uint8Array): string =>
	URL.createObjectURL(new Blob([bytes as BlobPart], { type: "text/javascript" }));

/** The worker's scope: scripts from blobs of their checked bytes, each blob gone as soon as it ran. */
export const workerScope = (): EngineScope => {
	const scope = self as unknown as { importScripts(...urls: string[]): void } & Omit<
		EngineScope,
		"run" | "moduleUrl" | "revoke"
	>;
	return {
		run: (code) => {
			const url = blobUrl(code);
			try {
				scope.importScripts(url);
			} finally {
				URL.revokeObjectURL(url);
			}
		},
		moduleUrl: blobUrl,
		revoke: (url) => URL.revokeObjectURL(url),
		get ort() {
			return scope.ort;
		},
		get tesseractWasm() {
			return scope.tesseractWasm;
		},
		get OpenJPEGModule() {
			return scope.OpenJPEGModule;
		},
	};
};

/** A session says what its input takes: a detector may take 8-bit planes (and normalise them itself). */
const typed = (s: Session & { readonly inputMetadata?: ReadonlyArray<{ type?: string }> }): Session =>
	s.inputMetadata?.[0]?.type === "uint8" ? Object.assign(s, { inputType: "uint8" as const }) : s;

/** After this many pictures failed on the GPU (and were read on the CPU), the worker stays on the CPU. */
const GPU_FAILS = 3;
/** The checker's second look, for pictures with a long side of at least GATE_SECOND_FROM px. */
const GATE_SECOND_FROM = 1600;
const GATE_SECOND_LIMIT = 1280;

/** Tesseract images larger than this are recreated with a fresh engine afterwards (wasm memory never shrinks). */
const TESS_BIG_PIXELS = 12_000_000;

/**
 * How long the OCR worker rests after a GPU session opens and after its first run, once each. Each of these
 * runs code of the runtime's wasm for the first time, and the browser then optimises its largest functions in
 * the background, with up to 265 MB of compiler memory each, for about a second. Back to back, three of them
 * at once took the window to about 900 MB at the start of every worker; spaced, about 580 MB (in Obsidian, 280
 * photos). A rest does not count against a picture's time limit.
 */
export const GPU_SETTLE_MS = 1500;

/** Where a session runs. */
type Device = "gpu" | "cpu";

export type LaneOptions = {
	/** A WebGPU adapter opens here. */
	webgpu: boolean;
	/** It has `shader-f16`. */
	f16: boolean;
	/** The set the PP-OCR packs are of: the lanes name them by their full-precision ids. */
	set: PackSet;
	fixedShapes: boolean;
	/** The adapter the worker's check found (null: the runtime asks for its own). */
	adapter: GpuAdapter | null;
	/** Each rest after a GPU session opens and after its first run, in ms: GPU_SETTLE_MS when not given. */
	settleMs?: number;
	/** Told as each rest starts, with its length (the worker tells the client, whose wait moves on by as much). */
	onRest?: (ms: number) => void;
};

export class WorkerLanes implements Lanes {
	private tessLib: Promise<TessLib> | null = null;
	private tess: { lang: string; engine: TessEngine } | null = null;
	private ort: Promise<Ort> | null = null;
	/** The runtime once loaded (sessions are only opened after it is). */
	private loadedOrt: Ort | null = null;
	private readonly files: PackFiles;
	private readonly sessions = new Map<string, Promise<Session>>();
	/** The last session to open: the next one opens after it. */
	private opening: Promise<unknown> = Promise.resolve();
	private readonly recs = new Map<string, Promise<Recogniser>>();
	private gpuFails = 0;
	/** Whether PP-OCR runs on WebGPU (false after a WebGPU session failed to open). */
	webgpu: boolean;
	/** Why WebGPU did not open, when it did not. */
	gpuError: string | null = null;
	/**
	 * Whether WebGPU may run these packs at all: not the half-precision ones without `shader-f16`, whose
	 * sessions open there but read no text, without an error (on the CPU they read as they should).
	 */
	private readonly gpuReadsSet: boolean;
	/** The runtime's wasm loader, until the runtime has imported it (at its first session). */
	private loaderUrl: string | null = null;
	/** The time rested so far (see GPU_SETTLE_MS), in ms. */
	private restedMs = 0;

	constructor(
		packs: OpenPacks,
		private readonly o: LaneOptions,
		reload: Reload,
		private readonly scope: EngineScope,
	) {
		this.webgpu = o.webgpu;
		this.gpuReadsSet = o.set === "f32" || o.f16;
		this.files = new PackFiles(packs, reload);
	}

	/** A PP-OCR pack's id in the set opened, from its full-precision id; a scan pack's as it is. */
	private pack(id: string): string {
		return inSet(id, this.o.set);
	}

	has(pack: string): boolean {
		return this.files.has(this.pack(pack));
	}

	rested(): number {
		return this.restedMs;
	}

	/** A rest of GPU_SETTLE_MS (see there), counted as it starts. */
	private async settle(): Promise<void> {
		const ms = this.o.settleMs ?? GPU_SETTLE_MS;
		if (ms <= 0) return;
		this.restedMs += ms;
		this.o.onRest?.(ms);
		await wait(ms);
	}

	/** A session whose first run is followed by a rest. */
	private settledFirstRun(s: Session): Session {
		const run = s.run.bind(s);
		let first = true;
		return Object.assign(s, {
			run: async (feeds: Record<string, unknown>) => {
				const out = await run(feeds);
				if (first) {
					first = false;
					await this.settle();
				}
				return out;
			},
		});
	}

	/**
	 * `deadline` (a `performance.now()` time), moved on by the time the lanes rest from now: as each check of a
	 * run asks it.
	 */
	private due(deadline: number): () => number {
		const from = this.restedMs;
		return () => deadline + this.restedMs - from;
	}

	/** Whether PP-OCR runs on WebGPU now. */
	get onWebGpu(): boolean {
		return this.onGpu(true);
	}

	// ---- Tesseract

	private async tessEngine(lang: string): Promise<TessEngine> {
		if (this.tess?.lang === lang) return this.tess.engine;
		this.tessLib ??= this.files.take("scan", "tesseract.js").then(([code]) => {
			// a classic script (the pack builder bundles tesseract-wasm so) that sets self.tesseractWasm
			this.scope.run(code);
			const lib = this.scope.tesseractWasm;
			if (!lib) throw new Error("the Tesseract engine did not load");
			return lib;
		});
		const lib = await this.tessLib;
		const model =
			lang === "eng"
				? this.files.keep("scan", "eng.traineddata")
				: this.files.keep(`scan-${lang}`, `${lang}.traineddata`);
		// one model per engine: loading a second model into an engine keeps the first, so a new language gets a new engine
		this.tess?.engine.destroy();
		this.tess = null;
		const engine = await lib.createOCREngine({ wasmBinary: this.files.keep("scan", "tesseract-core.wasm") });
		engine.loadModel(model);
		this.tess = { lang, engine };
		return engine;
	}

	async tesseract(img: Decoded, r: TessRoute, deadline: number): Promise<LaneResult> {
		let best: LaneResult | null = null;
		for (const lang of r.langs) {
			if (performance.now() > deadline) {
				if (best) return best;
				throw new OcrTimeout();
			}
			const engine = await this.tessEngine(lang);
			engine.setVariable("tessedit_pageseg_mode", "3");
			engine.loadImage(img.rgba() as ImageData);
			const text = engine.getText().replace(/\n+$/, "");
			const lines = engine.getTextBoxes("line");
			engine.clearImage();
			const chars = lines.reduce((s, l) => s + l.text.trim().length, 0);
			const conf = chars ? lines.reduce((s, l) => s + l.confidence * l.text.trim().length, 0) / chars : 0;
			const res = { text, conf, engine: `tesseract:${lang}` };
			if (!best || res.conf > best.conf) best = res;
			if (img.width * img.height > TESS_BIG_PIXELS) {
				this.tess?.engine.destroy();
				this.tess = null;
			}
			if (res.conf >= 0.6) break;
		}
		return best!;
	}

	// ---- JPEG 2000 page images (pdf.js's OpenJPEG build, in the scan pack)

	private openJpeg: Promise<OpenJpegModule | null> | null = null;

	/** The OpenJPEG module, or null when the scan pack does not have it. */
	jpx(): Promise<OpenJpegModule | null> {
		this.openJpeg ??= (async () => {
			if (!this.files.hasFile("scan", "openjpeg.js") || !this.files.hasFile("scan", "openjpeg.wasm")) return null;
			const [code, binary] = await this.files.take("scan", "openjpeg.js", "openjpeg.wasm");
			this.scope.run(code);
			const factory = this.scope.OpenJPEGModule?.default;
			if (!factory) throw new Error("the JPEG 2000 decoder did not load");
			// the module keeps this function: the binary's bytes go once instantiated
			let wasm: Uint8Array | null = binary;
			return factory({
				instantiateWasm: (imports, done) => {
					const bytes = wasm;
					wasm = null;
					if (!bytes) throw new Error("the JPEG 2000 decoder was instantiated twice");
					void WebAssembly.instantiate(bytes as BufferSource, imports).then((r) => done(r.instance));
					return {};
				},
				warn: () => undefined,
			});
		})();
		this.openJpeg.catch(() => (this.openJpeg = null));
		return this.openJpeg;
	}

	// ---- PP-OCR

	private runtime(): Promise<Ort> {
		this.ort ??= (async () => {
			// The runtime as checked, with Jet's changes (runtime-code.ts).
			const [code, loader, binary] = await this.files.take(
				this.pack("photo"),
				"ort.js",
				"ort-wasm.mjs",
				"ort-wasm.wasm",
			);
			const text = (b: Uint8Array): string => new TextDecoder().decode(b);
			const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
			const runtimeCode = runtimeScript(text(code));
			const loaderCode = runtimeLoader(text(loader));
			this.scope.run(bytes(runtimeCode));
			const ort = this.scope.ort;
			if (!ort) throw new Error("the OCR runtime did not load");
			this.loaderUrl = this.scope.moduleUrl(bytes(loaderCode));
			ort.env.wasm.numThreads = 1;
			ort.env.wasm.proxy = false;
			ort.env.wasm.wasmPaths = { mjs: this.loaderUrl };
			ort.env.wasm.wasmBinary = binary;
			ort.env.logLevel = "error";
			// The adapter checked, before any session: onnxruntime-web 1.31.1 reads `env.webgpu.adapter` once, as
			// its WebGPU backend starts at the first WebGPU session, asks `navigator.gpu` for one only when it is
			// unset, and makes it read-only then.
			if (this.o.adapter) ort.env.webgpu.adapter = this.o.adapter;
			this.loadedOrt = ort;
			return ort;
		})();
		// a runtime Jet's changes do not fit stays refused (reading it again would give the same bytes)
		this.ort.catch((e: unknown) => {
			if (!(e instanceof UnexpectedCode)) this.ort = null;
		});
		return this.ort;
	}

	/**
	 * A model's session on the GPU (when it is asked for and WebGPU is still on) or on the CPU, kept by the
	 * device it opened on: a GPU open that failed and fell back is the CPU's session, which the next picture
	 * (on the CPU) finds. Sessions open one at a time: the runtime keeps the weights it is given in one table
	 * for all sessions, emptied whenever one has opened.
	 */
	private session(pack: string, name: string, gpu: boolean): Promise<Session> {
		const device: Device = this.onGpu(gpu) ? "gpu" : "cpu";
		const key = (d: Device): string => `${d}:${pack}/${name}`;
		const known = this.sessions.get(key(device));
		if (known) return known;
		const s: Promise<Session> = this.opening.then(async () => {
			const opened = await this.open(pack, name, device, () => this.sessions.get(key("cpu")));
			if (opened.device !== device) {
				this.sessions.delete(key(device));
				this.sessions.set(key(opened.device), s);
			}
			if (opened.device === "cpu") return opened.session;
			// a rest once open (the next session opens after it), and after its first run
			await this.settle();
			return this.settledFirstRun(opened.session);
		});
		this.opening = s.catch(() => undefined);
		s.catch(() => {
			if (this.sessions.get(key(device)) === s) this.sessions.delete(key(device));
		});
		this.sessions.set(key(device), s);
		return s;
	}

	/**
	 * Opens a model on `device`, or on the CPU when WebGPU fails to open it (then WebGPU is off): as `onCpu`,
	 * the model's CPU session, when it has one already. Its weights are beside it in the pack (`det.onnx`,
	 * `det.data`), as external data: on the GPU the runtime uploads them from those bytes, not through its
	 * wasm memory, which never shrinks.
	 */
	private async open(
		pack: string,
		name: string,
		device: Device,
		onCpu: () => Promise<Session> | undefined,
	): Promise<{ session: Session; device: Device }> {
		const ort = await this.runtime();
		// the model's bytes are held only while it opens: the session has its own copy
		const weights = name.replace(/\.onnx$/, ".data");
		const [model, data] = this.files.hasFile(pack, weights)
			? await this.files.take(pack, name, weights)
			: await this.files.take(pack, name);
		const base = {
			graphOptimizationLevel: "all",
			logSeverityLevel: 3,
			...(data ? { externalData: [{ path: weights, data }] } : {}),
		};
		try {
			if (device === "gpu")
				try {
					const session = await ort.InferenceSession.create(model, {
						...base,
						executionProviders: ["webgpu"],
					});
					return { session: typed(session), device: "gpu" };
				} catch (e) {
					this.gpuError = e instanceof Error ? e.message : String(e);
					console.warn("Jet Search: WebGPU did not open for OCR, using the CPU", e);
					this.webgpu = false;
					const known = onCpu();
					if (known) return { session: await known, device: "cpu" };
				}
			try {
				const session = await ort.InferenceSession.create(model, { ...base, executionProviders: ["wasm"] });
				return { session: typed(session), device: "cpu" };
			} catch (e) {
				const m = e instanceof Error ? e.message : String(e);
				throw new Error(this.gpuError ? `${m} (WebGPU first failed: ${this.gpuError})` : m, { cause: e });
			}
		} finally {
			this.runtimeStarted(ort);
		}
	}

	/**
	 * The runtime compiled its binary and imported its loader when it opened its first session (or never
	 * will): both go, once.
	 */
	private runtimeStarted(ort: Ort): void {
		if (!this.loaderUrl) return;
		ort.env.wasm.wasmBinary = undefined;
		this.scope.revoke(this.loaderUrl);
		this.loaderUrl = null;
	}

	private async recogniser(m: RecModel, gpu: boolean): Promise<Recogniser> {
		const key = `${this.onGpu(gpu) ? "gpu" : "cpu"}:${m}`;
		let r = this.recs.get(key);
		if (!r) {
			const pack = this.pack(m === "v6" ? "photo" : `photo-${m}`);
			r = this.session(pack, "rec.onnx", gpu).then((session) => ({
				session,
				dict: parseDict(new TextDecoder().decode(this.files.keep(pack, "dict.txt"))),
			}));
			r.catch(() => this.recs.delete(key));
			this.recs.set(key, r);
		}
		return r;
	}

	/**
	 * Whether a run asked on the GPU has its sessions there: not once WebGPU failed to open one (they then
	 * opened on the CPU).
	 */
	private onGpu(gpu: boolean): boolean {
		return gpu && this.webgpu && this.gpuReadsSet;
	}

	/**
	 * Runs on the GPU when WebGPU is on; a picture whose GPU run fails (a kernel that does not fit, a lost
	 * device) is read again on the CPU. After GPU_FAILS such pictures the worker stays on the CPU. A run whose
	 * sessions fell back to the CPU as they opened (even only its recogniser's, mid-run) says the CPU.
	 */
	private async onDevice<T>(run: (gpu: boolean) => Promise<T>): Promise<{ out: T; gpu: boolean }> {
		if (this.onGpu(true))
			try {
				const out = await run(true);
				return { out, gpu: this.onGpu(true) };
			} catch (e) {
				if (e instanceof OcrTimeout) throw e;
				this.gpuError = e instanceof Error ? e.message : String(e);
				this.gpuFails++;
				console.warn("Jet Search: an OCR run failed on the GPU, reading it on the CPU", e);
				if (this.gpuFails >= GPU_FAILS) this.webgpu = false;
			}
		return { out: await run(false), gpu: false };
	}

	/** The arrays PP-OCR works in, kept from one picture to the next. */
	private readonly scratch = new Scratch();

	/**
	 * A picture for PP-OCR. Its full RGBA is read only when `whole`: otherwise the detector reads a scaled
	 * copy, which the decoder makes from the picture's bitmap without reading it whole.
	 */
	private input(img: Decoded, whole = true, next?: { w: number; h: number }): PpInput {
		return {
			px: { data: whole ? img.rgba().data : new Uint8Array(0), channels: 4 },
			iw: img.width,
			ih: img.height,
			scaled: async (w, h) => ({ data: await img.scaled(w, h, next), channels: 4 }),
		};
	}

	private tensor = (data: Float32Array | Uint8Array, dims: number[]): unknown => {
		// a tensor is made only for a session, which opened with the runtime
		const ort = this.loadedOrt;
		if (!ort) throw new Error("the OCR runtime is not loaded");
		return new ort.Tensor(data instanceof Uint8Array ? "uint8" : "float32", data, dims);
	};

	/** The checker's runs are short: they do not stop at the picture's time limit (the core checks it after). */
	async gate(img: Decoded, _deadline: number): Promise<boolean> {
		// the checker reads a small copy (a picture it finds no text in is never read whole), or the picture
		// itself when it is small already
		// on a large picture, the 1280 px copy (its second look, or else the detector's) is made with the 640 px one
		const large = Math.max(img.width, img.height) >= GATE_SECOND_FROM;
		const second = detShape(img.width, img.height, GATE_SECOND_LIMIT);
		const next = large ? { w: second.sw, h: second.sh } : undefined;
		const small = this.input(img, img.width <= GATE_LIMIT && img.height <= GATE_LIMIT, next);
		const { out } = await this.onDevice(async (gpu) => {
			const det = await this.session(this.pack("checker"), "det.onnx", gpu);
			const at = async (limit: number): Promise<boolean> =>
				gateSaysText(
					(
						await detect(small, {
							tensor: this.tensor,
							det,
							db: DB_GATE,
							limit,
							fixed: this.o.fixedShapes && this.onGpu(gpu),
							scratch: this.scratch,
						})
					).rects,
				);
			if (await at(GATE_LIMIT)) return true;
			// a large picture whose text is small at 640 px (a phone photo of a page): a second look at 1280 px
			return large && (await at(GATE_SECOND_LIMIT));
		});
		return out;
	}

	async ppocr(img: Decoded, r: PpRoute, deadline: number): Promise<LaneResult> {
		const input = this.input(img);
		const due = this.due(deadline);
		const { out, gpu } = await this.onDevice(async (gpu) => {
			const det = await this.session(this.pack(r.det === "v6" ? "photo" : "photo-det5"), "det.onnx", gpu);
			const rec: Recogniser[] = [];
			for (const m of r.rec) rec.push(await this.recogniser(m, gpu));
			return ppocr(input, {
				tensor: this.tensor,
				det,
				db: r.det === "v6" ? DB_V6 : DB_V5,
				rec,
				limit: r.limit,
				fixed: this.o.fixedShapes && this.onGpu(gpu),
				deadline: due,
				scratch: this.scratch,
			});
		});
		return { text: out.text, conf: out.conf, engine: `ppocr:${r.rec.join("+")}${gpu ? ":gpu" : ""}` };
	}

	close(): void {
		this.tess?.engine.destroy();
		this.tess = null;
		if (this.loaderUrl) this.scope.revoke(this.loaderUrl);
		this.loaderUrl = null;
	}
}

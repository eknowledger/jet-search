import type { Decoded, LaneResult, Lanes } from "./core";
import type { RecModel } from "./langs";
import type { OpenJpegModule } from "./pageimage";
import {
	DB_GATE,
	DB_V5,
	DB_V6,
	detect,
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
import { capGpuPool } from "./gpu-pool";
import { keyReduceShaders } from "./reduce-key";
import { type OpenPacks, PackFiles, type Reload } from "./pack-files";
import { dropLoaderBinary, dropRuntimeBinary } from "./wasm-binary";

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

type OrtSessionOptions = {
	executionProviders: string[];
	graphOptimizationLevel: string;
	logSeverityLevel?: number;
	/** The model's weights, by the file name the model gives them. */
	externalData?: Array<{ path: string; data: Uint8Array }>;
};
type Ort = {
	env: {
		wasm: { numThreads: number; proxy: boolean; wasmPaths?: unknown; wasmBinary?: ArrayBufferLike | Uint8Array };
		logLevel?: string;
	};
	Tensor: new (type: "float32" | "uint8", data: Float32Array | Uint8Array, dims: number[]) => unknown;
	InferenceSession: { create(model: Uint8Array, o: OrtSessionOptions): Promise<Session> };
};

type OpenJpegFactory = (o: {
	instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) => object;
	warn: () => void;
}) => Promise<OpenJpegModule>;
type Scope = {
	importScripts(...urls: string[]): void;
	ort?: Ort;
	tesseractWasm?: TessLib;
	OpenJPEGModule?: { default: OpenJpegFactory };
};

const blobUrl = (bytes: Uint8Array, type: string): string =>
	URL.createObjectURL(new Blob([bytes as BlobPart], { type }));

/** Runs a classic script from its bytes; its blob goes as soon as it ran. */
const importScript = (scope: Scope, code: Uint8Array): void => {
	const url = blobUrl(code, "text/javascript");
	try {
		scope.importScripts(url);
	} finally {
		URL.revokeObjectURL(url);
	}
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

export type LaneOptions = { webgpu: boolean; fixedShapes: boolean };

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
	private readonly urls: string[] = [];

	constructor(
		packs: OpenPacks,
		private readonly o: LaneOptions,
		reload: Reload,
	) {
		this.webgpu = o.webgpu;
		this.files = new PackFiles(packs, reload);
	}

	has(pack: string): boolean {
		return this.files.has(pack);
	}

	// ---- Tesseract

	private async tessEngine(lang: string): Promise<TessEngine> {
		if (this.tess?.lang === lang) return this.tess.engine;
		this.tessLib ??= this.files.take("scan", "tesseract.js").then(([code]) => {
			// a classic script (the pack builder bundles tesseract-wasm so) that sets self.tesseractWasm
			const scope = self as unknown as Scope;
			importScript(scope, code);
			if (!scope.tesseractWasm) throw new Error("the Tesseract engine did not load");
			return scope.tesseractWasm;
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
			const scope = self as unknown as Scope;
			const [code, wasm] = await this.files.take("scan", "openjpeg.js", "openjpeg.wasm");
			importScript(scope, code);
			const factory = scope.OpenJPEGModule?.default;
			if (!factory) throw new Error("the JPEG 2000 decoder did not load");
			return factory({
				instantiateWasm: (imports, done) => {
					void WebAssembly.instantiate(wasm as BufferSource, imports).then((r) => done(r.instance));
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
			const scope = self as unknown as Scope;
			// The runtime as checked, with its GPU buffer pool kept to small buffers (gpu-pool.ts), its reduce
			// shaders keyed by the sizes they reduce over (reduce-key.ts), and its wasm backend and loader
			// letting go of the wasm binary once instantiated (wasm-binary.ts).
			const [code, loader, binary] = await this.files.take("photo", "ort.js", "ort-wasm.mjs", "ort-wasm.wasm");
			const text = (b: Uint8Array): string => new TextDecoder().decode(b);
			importScript(scope, new TextEncoder().encode(dropRuntimeBinary(keyReduceShaders(capGpuPool(text(code))))));
			const ort = scope.ort;
			if (!ort) throw new Error("the OCR runtime did not load");
			const glue = blobUrl(new TextEncoder().encode(dropLoaderBinary(text(loader))), "text/javascript");
			this.urls.push(glue);
			ort.env.wasm.numThreads = 1;
			ort.env.wasm.proxy = false;
			ort.env.wasm.wasmPaths = { mjs: glue };
			ort.env.wasm.wasmBinary = binary;
			ort.env.logLevel = "error";
			this.loadedOrt = ort;
			return ort;
		})();
		this.ort.catch(() => (this.ort = null));
		return this.ort;
	}

	/**
	 * A model's session on the GPU (when WebGPU is on and opens) or on the CPU. Its weights are beside it in
	 * the pack (`det.onnx`, `det.data`), as external data: on the GPU the runtime uploads them from those
	 * bytes, not through its wasm memory, which never shrinks. Sessions open one at a time: the runtime keeps
	 * the weights it is given in one table for all sessions, emptied whenever one has opened.
	 */
	private session(pack: string, name: string, gpu: boolean): Promise<Session> {
		const key = `${gpu ? "gpu" : "cpu"}:${pack}/${name}`;
		let s = this.sessions.get(key);
		if (!s) {
			s = this.opening.then(async () => {
				const ort = await this.runtime();
				// the model's bytes are held only while it opens: the session has its own copy
				const weights = name.replace(/\.onnx$/, ".data");
				const [model, data] = await this.files.take(pack, name, weights);
				const base = {
					graphOptimizationLevel: "all",
					logSeverityLevel: 3,
					externalData: [{ path: weights, data }],
				};
				try {
					if (gpu)
						try {
							return typed(
								await ort.InferenceSession.create(model, { ...base, executionProviders: ["webgpu"] }),
							);
						} catch (e) {
							this.gpuError = e instanceof Error ? e.message : String(e);
							console.warn("Jet Search: WebGPU did not open for OCR, using the CPU", e);
							this.webgpu = false;
						}
					try {
						return typed(
							await ort.InferenceSession.create(model, { ...base, executionProviders: ["wasm"] }),
						);
					} catch (e) {
						const m = e instanceof Error ? e.message : String(e);
						throw new Error(this.gpuError ? `${m} (WebGPU first failed: ${this.gpuError})` : m, {
							cause: e,
						});
					}
				} finally {
					// the runtime compiled its binary when it opened its first session (or never will): it goes
					ort.env.wasm.wasmBinary = undefined;
				}
			});
			this.opening = s.catch(() => undefined);
			s.catch(() => this.sessions.delete(key));
			this.sessions.set(key, s);
		}
		return s;
	}

	private async recogniser(m: RecModel, gpu: boolean): Promise<Recogniser> {
		const key = `${gpu ? "gpu" : "cpu"}:${m}`;
		let r = this.recs.get(key);
		if (!r) {
			const pack = m === "v6" ? "photo" : `photo-${m}`;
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
	 * Runs on the GPU when WebGPU is on; a picture whose GPU run fails (a kernel that does not fit, a lost
	 * device) is read again on the CPU. After GPU_FAILS such pictures the worker stays on the CPU.
	 */
	private async onDevice<T>(run: (gpu: boolean) => Promise<T>): Promise<{ out: T; gpu: boolean }> {
		if (this.webgpu)
			try {
				return { out: await run(true), gpu: true };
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

	/** A picture for PP-OCR: its RGBA, the whole picture's only when `whole` (the checker reads a scaled copy). */
	private input(img: Decoded, whole = true): PpInput {
		return {
			px: { data: whole ? img.rgba().data : new Uint8Array(0), channels: 4 },
			iw: img.width,
			ih: img.height,
			scaled: async (w, h) => ({ data: await img.scaled(w, h), channels: 4 }),
		};
	}

	private tensor = (data: Float32Array | Uint8Array, dims: number[]): unknown => {
		// a tensor is made only for a session, which opened with the runtime
		const ort = this.loadedOrt;
		if (!ort) throw new Error("the OCR runtime is not loaded");
		return new ort.Tensor(data instanceof Uint8Array ? "uint8" : "float32", data, dims);
	};

	async gate(img: Decoded, deadline: number): Promise<boolean> {
		// the checker reads a small copy: the full picture's pixels only when it is small already
		const small = this.input(img, img.width <= GATE_LIMIT && img.height <= GATE_LIMIT);
		const { out } = await this.onDevice(async (gpu) => {
			const det = await this.session("checker", "det.onnx", gpu);
			const at = async (limit: number): Promise<boolean> =>
				gateSaysText(
					(
						await detect(small, {
							tensor: this.tensor,
							det,
							db: DB_GATE,
							limit,
							fixed: this.o.fixedShapes && gpu,
							deadline,
							scratch: this.scratch,
						})
					).rects,
				);
			if (await at(GATE_LIMIT)) return true;
			// a large picture whose text is small at 640 px (a phone photo of a page): a second look at 1280 px
			return Math.max(img.width, img.height) >= GATE_SECOND_FROM && (await at(GATE_SECOND_LIMIT));
		});
		return out;
	}

	async ppocr(img: Decoded, r: PpRoute, deadline: number): Promise<LaneResult> {
		const input = this.input(img);
		const { out, gpu } = await this.onDevice(async (gpu) => {
			const det = await this.session(r.det === "v6" ? "photo" : "photo-det5", "det.onnx", gpu);
			const rec: Recogniser[] = [];
			for (const m of r.rec) rec.push(await this.recogniser(m, gpu));
			return ppocr(input, {
				tensor: this.tensor,
				det,
				db: r.det === "v6" ? DB_V6 : DB_V5,
				rec,
				limit: r.limit,
				fixed: this.o.fixedShapes && gpu,
				deadline,
				scratch: this.scratch,
			});
		});
		return { text: out.text, conf: out.conf, engine: `ppocr:${r.rec.join("+")}${gpu ? ":gpu" : ""}` };
	}

	close(): void {
		this.tess?.engine.destroy();
		this.tess = null;
		for (const u of this.urls) URL.revokeObjectURL(u);
	}
}

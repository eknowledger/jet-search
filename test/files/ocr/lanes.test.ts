import { describe, expect, it, vi } from "vitest";
import type { Decoded } from "../../../src/files/ocr/core";
import type { GpuAdapter } from "../../../src/files/ocr/gpu-probe";
import {
	type EngineScope,
	GPU_SETTLE_MS,
	type Ort,
	type OrtSessionOptions,
	WorkerLanes,
} from "../../../src/files/ocr/lanes";
import type { OpenPacks } from "../../../src/files/ocr/pack-files";
import { inSet, type PackSet } from "../../../src/files/ocr/packs";
import type { PpRoute } from "../../../src/files/ocr/route";
import { RUNTIME_SCRIPT, WASM_LOADER } from "./runtime-excerpts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array): string => new TextDecoder().decode(b);

/** A photo pack, the checker and a detector without a weights file, as the worker opens them, in a set. */
const packs = (o: { runtime?: string; set?: PackSet } = {}): OpenPacks => {
	const set = o.set ?? "f32";
	const id = (pack: string): string => inSet(pack, set);
	return new Map([
		[
			id("photo"),
			new Map([
				["ort.js", enc(o.runtime ?? RUNTIME_SCRIPT)],
				["ort-wasm.mjs", enc(WASM_LOADER)],
				["ort-wasm.wasm", enc("binary")],
				["det.onnx", enc("photo det")],
				["det.data", enc("photo det weights")],
				["rec.onnx", enc("photo rec")],
				["rec.data", enc("photo rec weights")],
				["dict.txt", enc("a\nb")],
			]),
		],
		[
			id("checker"),
			new Map([
				["det.onnx", enc("checker det")],
				["det.data", enc("checker det weights")],
			]),
		],
		[id("photo-det5"), new Map([["det.onnx", enc("det5")]])],
	]);
};

type Created = { model: string; ep: string; weights?: string; binary?: string; adapter?: unknown };

/** A runtime that opens sessions of stand-in models, says what it was asked, and fails where told. */
const fakeRuntime = (o: { gpuOpens?: boolean; gpuRuns?: boolean } = {}) => {
	const created: Created[] = [];
	let open = 0;
	let most = 0;
	const ort: Ort = {
		env: { wasm: { numThreads: 4, proxy: true }, webgpu: {} },
		Tensor: class {
			constructor(
				readonly type: string,
				readonly data: Float32Array | Uint8Array,
				readonly dims: number[],
			) {}
		} as unknown as Ort["Tensor"],
		InferenceSession: {
			create: async (model: Uint8Array, so: OrtSessionOptions) => {
				open++;
				most = Math.max(most, open);
				await new Promise((r) => setTimeout(r, 1));
				open--;
				const ep = so.executionProviders[0]!;
				const bin = ort.env.wasm.wasmBinary;
				created.push({
					model: dec(model),
					ep,
					weights: so.externalData?.map((e) => `${e.path}=${dec(e.data)}`).join(),
					binary: bin ? dec(bin as Uint8Array) : undefined,
					adapter: ort.env.webgpu.adapter,
				});
				if (ep === "webgpu" && o.gpuOpens === false) throw new Error("no adapter");
				const rec = dec(model).includes("rec");
				return {
					inputNames: ["x"],
					outputNames: rec ? ["best", "best_p"] : ["y"],
					inputMetadata: [{ type: rec ? "float32" : "uint8" }],
					run: async (feeds: Record<string, unknown>) => {
						if (ep === "webgpu" && o.gpuRuns === false) throw new Error("device lost");
						const [B, , h, w] = (feeds.x as { dims: number[] }).dims as [number, number, number, number];
						return rec
							? {
									best: { data: new Int32Array(B), dims: [B, 1] },
									best_p: { data: new Float32Array(B), dims: [B, 1] },
								}
							: { y: { data: new Float32Array(w * h), dims: [1, 1, h, w] } };
					},
				};
			},
		},
	};
	return { ort, created, most: () => most };
};

/** The worker's scope, where running the runtime's script puts the fake runtime. */
const fakeScope = (ort: Ort) => {
	const ran: string[] = [];
	const urls = new Map<string, string>();
	const revoked: string[] = [];
	let loaded: Ort | undefined;
	const scope: EngineScope = {
		run: (code) => {
			ran.push(dec(code));
			loaded = ort;
		},
		moduleUrl: (code) => {
			const url = `blob:${urls.size}`;
			urls.set(url, dec(code));
			return url;
		},
		revoke: (url) => void revoked.push(url),
		get ort() {
			return loaded;
		},
	};
	return { scope, ran, urls, revoked };
};

const picture = (): Decoded => ({
	width: 64,
	height: 32,
	rgba: () => ({ data: new Uint8ClampedArray(64 * 32 * 4).fill(255), width: 64, height: 32 }),
	scaled: async (w, h) => new Uint8ClampedArray(w * h * 4).fill(255),
	close: () => undefined,
});

const route = (det: "v6" | "v5" = "v6"): PpRoute => ({ lane: "ppocr", gate: true, det, rec: ["v6"], limit: 1280 });

const lanes = (
	o: {
		webgpu?: boolean;
		f16?: boolean;
		set?: PackSet;
		gpuOpens?: boolean;
		gpuRuns?: boolean;
		runtime?: string;
		adapter?: GpuAdapter;
		/** Rest after GPU sessions open and first run, as the worker does (none otherwise). */
		settle?: boolean;
	} = {},
) => {
	const rests: number[] = [];
	const rt = fakeRuntime(o);
	const sc = fakeScope(rt.ort);
	const reloads: string[] = [];
	const fresh = packs(o);
	const l = new WorkerLanes(
		packs(o),
		{
			webgpu: o.webgpu ?? false,
			f16: o.f16 ?? false,
			set: o.set ?? "f32",
			fixedShapes: false,
			adapter: o.adapter ?? null,
			...(o.settle ? {} : { settleMs: 0 }),
			onRest: (ms) => rests.push(ms),
		},
		async (id, names) => {
			reloads.push(`${id}:${names.join("+")}`);
			return new Map([...fresh.get(id)!].filter(([n]) => names.includes(n)));
		},
		sc.scope,
	);
	return { l, ...rt, ...sc, reloads, rests };
};

describe("the OCR lanes", () => {
	it("rest after a GPU session opens and after its first run, once each, telling of each, and not on the CPU", async () => {
		vi.useFakeTimers();
		try {
			const gpu = lanes({ webgpu: true, settle: true });
			let done = false;
			void gpu.l.gate(picture(), Infinity).then(() => (done = true));
			// the open (1 ms) and its rest: the first run has not ended yet
			await vi.advanceTimersByTimeAsync(GPU_SETTLE_MS);
			expect(done).toBe(false);
			// then the first run and its rest
			await vi.advanceTimersByTimeAsync(GPU_SETTLE_MS + 1);
			expect(done).toBe(true);
			expect(gpu.rests).toEqual([GPU_SETTLE_MS, GPU_SETTLE_MS]);
			expect(gpu.l.rested()).toBe(2 * GPU_SETTLE_MS);
			// a second picture: no rest
			let again = false;
			void gpu.l.gate(picture(), Infinity).then(() => (again = true));
			await vi.advanceTimersByTimeAsync(0);
			expect(again).toBe(true);
			expect(gpu.l.rested()).toBe(2 * GPU_SETTLE_MS);
			const cpu = lanes({ settle: true });
			let onCpu = false;
			void cpu.l.gate(picture(), Infinity).then(() => (onCpu = true));
			await vi.advanceTimersByTimeAsync(2);
			expect(onCpu).toBe(true);
			expect(cpu.rests).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("read a picture whose time limit falls while they rest: the rests do not count against it", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		try {
			const gpu = lanes({ webgpu: true, settle: true });
			// the detector's and the recogniser's opens, then the detector's first run (the fake finds no lines for
			// the recogniser to read): three rests, past a limit 1 s away
			const read = gpu.l.ppocr(picture(), route(), performance.now() + 1000);
			await vi.advanceTimersByTimeAsync(3 * GPU_SETTLE_MS + 10);
			await expect(read).resolves.toMatchObject({ engine: "ppocr:v6:gpu" });
			expect(gpu.rests).toHaveLength(3);
		} finally {
			vi.useRealTimers();
		}
	});

	it("load the runtime once, changed, and open each model once with its weights beside it, one at a time", async () => {
		const t = lanes();
		await Promise.all([t.l.gate(picture(), Infinity), t.l.ppocr(picture(), route(), Infinity)]);
		await t.l.ppocr(picture(), route(), Infinity);
		expect(t.created.map((c) => [c.model, c.ep, c.weights])).toEqual([
			["checker det", "wasm", "det.data=checker det weights"],
			["photo det", "wasm", "det.data=photo det weights"],
			["photo rec", "wasm", "rec.data=photo rec weights"],
		]);
		expect(t.most()).toBe(1);
		expect(t.reloads).toEqual([]);
		// the runtime's script and its loader, with Jet's changes to them
		expect(t.ran).toHaveLength(1);
		expect(t.ran[0]).toContain("rl=b,c=void 0,m()");
		expect([...t.urls.values()][0]).toContain("ta=void 0;delete f.wasmBinary;");
		expect(t.ort.env.wasm.numThreads).toBe(1);
	});

	it("give the runtime its binary for its first session only, and let go of its loader then", async () => {
		const t = lanes();
		await t.l.ppocr(picture(), route(), Infinity);
		expect(t.created.map((c) => c.binary)).toEqual(["binary", undefined]);
		expect(t.ort.env.wasm.wasmBinary).toBeUndefined();
		expect(t.revoked).toEqual([...t.urls.keys()]);
		t.l.close();
		expect(t.revoked).toHaveLength(1);
	});

	it("refuse a runtime whose code is not the expected one for good, without reading it again", async () => {
		const t = lanes({ runtime: "var ort = {};" });
		await expect(t.l.ppocr(picture(), route(), Infinity)).rejects.toThrow(
			"the OCR runtime is not the expected one",
		);
		await expect(t.l.ppocr(picture(), route(), Infinity)).rejects.toThrow(
			"the OCR runtime is not the expected one",
		);
		expect(t.ran).toEqual([]);
		expect(t.reloads).toEqual([]);
		expect(t.created).toEqual([]);
	});

	it("open a model that has no weights file without external data", async () => {
		const t = lanes();
		await t.l.ppocr(picture(), route("v5"), Infinity);
		expect(t.created.find((c) => c.model === "det5")).toEqual({ model: "det5", ep: "wasm", binary: "binary" });
	});

	it("keep a model that opened on the CPU after WebGPU failed as the CPU's, and stop trying WebGPU", async () => {
		const t = lanes({ webgpu: true, gpuOpens: false });
		await t.l.ppocr(picture(), route(), Infinity);
		// the recogniser, after the detector's failed GPU open, opens on the CPU straight away
		expect(t.created.map((c) => `${c.model}@${c.ep}`)).toEqual([
			"photo det@webgpu",
			"photo det@wasm",
			"photo rec@wasm",
		]);
		expect(t.l.webgpu).toBe(false);
		// the next picture, on the CPU, finds them: nothing read again, nothing opened twice
		await t.l.ppocr(picture(), route(), Infinity);
		await t.l.gate(picture(), Infinity);
		expect(t.created.map((c) => `${c.model}@${c.ep}`)).toEqual([
			"photo det@webgpu",
			"photo det@wasm",
			"photo rec@wasm",
			"checker det@wasm",
		]);
		expect(t.reloads).toEqual([]);
	});

	it("say a picture whose models fell back to the CPU was read on the CPU", async () => {
		const t = lanes({ webgpu: true, gpuOpens: false });
		expect((await t.l.ppocr(picture(), route(), Infinity)).engine).toBe("ppocr:v6");
	});

	it("keep the model's CPU session it has when WebGPU fails to open it, not open a second one", async () => {
		const t = lanes({ webgpu: true, gpuOpens: false });
		t.l.webgpu = false;
		await t.l.gate(picture(), Infinity);
		t.l.webgpu = true;
		await t.l.gate(picture(), Infinity);
		expect(t.created.map((c) => `${c.model}@${c.ep}`)).toEqual(["checker det@wasm", "checker det@webgpu"]);
		await t.l.gate(picture(), Infinity);
		expect(t.created).toHaveLength(2);
	});

	it("run the half-precision packs on WebGPU where the GPU has shader-f16", async () => {
		const t = lanes({ webgpu: true, f16: true, set: "f16" });
		await t.l.gate(picture(), Infinity);
		const r = await t.l.ppocr(picture(), route(), Infinity);
		expect(t.created.map((c) => `${c.model}@${c.ep}`)).toEqual([
			"checker det@webgpu",
			"photo det@webgpu",
			"photo rec@webgpu",
		]);
		expect(r.engine).toBe("ppocr:v6:gpu");
		expect(t.l.has("checker")).toBe(true);
		expect(t.l.onWebGpu).toBe(true);
	});

	it("never send the half-precision packs to WebGPU without shader-f16: they read on the CPU", async () => {
		const t = lanes({ webgpu: true, f16: false, set: "f16" });
		expect(t.l.onWebGpu).toBe(false);
		await t.l.gate(picture(), Infinity);
		await t.l.ppocr(picture(), route(), Infinity);
		await t.l.ppocr(picture(), route("v5"), Infinity);
		// not even when WebGPU is turned back on
		t.l.webgpu = true;
		await t.l.ppocr(picture(), route(), Infinity);
		expect(t.created.map((c) => `${c.model}@${c.ep}`)).toEqual([
			"checker det@wasm",
			"photo det@wasm",
			"photo rec@wasm",
			"det5@wasm",
		]);
	});

	it("open their WebGPU sessions on the adapter the worker's check found, given before the first one", async () => {
		const adapter: GpuAdapter = { features: new Set(["shader-f16"]) };
		const t = lanes({ webgpu: true, f16: true, set: "f16", adapter });
		await t.l.ppocr(picture(), route(), Infinity);
		expect(t.created.map((c) => [c.ep, c.adapter])).toEqual([
			["webgpu", adapter],
			["webgpu", adapter],
		]);
		// without one, the runtime asks for its own
		const own = lanes({ webgpu: true });
		await own.l.ppocr(picture(), route(), Infinity);
		expect(own.created.map((c) => c.adapter)).toEqual([undefined, undefined]);
	});

	it("run the full-precision packs on WebGPU with or without shader-f16", async () => {
		const t = lanes({ webgpu: true, f16: false, set: "f32" });
		await t.l.ppocr(picture(), route(), Infinity);
		expect(t.created.map((c) => c.ep)).toEqual(["webgpu", "webgpu"]);
	});

	it("read a picture whose GPU run failed again on the CPU, its models read again once", async () => {
		const t = lanes({ webgpu: true, gpuRuns: false });
		const r = await t.l.ppocr(picture(), route(), Infinity);
		expect(r.engine).toBe("ppocr:v6");
		expect(t.created.map((c) => `${c.model}@${c.ep}`)).toEqual([
			"photo det@webgpu",
			"photo rec@webgpu",
			"photo det@wasm",
			"photo rec@wasm",
		]);
		expect(t.reloads).toEqual(["photo:det.onnx+det.data", "photo:rec.onnx+rec.data"]);
		await t.l.ppocr(picture(), route(), Infinity);
		expect(t.reloads).toHaveLength(2);
	});
});

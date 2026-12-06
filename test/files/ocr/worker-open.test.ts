import { afterEach, describe, expect, it, vi } from "vitest";
import type { GpuProbe } from "../../../src/files/ocr/gpu-probe";
import type { EngineScope } from "../../../src/files/ocr/lanes";
import type { PackSet } from "../../../src/files/ocr/packs";
import type { OcrRequest } from "../../../src/files/ocr/protocol";
import { openLanes, WorkerGpu } from "../../../src/files/ocr/worker-open";

/** No engine runs here: the lanes are only opened. */
const scope: EngineScope = { run: () => undefined, moduleUrl: () => "blob:none", revoke: () => undefined };
const reload = async () => new Map<string, Uint8Array>();

const init = (set: PackSet, gpu: GpuProbe, packs: Extract<OcrRequest, { op: "init" }>["packs"] = {}) =>
	({ op: "init", packs, set, gpu, cacheName: null }) as const;

const withF16: GpuProbe = { webgpu: true, gpu: "acme", f16: true };
const withoutF16: GpuProbe = { webgpu: true, gpu: "acme", f16: false };
const noWebGpu: GpuProbe = { webgpu: false, f16: false };

afterEach(() => {
	delete (navigator as { gpu?: unknown }).gpu;
});

describe("the OCR worker's start", () => {
	it("says PP-OCR does not run on WebGPU with the half-precision packs where the GPU has no shader-f16", async () => {
		const { caps, lanes } = await openLanes(init("f16", withoutF16), reload, scope, null);
		expect(caps).toEqual({ webgpu: false, gpu: "acme", f16: false, packs: [], refused: [] });
		expect(lanes.onWebGpu).toBe(false);
	});

	it("says WebGPU where the lanes run on it: half precision with shader-f16, full precision with or without", async () => {
		const webgpu = async (set: PackSet, gpu: GpuProbe) =>
			(await openLanes(init(set, gpu), reload, scope, null)).caps.webgpu;
		expect(await webgpu("f16", withF16)).toBe(true);
		expect(await webgpu("f32", withoutF16)).toBe(true);
		expect(await webgpu("f32", withF16)).toBe(true);
		expect(await webgpu("f32", noWebGpu)).toBe(false);
		expect(await webgpu("f16", noWebGpu)).toBe(false);
	});

	it("opens the lanes with the WebGPU check the client asked for first, without checking again", async () => {
		const requestAdapter = vi.fn(async () => null);
		Object.defineProperty(navigator, "gpu", { value: { requestAdapter }, configurable: true });
		const { caps } = await openLanes(init("f32", withF16), reload, scope, null);
		expect(caps).toMatchObject({ webgpu: true, gpu: "acme", f16: true });
		expect(requestAdapter).not.toHaveBeenCalled();
	});

	it("hands the adapter its check found to the lanes once, so the runtime runs on the adapter checked", async () => {
		const adapter = { features: new Set(["shader-f16"]) };
		const gpu = new WorkerGpu();
		expect(await gpu.check({ requestAdapter: async () => adapter }, 10_000)).toEqual({ webgpu: true, f16: true });
		expect(gpu.take()).toBe(adapter);
		// an adapter makes one device: lanes opened again ask the runtime for their own
		expect(gpu.take()).toBeNull();
		expect(await gpu.check({ requestAdapter: async () => null }, 10_000)).toEqual(noWebGpu);
		expect(gpu.take()).toBeNull();
	});

	it("answers no WebGPU when the check takes longer than its bound, and keeps no adapter that comes later", async () => {
		vi.useFakeTimers();
		try {
			const adapter = { features: new Set(["shader-f16"]) };
			const late = {
				requestAdapter: () => new Promise<typeof adapter>((r) => setTimeout(() => r(adapter), 20_000)),
			};
			const gpu = new WorkerGpu();
			const answer = gpu.check(late, 10_000);
			await vi.advanceTimersByTimeAsync(10_000);
			expect(await answer).toEqual(noWebGpu);
			await vi.advanceTimersByTimeAsync(10_000);
			expect(gpu.take()).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it("opens only the packs that pass their check, and says why one was refused", async () => {
		const bad = { manifest: new ArrayBuffer(4), files: {} };
		const { caps } = await openLanes(init("f32", withF16, { photo: bad }), reload, scope, null);
		expect(caps.packs).toEqual([]);
		expect(caps.refused.map((r) => r.id)).toEqual(["photo"]);
		expect(caps.refused[0]?.message).toBeTruthy();
	});
});

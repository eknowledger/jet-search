import { describe, expect, it, vi } from "vitest";
import { findGpu, type Gpu, type GpuProbe, keptIfFound, NO_GPU, probeGpu } from "../../../src/files/ocr/gpu-probe";

const adapter = (features: string[], info?: { vendor?: string; architecture?: string; description?: string }) => ({
	info,
	features: new Set(features),
});
const gpuWith = (a: ReturnType<typeof adapter> | null | Error): Gpu => ({
	requestAdapter: async () => {
		if (a instanceof Error) throw a;
		return a;
	},
});

describe("probeGpu", () => {
	it("finds no WebGPU without navigator.gpu, without an adapter, or when asking for one fails", async () => {
		const none = { webgpu: false, f16: false };
		expect(await probeGpu(undefined)).toEqual(none);
		expect(await probeGpu(gpuWith(null))).toEqual(none);
		expect(await probeGpu(gpuWith(new Error("no GPU process")))).toEqual(none);
	});

	it("says whether the adapter has shader-f16", async () => {
		expect((await probeGpu(gpuWith(adapter(["shader-f16", "timestamp-query"])))).f16).toBe(true);
		expect((await probeGpu(gpuWith(adapter(["timestamp-query"])))).f16).toBe(false);
	});

	it("names the GPU from what the adapter says of it", async () => {
		const p = await probeGpu(gpuWith(adapter([], { vendor: "acme", architecture: "gen-2", description: "" })));
		expect(p).toEqual({ webgpu: true, gpu: "acme gen-2", f16: false });
		expect((await probeGpu(gpuWith(adapter([])))).gpu).toBeUndefined();
	});

	it("takes an adapter that lists no features as one without shader-f16", async () => {
		expect(await probeGpu({ requestAdapter: async () => ({}) })).toEqual({ webgpu: true, f16: false });
	});
});

describe("findGpu", () => {
	it("gives the adapter it checked beside its answer, and none where it found none", async () => {
		const a = adapter(["shader-f16"]);
		expect(await findGpu(gpuWith(a))).toEqual({ probe: { webgpu: true, f16: true }, adapter: a });
		expect(await findGpu(gpuWith(null))).toEqual({ probe: NO_GPU, adapter: null });
		expect(await findGpu(gpuWith(new Error("no GPU process")))).toEqual({ probe: NO_GPU, adapter: null });
		expect(await findGpu(undefined)).toEqual({ probe: NO_GPU, adapter: null });
	});
});

describe("keptIfFound", () => {
	const found: GpuProbe = { webgpu: true, f16: true };

	it("keeps an answer that found an adapter, and asks again after one that found none", async () => {
		const answers = [NO_GPU, found, NO_GPU];
		const ask = vi.fn(async () => answers.shift()!);
		const check = keptIfFound(ask);
		expect(await check()).toEqual(NO_GPU);
		expect(await check()).toEqual(found);
		expect(await check()).toEqual(found);
		expect(ask).toHaveBeenCalledTimes(2);
	});

	it("shares a check still under way", async () => {
		let answer = (_p: GpuProbe): void => undefined;
		const ask = vi.fn(() => new Promise<GpuProbe>((r) => (answer = r)));
		const check = keptIfFound(ask);
		const first = check();
		const second = check();
		answer(found);
		expect(await first).toEqual(found);
		expect(await second).toEqual(found);
		expect(ask).toHaveBeenCalledTimes(1);
	});
});

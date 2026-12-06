import { describe, expect, it } from "vitest";
import { type Gpu, probeGpu } from "../../../src/files/ocr/gpu-probe";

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

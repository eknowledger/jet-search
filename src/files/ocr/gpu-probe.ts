/** What the OCR worker finds of WebGPU, before any pack is opened. */
export type GpuProbe = {
	/** A WebGPU adapter opens here. */
	webgpu: boolean;
	/** The GPU, when the browser names it. */
	gpu?: string;
	/** The adapter has `shader-f16`: the half-precision models run on it (without it they read no text). */
	f16: boolean;
};

export const NO_GPU: GpuProbe = { webgpu: false, f16: false };

type Adapter = {
	info?: { vendor?: string; architecture?: string; description?: string };
	features?: { has(feature: string): boolean };
};
/** What the probe uses of `navigator.gpu`. */
export type Gpu = { requestAdapter(): Promise<Adapter | null> };

/** This scope's WebGPU (a worker's or the window's: the same browser's), as the probe finds it. */
export const probeHere = (): Promise<GpuProbe> =>
	probeGpu((globalThis.navigator as (Navigator & { gpu?: Gpu }) | undefined)?.gpu);

/** Whether a WebGPU adapter opens here, its name, and whether it has `shader-f16`. */
export const probeGpu = async (gpu: Gpu | undefined): Promise<GpuProbe> => {
	if (!gpu) return NO_GPU;
	try {
		const a = await gpu.requestAdapter();
		if (!a) return NO_GPU;
		const i = a.info;
		const name = [i?.vendor, i?.architecture, i?.description].filter(Boolean).join(" ");
		return { webgpu: true, ...(name ? { gpu: name } : {}), f16: a.features?.has("shader-f16") ?? false };
	} catch {
		return NO_GPU;
	}
};

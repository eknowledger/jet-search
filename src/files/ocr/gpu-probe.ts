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

/** A WebGPU adapter, as far as the probe reads it (the browser's `GPUAdapter`). */
export type GpuAdapter = {
	info?: { vendor?: string; architecture?: string; description?: string };
	features?: { has(feature: string): boolean };
};
/** What the probe uses of `navigator.gpu`. */
export type Gpu = { requestAdapter(): Promise<GpuAdapter | null> };

/** This scope's WebGPU (a worker's or the window's: the same browser's). `self` is both, where `window` is not. */
export const gpuHere = (): Gpu | undefined =>
	typeof self === "undefined" ? undefined : (self.navigator as Navigator & { gpu?: Gpu }).gpu;

/** This scope's WebGPU, as the probe finds it. */
export const probeHere = (): Promise<GpuProbe> => probeGpu(gpuHere());

/** Whether a WebGPU adapter opens here, its name, and whether it has `shader-f16`. */
export const probeGpu = async (gpu: Gpu | undefined): Promise<GpuProbe> => (await findGpu(gpu)).probe;

/** The probe's answer and the adapter it read it from (none where it found none). */
export const findGpu = async (gpu: Gpu | undefined): Promise<{ probe: GpuProbe; adapter: GpuAdapter | null }> => {
	const none = { probe: NO_GPU, adapter: null };
	if (!gpu) return none;
	try {
		const a = await gpu.requestAdapter();
		if (!a) return none;
		const i = a.info;
		const name = [i?.vendor, i?.architecture, i?.description].filter(Boolean).join(" ");
		const f16 = a.features?.has("shader-f16") ?? false;
		return { probe: { webgpu: true, ...(name ? { gpu: name } : {}), f16 }, adapter: a };
	} catch {
		return none;
	}
};

/**
 * A check asked once and kept while it is under way or once it found an adapter. An answer of none is not kept:
 * the next one asks again (a GPU process that had crashed comes back).
 */
export const keptIfFound = (ask: () => Promise<GpuProbe>): (() => Promise<GpuProbe>) => {
	let kept: Promise<GpuProbe> | null = null;
	return () => {
		if (kept) return kept;
		const asked = ask();
		kept = asked;
		void asked.then((p) => {
			if (!p.webgpu && kept === asked) kept = null;
		});
		return asked;
	};
};

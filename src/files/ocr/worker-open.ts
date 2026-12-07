import { findGpu, type Gpu, type GpuAdapter, type GpuProbe, NO_GPU } from "./gpu-probe";
import { type EngineScope, WorkerLanes } from "./lanes";
import { openPack } from "./packs";
import type { OpenPacks, Reload } from "./pack-files";
import type { OcrCaps, OcrRequest } from "./protocol";

/** The OCR worker's timers. */
const timers = self as unknown as { setTimeout(fn: () => void, ms: number): number; clearTimeout(h: number): void };

/**
 * The OCR worker's WebGPU check, the client's first request, and the adapter it found, kept until the lanes are
 * opened: the runtime is handed that adapter, so the one whose `shader-f16` picked the packs is the one that runs
 * them (asking for an adapter again may give another, after a GPU process restarted). An adapter makes one
 * device, so it is handed over once.
 */
export class WorkerGpu {
	private adapter: GpuAdapter | null = null;

	/**
	 * What WebGPU opens here, the adapter found kept for the lanes; no WebGPU when no answer comes within `ms`.
	 * The check left pending then does no harm: without WebGPU the lanes never open a WebGPU session.
	 */
	async check(gpu: Gpu | undefined, ms: number): Promise<GpuProbe> {
		let timer = 0;
		const late = new Promise<null>((resolve) => (timer = timers.setTimeout(() => resolve(null), ms)));
		const found = await Promise.race([findGpu(gpu), late]);
		timers.clearTimeout(timer);
		this.adapter = found?.adapter ?? null;
		return found?.probe ?? NO_GPU;
	}

	/** The adapter the last check found, once. */
	take(): GpuAdapter | null {
		const a = this.adapter;
		this.adapter = null;
		return a;
	}
}

/**
 * The OCR worker's start, apart from its messages: the packs it is given opened (each checked against its pin,
 * a refused one said why), and the lanes over them, run with the WebGPU check the client asked for first and
 * the adapter that check found. What it can do comes from the lanes: not WebGPU for the half-precision packs
 * where the GPU has no `shader-f16`. `onRest` is told of each rest the lanes take (see GPU_SETTLE_MS).
 */
export const openLanes = async (
	req: Extract<OcrRequest, { op: "init" }>,
	reload: Reload,
	scope: EngineScope,
	adapter: GpuAdapter | null,
	onRest?: (ms: number) => void,
): Promise<{ lanes: WorkerLanes; caps: Omit<OcrCaps, "hiddenNode"> }> => {
	const open: OpenPacks = new Map();
	const refused: OcrCaps["refused"] = [];
	for (const [id, pack] of Object.entries(req.packs)) {
		try {
			open.set(id, await openPack(id, pack));
		} catch (e) {
			refused.push({ id, message: e instanceof Error ? e.message : String(e) });
		}
	}
	const { gpu } = req;
	const lanes = new WorkerLanes(
		open,
		{
			webgpu: gpu.webgpu,
			f16: gpu.f16,
			set: req.set,
			fixedShapes: req.fixedShapes ?? false,
			adapter,
			...(onRest ? { onRest } : {}),
		},
		reload,
		scope,
	);
	return { lanes, caps: { webgpu: lanes.onWebGpu, gpu: gpu.gpu, f16: gpu.f16, packs: [...open.keys()], refused } };
};

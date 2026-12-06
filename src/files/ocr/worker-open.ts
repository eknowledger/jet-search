import { type EngineScope, WorkerLanes } from "./lanes";
import { openPack } from "./packs";
import type { OpenPacks, Reload } from "./pack-files";
import type { OcrCaps, OcrRequest } from "./protocol";

/**
 * The OCR worker's start, apart from its messages: the packs it is given opened (each checked against its pin,
 * a refused one said why), and the lanes over them, run with the WebGPU check the client asked for first.
 * What it can do comes from the lanes: not WebGPU for the half-precision packs where the GPU has no `shader-f16`.
 */
export const openLanes = async (
	req: Extract<OcrRequest, { op: "init" }>,
	reload: Reload,
	scope: EngineScope,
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
		{ webgpu: gpu.webgpu, f16: gpu.f16, set: req.set, fixedShapes: req.fixedShapes ?? false },
		reload,
		scope,
	);
	return { lanes, caps: { webgpu: lanes.onWebGpu, gpu: gpu.gpu, f16: gpu.f16, packs: [...open.keys()], refused } };
};

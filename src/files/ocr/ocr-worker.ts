/**
 * The OCR worker: a worker of its own (apart from the notes and doc workers), started only when OCR has
 * work. It opens the packs it is given (each manifest against the pin compiled into this worker, each file
 * against its manifest) and runs nothing else. One picture at a time. The runtime and the models let go
 * of their bytes once loaded; a model opened again is read again through the client (`need`).
 */
import { IdbOcrCache } from "./cache";
import { OcrCore } from "./core";
import { makeDecoder } from "./image";
import { WorkerLanes, workerScope } from "./lanes";
import { openPack, type PackBytes } from "./packs";
import type { OpenPacks } from "./pack-files";
import { PACK_PINS } from "./pins";
import { pdfPages } from "./pdfpage";
import { rangeSource, xhrRange } from "../pool/source";
import type { OcrCaps, OcrMessage, OcrRequest } from "./protocol";

type Scope = {
	onmessage: ((e: MessageEvent<OcrRequest>) => void) | null;
	postMessage(msg: OcrMessage): void;
};
const scope = self as unknown as Scope;

/**
 * Obsidian's workers may carry Node's globals. The engines would then take their Node code paths (and try to
 * load Node modules); nothing in this worker needs Node, so they are hidden before any engine loads.
 */
const NODE_GLOBALS = ["process", "global", "require", "module", "Buffer"];
export const hideNode = (): string[] => {
	const hidden: string[] = [];
	for (const k of NODE_GLOBALS)
		if (k in self)
			try {
				Object.defineProperty(self, k, { value: undefined, configurable: true, writable: true });
				hidden.push(k);
			} catch {
				// not configurable: left as it is
			}
	return hidden;
};
const hiddenNode = hideNode();

type Gpu = {
	requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string; description?: string } } | null>;
};

/** Whether a WebGPU adapter opens here, and its name. */
const probeGpu = async (): Promise<{ webgpu: boolean; gpu?: string }> => {
	const gpu = (navigator as Navigator & { gpu?: Gpu }).gpu;
	if (!gpu) return { webgpu: false };
	try {
		const a = await gpu.requestAdapter();
		if (!a) return { webgpu: false };
		const i = a.info;
		const name = [i?.vendor, i?.architecture, i?.description].filter(Boolean).join(" ");
		return { webgpu: true, gpu: name || undefined };
	} catch {
		return { webgpu: false };
	}
};

let core: OcrCore | null = null;
let lanes: WorkerLanes | null = null;
let queue: Promise<void> = Promise.resolve();

/** Packs asked for again, by request, until the client answers. */
const asked = new Map<number, { resolve(p: Record<string, PackBytes>): void; reject(e: Error): void }>();
let lastAsk = 0;

/** Some of a pack's files, read again by the client and checked as at the start. */
const reload = async (id: string, names: readonly string[]): Promise<Map<string, Uint8Array>> => {
	const n = ++lastAsk;
	const packs = await new Promise<Record<string, PackBytes>>((resolve, reject) => {
		asked.set(n, { resolve, reject });
		scope.postMessage({ op: "need", id: n, packs: [id] });
	});
	const pack = packs[id];
	if (!pack) throw new Error(`the ${id} pack could not be read again`);
	return openPack(id, pack, PACK_PINS, names);
};

const answered = (m: Extract<OcrRequest, { op: "packs" }>): void => {
	const w = asked.get(m.id);
	asked.delete(m.id);
	if (m.message) w?.reject(new Error(m.message));
	else w?.resolve(m.packs);
};

const init = async (req: Extract<OcrRequest, { op: "init" }>): Promise<OcrCaps> => {
	const open: OpenPacks = new Map();
	const refused: OcrCaps["refused"] = [];
	for (const [id, pack] of Object.entries(req.packs)) {
		try {
			open.set(id, await openPack(id, pack));
		} catch (e) {
			refused.push({ id, message: e instanceof Error ? e.message : String(e) });
		}
	}
	const gpu = req.webgpu === false ? { webgpu: false } : await probeGpu();
	lanes?.close();
	lanes = new WorkerLanes(open, { webgpu: gpu.webgpu, fixedShapes: req.fixedShapes ?? false }, reload, workerScope());
	const l = lanes;
	core = new OcrCore(
		l,
		makeDecoder(() => l.jpx()),
		req.cacheName ? new IdbOcrCache(req.cacheName) : null,
		() => performance.now(),
		// Scanned PDF pages: read here by ranges, never on the main thread.
		pdfPages((url, size) => rangeSource(xhrRange, url, size)),
	);
	return { webgpu: gpu.webgpu, gpu: gpu.gpu, packs: [...open.keys()], refused, hiddenNode };
};

scope.onmessage = (e) => {
	const req = e.data;
	// packs read again: the picture being read waits for them, so they do not wait their turn
	if (req.op === "packs") return answered(req);
	// one request at a time, in order
	queue = queue.then(async () => {
		try {
			if (req.op === "probe") {
				scope.postMessage({ op: "probe", ...(await probeGpu()) });
			} else if (req.op === "init") {
				const t = performance.now();
				const caps = await init(req);
				scope.postMessage({ op: "ready", caps, ms: performance.now() - t });
			} else {
				const t = performance.now();
				const outcome = core
					? await core.run(req.job).catch((err: unknown) => ({
							ok: false as const,
							reason: "engine" as const,
							message: err instanceof Error ? err.message : String(err),
							ms: performance.now() - t,
						}))
					: {
							ok: false as const,
							reason: "engine" as const,
							message: "the OCR worker has no packs yet",
							ms: 0,
						};
				scope.postMessage({ op: "done", id: req.job.id, outcome });
			}
		} catch (err) {
			scope.postMessage({
				op: "error",
				message: err instanceof Error ? (err.stack ?? err.message) : String(err),
			});
		}
	});
};

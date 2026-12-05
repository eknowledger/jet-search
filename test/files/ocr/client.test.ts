import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OcrClient } from "../../../src/files/ocr/client";
import { Ocr } from "../../../src/files/ocr";
import type { PackHost } from "../../../src/files/ocr/install";
import type { OcrRequest } from "../../../src/files/ocr/protocol";

/** A stand-in for the OCR worker: it opens at once and reads every picture as "text". */
class FakeWorker {
	static made: FakeWorker[] = [];
	onmessage: ((e: { data: unknown }) => void) | null = null;
	onerror: ((e: unknown) => void) | null = null;
	stopped = false;
	constructor() {
		FakeWorker.made.push(this);
	}
	postMessage(req: OcrRequest): void {
		const reply =
			req.op === "init"
				? { op: "ready", caps: { webgpu: true, packs: [], refused: [], hiddenNode: [] }, ms: 1 }
				: req.op === "probe"
					? { op: "probe", webgpu: true }
					: {
							op: "done",
							id: req.job.id,
							outcome: { ok: true, text: "text", conf: 0.9, engine: "fake", ms: 1 },
						};
		queueMicrotask(() => this.onmessage?.({ data: reply }));
	}
	terminate(): void {
		this.stopped = true;
	}
}

const job = {
	source: "image" as const,
	image: { type: "encoded" as const, bytes: new ArrayBuffer(4) },
	route: { kind: "tesseract" as const, langs: ["eng"] },
	timeMs: 60_000,
} as unknown as Parameters<OcrClient["run"]>[0];

const client = (): OcrClient => new OcrClient({ load: async () => ({}), cacheName: null, source: "" });

beforeEach(() => {
	FakeWorker.made = [];
	vi.useFakeTimers();
	vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("OcrClient", () => {
	it("stops its worker, and the models it holds, after 30 s with nothing to read", async () => {
		const c = client();
		expect((await c.run(job)).ok).toBe(true);
		expect(c.running).toBe(true);
		await vi.advanceTimersByTimeAsync(29_000);
		expect(c.running).toBe(true);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(c.running).toBe(false);
		expect(FakeWorker.made[0]?.stopped).toBe(true);
	});

	it("starts a fresh worker for the next picture after it stopped", async () => {
		const c = client();
		await c.run(job);
		await vi.advanceTimersByTimeAsync(31_000);
		expect(c.running).toBe(false);
		expect((await c.run(job)).ok).toBe(true);
		expect(FakeWorker.made).toHaveLength(2);
		expect(c.running).toBe(true);
	});

	it("keeps the worker while pictures keep coming", async () => {
		const c = client();
		for (let i = 0; i < 4; i++) {
			await c.run(job);
			await vi.advanceTimersByTimeAsync(20_000);
		}
		expect(c.running).toBe(true);
		expect(FakeWorker.made).toHaveLength(1);
	});

	it("reads packs again for a worker that asks for them while it reads a picture", async () => {
		/** A worker that let go of a model and needs it again (to open it on the CPU) before it answers. */
		const given: Array<Record<string, unknown>> = [];
		class AskingWorker extends FakeWorker {
			private job = 0;
			override postMessage(req: OcrRequest): void {
				if (req.op === "job") {
					this.job = req.job.id;
					queueMicrotask(() => this.onmessage?.({ data: { op: "need", id: 7, packs: ["photo"] } }));
				} else if (req.op === "packs") {
					given.push(req.packs);
					const outcome = { ok: true, text: `photo ${req.id}`, conf: 0.9, engine: "fake", ms: 1 };
					queueMicrotask(() => this.onmessage?.({ data: { op: "done", id: this.job, outcome } }));
				} else super.postMessage(req);
			}
		}
		vi.stubGlobal("Worker", AskingWorker);
		const asked: Array<readonly string[] | undefined> = [];
		const c = new OcrClient({
			load: async (ids) => {
				asked.push(ids);
				return ids
					? { photo: { manifest: new ArrayBuffer(2), files: { "rec.onnx": new ArrayBuffer(4) } } }
					: {};
			},
			cacheName: null,
			source: "",
		});
		const out = await c.run(job);
		expect(out.ok && out.text).toBe("photo 7");
		// every pack when the worker starts, then the one it asked for
		expect(asked).toEqual([undefined, ["photo"]]);
		expect(Object.keys(given[0] ?? {})).toEqual(["photo"]);
	});

	it("stops the worker a WebGPU check started, once nothing else asks", async () => {
		const c = client();
		expect((await c.probe()).webgpu).toBe(true);
		await vi.advanceTimersByTimeAsync(31_000);
		expect(c.running).toBe(false);
	});
});

describe("Ocr", () => {
	// No packs on disk: the worker would still start, to open none.
	const host = { read: async () => null } as unknown as PackHost;

	it("starts no worker for a queue until it has a picture to read", async () => {
		const ocr = new Ocr({} as never, "plugin", "vault", { host });
		ocr.queue({ idle: { isIdle: () => true, whenIdle: async () => undefined }, onResult: () => undefined });
		await vi.advanceTimersByTimeAsync(100);
		expect(FakeWorker.made).toHaveLength(0);
	});
});

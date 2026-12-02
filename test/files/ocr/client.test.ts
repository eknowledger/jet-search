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

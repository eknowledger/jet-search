import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OcrClient } from "../../../src/files/ocr/client";
import { Ocr } from "../../../src/files/ocr";
import type { PackHost } from "../../../src/files/ocr/install";
import type { GpuProbe } from "../../../src/files/ocr/gpu-probe";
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
				? { op: "ready", caps: { webgpu: true, f16: false, packs: [], refused: [], hiddenNode: [] }, ms: 1 }
				: req.op === "probe"
					? { op: "probe", webgpu: true, gpu: "acme", f16: true }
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

const client = (): OcrClient =>
	new OcrClient({
		load: async () => ({ packs: {}, set: "f32" as const }),
		loadFiles: async () => ({ manifest: new ArrayBuffer(0), files: {} }),
		cacheName: null,
		source: "",
	});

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

	it("waits for a picture as much longer as the worker says it rested, and stops a worker later than that", async () => {
		/** A worker that rests 3 s twice while it reads, then answers after `ms` in all. */
		const resting = (ms: number) =>
			class RestingWorker extends FakeWorker {
				override postMessage(req: OcrRequest): void {
					if (req.op !== "job") return super.postMessage(req);
					const rest = { op: "rest", ms: 3000 };
					queueMicrotask(() => this.onmessage?.({ data: rest }));
					setTimeout(() => this.onmessage?.({ data: rest }), 2000);
					const outcome = { ok: true, text: "text", conf: 0.9, engine: "fake", ms };
					setTimeout(() => this.onmessage?.({ data: { op: "done", id: req.job.id, outcome } }), ms);
				}
			};
		const c = (Worker: unknown) => {
			vi.stubGlobal("Worker", Worker);
			return new OcrClient({
				load: async () => ({ packs: {}, set: "f32" as const }),
				loadFiles: async () => ({ manifest: new ArrayBuffer(0), files: {} }),
				cacheName: null,
				source: "",
				graceMs: 0,
			});
		};
		// a 10 s limit, 6 s of rests: an answer after 15 s is waited for
		const late = c(resting(15_000)).run({ ...job, timeMs: 10_000 });
		await vi.advanceTimersByTimeAsync(15_000);
		expect(await late).toMatchObject({ ok: true, text: "text" });
		// one after 17 s is not
		const later = c(resting(17_000));
		const out = later.run({ ...job, timeMs: 10_000 });
		await vi.advanceTimersByTimeAsync(17_000);
		expect(await out).toMatchObject({ ok: false, reason: "killed" });
		expect(later.running).toBe(false);
	});

	describe("a worker that asks for a model's files again while it reads a picture", () => {
		type Answer = Extract<OcrRequest, { op: "files" }>;
		/** A worker that needs a model again (to open it on the CPU) and answers the picture with what it got. */
		const asking = (o: { throwsOnce?: boolean } = {}) => {
			const answers: Answer[] = [];
			let throws = o.throwsOnce ?? false;
			class AskingWorker extends FakeWorker {
				private job = 0;
				override postMessage(req: OcrRequest, transfer?: unknown[]): void {
					if (req.op === "job") {
						this.job = req.job.id;
						const need = { op: "need", id: 7, pack: "photo", names: ["rec.onnx", "rec.data"] };
						queueMicrotask(() => this.onmessage?.({ data: need }));
					} else if (req.op === "files") {
						if (throws && transfer?.length) {
							throws = false;
							throw new Error("could not be cloned");
						}
						answers.push(req);
						const text = req.pack ? Object.keys(req.pack.files).join("+") : `failed: ${req.message}`;
						const outcome = { ok: true, text, conf: 0.9, engine: "fake", ms: 1 };
						queueMicrotask(() => this.onmessage?.({ data: { op: "done", id: this.job, outcome } }));
					} else super.postMessage(req);
				}
			}
			vi.stubGlobal("Worker", AskingWorker);
			return answers;
		};
		const files = (names: readonly string[]) => ({
			manifest: new ArrayBuffer(2),
			files: Object.fromEntries(names.map((n) => [n, new ArrayBuffer(4)])),
		});

		it("reads only those files of the pack, and hands them over", async () => {
			const answers = asking();
			const asked: string[] = [];
			const c = new OcrClient({
				load: async () => ({ packs: {}, set: "f32" as const }),
				loadFiles: async (pack, names) => {
					asked.push(`${pack}:${names.join("+")}`);
					return files(names);
				},
				cacheName: null,
				source: "",
			});
			const out = await c.run(job);
			expect(out.ok && out.text).toBe("rec.onnx+rec.data");
			expect(asked).toEqual(["photo:rec.onnx+rec.data"]);
			expect(answers.map((a) => a.id)).toEqual([7]);
		});

		it("tells the worker why, when the files cannot be read", async () => {
			asking();
			const c = new OcrClient({
				load: async () => ({ packs: {}, set: "f32" as const }),
				loadFiles: async () => {
					throw new Error("the photo pack is not installed");
				},
				cacheName: null,
				source: "",
			});
			const out = await c.run(job);
			expect(out.ok && out.text).toBe("failed: the photo pack is not installed");
		});

		it("tells the worker why, when the files cannot be handed over", async () => {
			asking({ throwsOnce: true });
			const c = new OcrClient({
				load: async () => ({ packs: {}, set: "f32" as const }),
				loadFiles: async (_pack, names) => files(names),
				cacheName: null,
				source: "",
			});
			const out = await c.run(job);
			expect(out.ok && out.text).toBe("failed: could not be cloned");
		});

		it("hands nothing to a worker that stopped meanwhile", async () => {
			const answers = asking();
			let release = (): void => undefined;
			const c = new OcrClient({
				load: async () => ({ packs: {}, set: "f32" as const }),
				loadFiles: (_pack, names) => new Promise((resolve) => (release = () => resolve(files(names)))),
				cacheName: null,
				source: "",
				graceMs: 0,
			});
			const out = c.run({ ...job, timeMs: 10 });
			await vi.advanceTimersByTimeAsync(20);
			expect((await out).ok).toBe(false);
			expect(c.running).toBe(false);
			release();
			await vi.advanceTimersByTimeAsync(1);
			expect(answers).toEqual([]);
		});
	});

	describe("the WebGPU check of a worker", () => {
		/** The requests a worker got, its check answered after `checkMs`. */
		const checking = (checkMs = 0) => {
			const got: OcrRequest[] = [];
			class CheckingWorker extends FakeWorker {
				override postMessage(req: OcrRequest): void {
					got.push(req);
					if (req.op !== "probe") return super.postMessage(req);
					const reply = { op: "probe", webgpu: true, gpu: "acme", f16: true };
					const answer = () => this.onmessage?.({ data: reply });
					if (checkMs) setTimeout(answer, checkMs);
					else queueMicrotask(answer);
				}
			}
			vi.stubGlobal("Worker", CheckingWorker);
			return got;
		};
		const loading = (o: { webgpu?: boolean } = {}) => {
			const loads: GpuProbe[] = [];
			const c = new OcrClient({
				load: async (gpu) => {
					loads.push(gpu);
					return { packs: {}, set: "f16" as const };
				},
				loadFiles: async () => ({ manifest: new ArrayBuffer(0), files: {} }),
				cacheName: null,
				source: "",
				...o,
			});
			return { c, loads };
		};

		it("is asked once, first: its answer picks the packs read and goes to the worker with them", async () => {
			const got = checking();
			const { c, loads } = loading();
			await c.run(job);
			await c.run(job);
			const gpu = { webgpu: true, gpu: "acme", f16: true };
			expect(got.map((r) => r.op)).toEqual(["probe", "init", "job", "job"]);
			expect(loads).toEqual([gpu]);
			expect(got[1]).toMatchObject({ op: "init", set: "f16", gpu });
		});

		it("takes as long as it takes within the open's time: a slow one neither stops the worker nor opens it twice", async () => {
			const got = checking(15_000);
			const { c, loads } = loading();
			const out = c.run(job);
			// a second picture while the first one's worker opens
			const next = c.run(job);
			await vi.advanceTimersByTimeAsync(16_000);
			expect((await out).ok).toBe(true);
			expect((await next).ok).toBe(true);
			expect(FakeWorker.made).toHaveLength(1);
			expect(loads).toHaveLength(1);
			expect(got.map((r) => r.op)).toEqual(["probe", "init", "job", "job"]);
		});

		it("is not asked with WebGPU off: the packs and the worker run without a GPU", async () => {
			const got = checking();
			const { c, loads } = loading({ webgpu: false });
			await c.run(job);
			expect(got.map((r) => r.op)).toEqual(["init", "job"]);
			expect(loads).toEqual([{ webgpu: false, f16: false }]);
			expect(got[0]).toMatchObject({ gpu: { webgpu: false, f16: false } });
		});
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

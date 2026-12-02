import { describe, expect, it } from "vitest";
import { langPlan } from "../../../src/files/ocr/langs";
import type { OcrJob, OcrOutcome } from "../../../src/files/ocr/protocol";
import { ActivityIdle, type Idle, type OcrItem, type OcrProgress, OcrQueue } from "../../../src/files/ocr/queue";

const item = (path: string, unit = 1, source: OcrItem["source"] = "pdf-page"): OcrItem => ({
	path,
	unit,
	label: `page ${unit}`,
	source,
	image: async () => ({ type: "encoded", bytes: new TextEncoder().encode(`${path}#${unit}`).buffer as ArrayBuffer }),
});

/** A runner that answers at once, or holds each job until released. */
const runner = (hold = false) => {
	const jobs: Array<Omit<OcrJob, "id">> = [];
	const waiting: Array<() => void> = [];
	return {
		jobs,
		release: () => waiting.shift()?.(),
		run: async (job: Omit<OcrJob, "id">): Promise<OcrOutcome> => {
			jobs.push(job);
			if (hold) await new Promise<void>((r) => waiting.push(r));
			return {
				ok: true,
				text: "words",
				conf: 0.9,
				engine: "tesseract:eng",
				noText: false,
				cached: false,
				ms: 300,
			};
		},
	};
};

const always: Idle = { isIdle: () => true, whenIdle: async () => undefined };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the OCR queue", () => {
	it("reads every picture once, in order, and counts", async () => {
		const r = runner();
		const results: string[] = [];
		const q = new OcrQueue({
			runner: r,
			plan: langPlan(),
			idle: always,
			onResult: (it) => results.push(`${it.path}#${it.unit}`),
		});
		q.add([item("a.pdf", 1), item("a.pdf", 2), item("a.pdf", 1), item("b.png", 1, "image")]);
		q.start();
		await q.idle();
		expect(results).toEqual(["a.pdf#1", "a.pdf#2", "b.png#1"]);
		expect(r.jobs.map((j) => j.route.lane)).toEqual(["tesseract", "tesseract", "ppocr"]);
		expect(q.progress()).toMatchObject({ state: "done", done: 3, total: 3, failed: 0, secondsLeft: null });
	});

	it("waits while the user is busy and runs when idle", async () => {
		let idle = false;
		let wake: () => void = () => undefined;
		const busy: Idle = { isIdle: () => idle, whenIdle: () => new Promise<void>((res) => (wake = res)) };
		const r = runner();
		const states: OcrProgress["state"][] = [];
		const q = new OcrQueue({
			runner: r,
			plan: langPlan(),
			idle: busy,
			onResult: () => undefined,
			onProgress: (p) => states.push(p.state),
		});
		q.add([item("a.pdf")]);
		q.start();
		await tick();
		expect(r.jobs.length).toBe(0);
		expect(q.progress().state).toBe("waiting");
		idle = true;
		wake();
		await q.idle();
		expect(r.jobs.length).toBe(1);
		expect(states).toContain("running");
	});

	it("pauses after the picture in hand and resumes", async () => {
		const r = runner(true);
		const q = new OcrQueue({ runner: r, plan: langPlan(), idle: always, onResult: () => undefined });
		q.add([item("a.pdf", 1), item("a.pdf", 2), item("a.pdf", 3)]);
		q.start();
		await tick();
		q.pause();
		r.release();
		await tick();
		await tick();
		expect(r.jobs.length).toBe(1);
		expect(q.progress()).toMatchObject({ state: "paused", done: 1, total: 3 });
		q.resume();
		await tick();
		r.release();
		await tick();
		r.release();
		await q.idle();
		expect(q.progress()).toMatchObject({ state: "done", done: 3 });
	});

	it("drops a file's waiting pictures and gives a time left while work waits", async () => {
		const r = runner(true);
		const q = new OcrQueue({ runner: r, plan: langPlan(), idle: always, onResult: () => undefined, webgpu: true });
		q.add([item("a.pdf", 1), item("b.pdf", 1), item("b.pdf", 2), item("c.png", 1, "image")]);
		const p = q.progress();
		expect(p.total).toBe(4);
		expect(p.secondsLeft![0]).toBeGreaterThan(0);
		expect(p.secondsLeft![1]).toBeGreaterThan(p.secondsLeft![0]);
		q.drop("b.pdf");
		expect(q.progress().total).toBe(2);
		q.start();
		for (let i = 0; i < 2; i++) {
			await tick();
			r.release();
		}
		await q.idle();
		expect(r.jobs.length).toBe(2);
	});

	it("learns from the runner whether the GPU reads, once it has read a picture", async () => {
		const r = { ...runner(), caps: null as { webgpu: boolean } | null };
		const run = r.run;
		r.run = async (job) => {
			r.caps = { webgpu: true };
			return run(job);
		};
		const q = new OcrQueue({ runner: r, plan: langPlan(), idle: always, onResult: () => undefined });
		expect(q.webgpu).toBe(null);
		q.add([item("a.pdf", 1)]);
		q.start();
		await q.idle();
		expect(q.webgpu).toBe(true);
	});

	it("counts a picture that cannot be read as failed and goes on", async () => {
		const r = runner();
		const outcomes: OcrOutcome[] = [];
		const q = new OcrQueue({ runner: r, plan: langPlan(), idle: always, onResult: (_i, o) => outcomes.push(o) });
		const bad: OcrItem = {
			...item("x.png", 1, "image"),
			image: async () => {
				throw new Error("gone");
			},
		};
		q.add([bad, item("y.png", 1, "image")]);
		q.start();
		await q.idle();
		expect(outcomes.map((o) => o.ok)).toEqual([false, true]);
		expect(q.progress()).toMatchObject({ failed: 1, done: 2 });
	});
});

describe("idle by activity", () => {
	it("is idle only after a quiet time", async () => {
		let t = 1000;
		const idle = new ActivityIdle(500, () => t);
		expect(idle.isIdle()).toBe(true);
		idle.poke();
		expect(idle.isIdle()).toBe(false);
		t += 499;
		expect(idle.isIdle()).toBe(false);
		t += 1;
		expect(idle.isIdle()).toBe(true);
		await idle.whenIdle();
	});
});

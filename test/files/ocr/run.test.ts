import { describe, expect, it } from "vitest";
import { langPlan } from "../../../src/files/ocr/langs";
import type { OcrJob, OcrOutcome } from "../../../src/files/ocr/protocol";
import { OcrQueue } from "../../../src/files/ocr/queue";
import { OcrRun, type OcrRunDeps } from "../../../src/files/ocr/run";
import type { OcrCommit, OcrTodo } from "../../../src/files/worker/protocol";

const ALL = new Set(["scan", "photo", "checker"]);

const setup = (o: { todo: OcrTodo[][]; installed?: Set<string>; answer?: (j: Omit<OcrJob, "id">) => OcrOutcome }) => {
	const jobs: Array<Omit<OcrJob, "id">> = [];
	const commits: OcrCommit[] = [];
	const changes: Array<{ indexed: boolean; state: string }> = [];
	let call = 0;
	const timers: Array<() => void> = [];
	const deps: OcrRunDeps = {
		plan: langPlan(["en"]),
		installed: async () => o.installed ?? ALL,
		queue: (q) =>
			new OcrQueue({
				runner: {
					run: async (j) => {
						jobs.push(j);
						return (
							o.answer?.(j) ?? {
								ok: true,
								text: j.image.type === "pdf" ? `page text ${j.image.page}` : "picture text",
								conf: 0.9,
								engine: "t",
								noText: false,
								cached: false,
								ms: 1,
							}
						);
					},
				},
				plan: langPlan(["en"]),
				idle: q.idle,
				onResult: q.onResult,
				onProgress: q.onProgress,
			}),
		todo: async () => o.todo[Math.min(call++, o.todo.length - 1)]!,
		commit: async (c) => {
			commits.push(c);
		},
		url: (p) => `app://vault/${p}`,
		read: async () => new Uint8Array([1, 2, 3]).buffer,
		onChange: (s, indexed) => changes.push({ indexed, state: s.state }),
		timers: { set: (fn) => timers.push(fn), clear: () => undefined },
		idleMs: 0,
	};
	return { run: new OcrRun(deps), jobs, commits, changes, timers };
};

const scan: OcrTodo = { path: "Scans/lease.pdf", size: 10, mtime: 5, pages: [2, 3], image: false };
const photo: OcrTodo = { path: "Inbox/IMG_1.png", size: 3, mtime: 6, pages: [1], image: true };

const settle = () => new Promise((r) => setTimeout(r, 0));
const until = async (f: () => boolean) => {
	for (let i = 0; i < 100 && !f(); i++) await settle();
};

describe("OCR at work over the files index", () => {
	it("waits for its packs: nothing runs while one is missing", async () => {
		const t = setup({ todo: [[scan]], installed: new Set(["scan"]) });
		expect(await t.run.start()).toBe(false);
		expect(t.run.state().missing).toBe(true);
		expect(t.jobs).toEqual([]);
	});

	it("starts with either set of PP-OCR packs installed whole, never with the two sets' packs mixed", async () => {
		expect(await setup({ todo: [[]], installed: new Set(["scan", "photo-f16", "checker-f16"]) }).run.start()).toBe(
			true,
		);
		const mixed = setup({ todo: [[]], installed: new Set(["scan", "photo-f16", "checker"]) });
		expect(await mixed.run.start()).toBe(false);
		expect(mixed.run.state().missing).toBe(true);
	});

	it("reads scanned pages in the OCR worker by URL and page, pictures from their bytes, and sends the text back per file", async () => {
		const t = setup({ todo: [[photo, scan], []] });
		expect(await t.run.start()).toBe(true);
		await until(() => t.commits.length === 2);
		expect(t.jobs.map((j) => [j.source, j.image.type])).toEqual([
			["image", "encoded"],
			["pdf-page", "pdf"],
			["pdf-page", "pdf"],
		]);
		expect(t.jobs[1]!.image).toEqual({ type: "pdf", url: "app://vault/Scans/lease.pdf", size: 10, page: 2 });
		expect(t.commits).toEqual([
			{
				path: "Inbox/IMG_1.png",
				size: 3,
				mtime: 6,
				units: [{ n: 1, label: "image", text: "picture text" }],
				done: [1],
			},
			{
				path: "Scans/lease.pdf",
				size: 10,
				mtime: 5,
				units: [
					{ n: 2, label: "page 2", text: "page text 2" },
					{ n: 3, label: "page 3", text: "page text 3" },
				],
				done: [2, 3],
			},
		]);
		expect(t.changes.some((c) => c.indexed)).toBe(true);
		// Nothing left: the index is asked again later.
		await until(() => t.timers.length > 0);
		expect(t.run.state().state).toBe("done");
	});

	it("reads a TIFF's pages as scanned pages, each from the file's bytes and its page number", async () => {
		const fax: OcrTodo = { path: "Inbox/Fax 12.tif", size: 3, mtime: 7, pages: [1, 2], image: true };
		const t = setup({ todo: [[fax], []] });
		expect(await t.run.start()).toBe(true);
		await until(() => t.commits.length === 1);
		expect(t.jobs.map((j) => [j.source, j.image.type, "page" in j.image ? j.image.page : null])).toEqual([
			["pdf-page", "tiff", 0],
			["pdf-page", "tiff", 1],
		]);
		expect(t.commits[0]!.units.map((u) => u.label)).toEqual(["page 1", "page 2"]);
	});

	it("a page whose engine failed is not tried again this session; one without text is done with no text", async () => {
		const t = setup({
			todo: [[scan], [{ ...scan, pages: [2] }]],
			answer: (j) =>
				j.image.type === "pdf" && j.image.page === 2
					? { ok: false, reason: "engine", message: "x", ms: 0 }
					: { ok: true, text: "", conf: 0, engine: "checker", noText: true, cached: false, ms: 0 },
		});
		await t.run.start();
		await until(() => t.commits.length === 1);
		expect(t.commits[0]).toMatchObject({ units: [], done: [3] });
		await t.run.refresh();
		await settle();
		expect(t.jobs.length).toBe(2);
	});

	it("keeps a page read with too little confidence out: it is done, with no text", async () => {
		const t = setup({
			todo: [[scan]],
			answer: (j) => ({
				ok: true,
				text: j.image.type === "pdf" && j.image.page === 2 ? "S BO3BDAIICA IOMO" : "clean words here",
				conf: j.image.type === "pdf" && j.image.page === 2 ? 0.52 : 0.81,
				engine: "t",
				noText: false,
				cached: false,
				ms: 1,
			}),
		});
		await t.run.start();
		await until(() => t.commits.length === 1);
		expect(t.commits[0]).toMatchObject({ units: [{ n: 3, text: "clean words here" }], done: [2, 3] });
	});

	it("pause holds the queue after the picture in hand; resume goes on", async () => {
		const t = setup({ todo: [[scan]] });
		await t.run.start();
		t.run.pause();
		expect(t.run.paused).toBe(true);
		t.run.resume();
		await until(() => t.commits.length === 1);
		expect(t.commits[0]!.done).toEqual([2, 3]);
	});
});

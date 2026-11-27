import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../../src/data";
import { JetFiles } from "../../../src/files/files";
import type { DocEnvelope } from "../../../src/files/worker/protocol";

/** A doc worker that answers every message with { ok: true } and records the ops. */
const fakeWorker = (): { ops: Array<{ op: string; model?: unknown; meaning?: unknown }> } => {
	const seen: Array<{ op: string; model?: unknown; meaning?: unknown }> = [];
	vi.stubGlobal(
		"Worker",
		class {
			onmessage: ((e: { data: unknown }) => void) | null = null;
			postMessage(m: DocEnvelope): void {
				const req = m.req as { op: string; model?: unknown; meaning?: unknown };
				seen.push(
					req.op === "docs:query" ? { op: req.op, meaning: req.meaning } : { op: req.op, model: req.model },
				);
				queueMicrotask(() => this.onmessage?.({ data: { id: m.id, result: { ok: true } } }));
			}
			terminate(): void {}
		},
	);
	return { ops: seen };
};

const files = (): JetFiles => {
	const app = {
		vault: { adapter: {}, getFiles: () => [], getFileByPath: () => null, configDir: ".obsidian" },
		metadataCache: {},
	};
	return new JetFiles(app as never, "v1", () => []);
};

afterEach(() => vi.unstubAllGlobals());

describe("find files by meaning, from the window's side", () => {
	it("is off by default", () => {
		expect(DEFAULT_SETTINGS.filesMeaning).toBe(false);
	});

	it("off: the worker is told nothing and no model is read", async () => {
		const w = fakeWorker();
		const f = files();
		f.meaningSource = () => null;
		await f.stats();
		await f.syncMeaning();
		expect(w.ops.map((o) => o.op)).toEqual(["docs:open", "docs:stats"]);
		f.stop();
	});

	it("on: the model is given once when the worker opens; off again drops it", async () => {
		const w = fakeWorker();
		const f = files();
		let on = true;
		let reads = 0;
		f.meaningSource = () =>
			on
				? {
						id: "potion-base-8M",
						long: false,
						read: () => {
							reads++;
							return Promise.resolve(new ArrayBuffer(8));
						},
					}
				: null;
		await f.stats();
		await f.syncMeaning();
		expect(w.ops.map((o) => o.op)).toEqual(["docs:open", "docs:meaning", "docs:stats"]);
		expect(reads).toBe(1);
		on = false;
		await f.syncMeaning();
		expect(w.ops.at(-1)).toEqual({ op: "docs:meaning", model: null });
		f.stop();
	});

	it("no worker yet: nothing starts; it is told when it opens", async () => {
		const w = fakeWorker();
		const f = files();
		f.meaningSource = () => ({ id: "m", long: true, read: () => Promise.resolve(new ArrayBuffer(8)) });
		await f.syncMeaning();
		expect(w.ops).toEqual([]);
		f.stop();
	});
});

describe("find files by meaning, searches", () => {
	it("a search tells the worker of a change first (long searches turned on), once; words only passes through", async () => {
		const w = fakeWorker();
		const f = files();
		let long = false;
		f.meaningSource = () => ({ id: "m", long, read: () => Promise.resolve(new ArrayBuffer(8)) });
		await f.stats();
		long = true;
		await Promise.all([f.search("where is it now?"), f.search("where is it now??")]);
		const ops = w.ops.map((o) => o.op);
		expect(ops.filter((o) => o === "docs:meaning")).toHaveLength(2);
		await f.search("walnut", 20, { meaning: false });
		expect(w.ops.filter((o) => o.op === "docs:meaning")).toHaveLength(2);
		expect(w.ops.at(-1)).toEqual({ op: "docs:query", meaning: false });
		f.stop();
	});
});

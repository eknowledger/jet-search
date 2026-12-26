import { describe, expect, it } from "vitest";
import { FilesUiApi } from "../../src/files/ui/api";
import { DocClient } from "../../src/files/worker/doc-client";
import { wantsOf } from "../../src/files/ui/session";

const NONE = { seq: 1, hits: [], terms: [], ms: 0 };

describe("a files search asked plainly, on its way to the worker", () => {
	it("keeps `plain` and the folders ranked normally from the window's api to the worker's request", async () => {
		const searched: unknown[] = [];
		const files = {
			search: (_t: string, _l: number, opts: unknown) => (searched.push(opts), Promise.resolve(NONE)),
		};
		const api = new FilesUiApi({ files: () => files } as never);
		await api.query("boiler", { limit: 40, plain: true, normal: ["Archive"] });
		await api.query("boiler", { limit: 40 });
		expect(searched).toEqual([{ plain: true, normal: ["Archive"] }, {}]);

		const c = new DocClient();
		const posted: Array<Record<string, unknown>> = [];
		(c as unknown as { call: (r: Record<string, unknown>) => Promise<unknown> }).call = (r) => {
			posted.push(r);
			return Promise.resolve({ ...NONE, seq: r.seq });
		};
		await c.query("boiler", { limit: 40, plain: true, normal: ["Archive"] });
		await c.query("boiler", { limit: 40 });
		expect(posted[0]).toMatchObject({ op: "docs:query", plain: true, normal: ["Archive"] });
		expect(posted[1]).not.toHaveProperty("plain");
		expect(posted[1]).not.toHaveProperty("normal");
	});
});

describe("a files list for filters alone, on its way to the worker", () => {
	it("goes from the window's api to the worker's request as a list with its ask, and is null with Files off", async () => {
		const ask = {
			keep: wantsOf([{ kind: "kind", value: "pdf" }], null, 0).spec,
			order: "best" as const,
			limit: 20,
			normal: ["Archive"],
		};
		const reply = { files: [{ path: "Atlas.pdf", pages: 2 }], total: 7, ms: 1, listed: 0 };
		const asked: unknown[] = [];
		const files = { client: {}, list: (a: unknown) => (asked.push(a), Promise.resolve(reply)) };
		expect(await new FilesUiApi({ files: () => files } as never).list(ask)).toEqual(reply);
		expect(asked).toEqual([ask]);
		expect(await new FilesUiApi({ files: () => null } as never).list(ask)).toBeNull();

		const c = new DocClient();
		const posted: Array<Record<string, unknown>> = [];
		(c as unknown as { call: (r: Record<string, unknown>) => Promise<unknown> }).call = (r) => {
			posted.push(r);
			return Promise.resolve(reply);
		};
		await c.list(ask);
		expect(posted).toEqual([{ op: "docs:list", ...ask }]);
	});

	it("tells the window to search again when the files a list finds change, not when the first news comes", async () => {
		const base = { files: 5, indexed: 5, queued: 0, reading: 0, failed: 0, skipped: 0, segments: 1, bytes: 1 };
		const stats = { ...base, writer: true, updatedAt: 1, listed: 3 };
		const files = { client: {}, stats: () => Promise.resolve(stats), watchSync: () => undefined };
		const api = new FilesUiApi({ files: () => files } as never);
		const heard: boolean[] = [];
		api.onChange = (found) => heard.push(found);
		await api.refresh();
		heard.length = 0;
		const news = (files.client as { onProgress: (s: unknown) => void }).onProgress;
		news(stats);
		expect(heard).toEqual([]);
		// Creation times a catch-up brought: the text and the phase are as they were, the list is not.
		news({ ...stats, listed: 4 });
		expect(heard).toEqual([true]);
	});

	it("tells the window to search again when the files change after a list, though no news came before it", async () => {
		const stats = { files: 5, indexed: 5, queued: 0, reading: 0, failed: 0, skipped: 0, segments: 1, bytes: 1 };
		// No commit yet this session, and the index ready: only the count can say the files changed.
		const later = { ...stats, writer: true, updatedAt: null, listed: 4 };
		const reply = { files: [], total: 0, ms: 0, listed: 3 };
		// The catch-up the list starts has already moved the count on by the time the window first asks.
		const files = {
			client: {},
			list: () => Promise.resolve(reply),
			stats: () => Promise.resolve(later),
			watchSync: () => undefined,
		};
		const api = new FilesUiApi({ files: () => files } as never);
		const heard: boolean[] = [];
		api.onChange = (found) => heard.push(found);
		await api.list({ keep: wantsOf([], null, 0).spec, order: "best", limit: 50 });
		await new Promise((r) => setTimeout(r, 0));
		expect(heard).toContain(true);
	});
});

describe("the skipped files with scan and image search off", () => {
	const rows = [
		{ path: "a/photo.JPG", size: 1, mtime: 1, kind: "image", state: "indexed", reason: "ocr-needed" },
		{ path: "a/scan.pdf", size: 1, mtime: 1, kind: "pdf", state: "indexed", reason: "ocr-needed" },
		{ path: "a/big.png", size: 1, mtime: 1, kind: "image", state: "skipped", reason: "over-size" },
	];
	const api = (filesOcr: boolean) =>
		new FilesUiApi({ files: () => ({ skipped: async () => rows }), settings: () => ({ filesOcr }) } as never);

	it("leaves out a picture waiting for OCR while OCR is off, and keeps a scanned PDF and a picture over the size", async () => {
		expect((await api(false).skipped()).map((r) => r.path)).toEqual(["a/scan.pdf", "a/big.png"]);
	});

	it("lists the picture again with OCR on, until OCR reads it", async () => {
		expect((await api(true).skipped()).map((r) => r.path)).toEqual(["a/photo.JPG", "a/scan.pdf", "a/big.png"]);
	});
});

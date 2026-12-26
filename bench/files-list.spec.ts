/**
 * Filters alone, no word typed, with Search files on: what listing the files a filter keeps costs at scale. A
 * router holds a vault of files of mixed kinds (searchable by name: each is over the size limit, so none is
 * read), and the window lists `kind:pdf`, `kind:files` and `ext:csv` in Best match and by title. For each: the
 * worker's time for the list, the size of its reply (as JSON, about what crosses to the main thread), and the
 * main thread's time from the reply to the paint (the session's work and the layout).
 *   node scripts/bench.mjs files-list [files] [--out file.json]
 */
import { writeFileSync } from "node:fs";
import type { FilesApi, IndexState } from "../src/files/ui/api";
import { FilesSearch } from "../src/files/ui/session";
import type { Filter } from "../src/filters/filter";
import type { Sort } from "../src/modal/jet-modal";
import { defaultRegistry } from "../src/files/readers/registry";
import { DocRouter } from "../src/files/worker/router";
import { memoryDocStore } from "../src/files/worker/store";
import type { ListFilesAsk } from "../src/files/worker/protocol";

// The router makes its read pool on the worker's global; none is started here (no file is read).
(globalThis as { self?: unknown }).self ??= globalThis;

const args = process.argv.slice(2);
const at = (f: string): string | undefined => {
	const i = args.indexOf(f);
	return i >= 0 ? args[i + 1] : undefined;
};
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 20_000);
const now = (): number => performance.now();
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

const EXTS = ["pdf", "docx", "xlsx", "pptx", "png", "csv", "txt", "epub"];
const FOLDERS = ["Cobalt", "Amber Studio", "Moonbridge", "Hazel", "Atlas", "Nebula", "Kiosk", "Walnut"];
const stats = new Map<string, { mtime: number; ctime: number; size: number }>();
const items = Array.from({ length: count }, (_, i) => {
	const path = `${FOLDERS[i % FOLDERS.length]}/${Math.floor(i / 64)}/file ${i}.${EXTS[(i * 7) % EXTS.length]}`;
	// Changed at scattered times, so no order is the order they were added in.
	const mtime = 1_000_000 + ((i * 7919) % count) * 1000;
	stats.set(path, { mtime, ctime: mtime - 500, size: 10 });
	return { path, size: 10, mtime, ctime: mtime - 500, url: path };
});

const router = new DocRouter({
	store: memoryDocStore(),
	registry: defaultRegistry(),
	fetch: () => Promise.reject(new Error("not read")),
	yieldNow: () => Promise.resolve(),
	maxFileBytes: 1,
});
await router.open();
await router.diff(items, true);
await router.idle();

const READY: IndexState = {
	phase: "ready",
	files: count,
	done: count,
	waiting: 0,
	bytes: 0,
	skipped: 0,
	updatedAt: 0,
};
/** The last list: the worker's time, its reply's size, and when the main thread got it. */
let worker = 0;
let bytes = 0;
let got = 0;
const api = {
	on: () => true,
	warm: () => false,
	wake: () => {},
	state: () => READY,
	refresh: async () => READY,
	query: async () => ({ seq: 1, hits: [], terms: [], ms: 0 }),
	list: (ask: ListFilesAsk) => {
		const t = now();
		const reply = router.list(ask);
		worker = now() - t;
		bytes = JSON.stringify(reply).length;
		// The reply is the main thread's from here (a microtask's hop on: nothing else runs meanwhile).
		got = now();
		return Promise.resolve(reply);
	},
	excerpts: async () => [],
	onChange: null,
} as unknown as FilesApi;

const session = new FilesSearch({
	api,
	layout: () => "list",
	stat: (p) => stats.get(p) ?? null,
	scopeFolders: () => null,
	timers: { set: () => 0, clear: () => {} },
	now: () => Date.now(),
	weekStart: () => 0,
});

const once = (filters: Filter[], order: Sort): Promise<{ worker: number; bytes: number; main: number; rows: number }> =>
	new Promise((done) => {
		session.run(
			"",
			filters,
			undefined,
			(entries) => {
				// The notes' paint comes first; the one with file rows is the files'.
				if (!entries.some((e) => e.type === "item" && e.file)) return;
				const main = now() - got;
				done({ worker, bytes, main, rows: entries.filter((e) => e.type === "item").length });
			},
			(p) => p([]),
			false,
			undefined,
			order,
		);
	});

const cases: Array<[string, Filter[], Sort]> = [
	["kind:pdf", [{ kind: "kind", value: "pdf" }], "best"],
	["kind:files", [{ kind: "kind", value: "files" }], "best"],
	["ext:csv", [{ kind: "ext", value: "csv" }], "best"],
	["kind:files by title", [{ kind: "kind", value: "files" }], "title"],
];
const result: Record<string, unknown> = { files: count };
for (const [name, filters, order] of cases) {
	for (let i = 0; i < 3; i++) await once(filters, order);
	const runs = [];
	for (let i = 0; i < 15; i++) runs.push(await once(filters, order));
	result[name] = {
		workerMs: +median(runs.map((r) => r.worker)).toFixed(2),
		replyKB: +((runs[0]?.bytes ?? 0) / 1024).toFixed(1),
		mainMs: +median(runs.map((r) => r.main)).toFixed(2),
		rows: runs[0]?.rows ?? 0,
	};
}
console.log(JSON.stringify(result, null, 2));
const out = at("--out");
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);

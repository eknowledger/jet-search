/**
 * The router with the extraction pool: files read through killable workers, the in-flight marker and
 * the quarantine of a file that kills its reader, the watchdog's stops, the main thread's fallback read,
 * pause while typing, reasons for the Skipped files list, Retry and Index anyway, and excerpts that read
 * one chunk of a file's text.
 */
import { describe, expect, it } from "vitest";
import { budget } from "../budget";
import type { FetchLike } from "../../src/files/pool/bytes";
import { MB, READ_BUDGET, readCost } from "../../src/files/pool/budget";
import { inProcessWorker } from "../../src/files/pool/local";
import { type Extractor, ExtractionPool, type PoolWorkerLike } from "../../src/files/pool/pool";
import { defaultRegistry } from "../../src/files/readers/registry";
import type { FileReader } from "../../src/files/readers/types";
import type { DocItem } from "../../src/files/worker/protocol";
import { catalogOf, DocRouter, type DocRouterDeps } from "../../src/files/worker/router";
import { type DocStore, memoryDocStore } from "../../src/files/worker/store";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A reader for `.slow` files that never finishes (a loop the watchdog must stop), and `.boom` files that kill their worker. */
const slowReader: FileReader = { id: "slow", version: 1, exts: ["slow"], read: () => new Promise(() => {}) };
const boomReader: FileReader = { id: "boom", version: 1, exts: ["boom"], read: () => new Promise(() => {}) };
const readers = (): FileReader[] => [...defaultRegistry().readers, slowReader, boomReader];

class Vault {
	readonly files = new Map<string, { bytes: Uint8Array; mtime: number }>();
	private clock = 1000;
	/** Reads at once, at most, seen by the handler. */
	maxAtOnce = 0;
	private atOnce = 0;
	/** Paths the handler refuses (a fetch that fails). */
	readonly refuse = new Set<string>();
	put(path: string, text: string | Uint8Array): this {
		this.files.set(path, { bytes: typeof text === "string" ? enc(text) : text, mtime: this.clock++ });
		return this;
	}
	item(path: string): DocItem {
		const f = this.files.get(path);
		if (!f) throw new Error(`no ${path}`);
		return { path, size: f.bytes.length, mtime: f.mtime, url: `vault://${path}` };
	}
	items(): DocItem[] {
		return [...this.files.keys()].map((p) => this.item(p));
	}
	fetch: FetchLike = async (url) => {
		const path = url.slice("vault://".length);
		const f = this.files.get(path);
		if (!f || this.refuse.has(path)) throw new TypeError("Failed to fetch");
		this.atOnce++;
		this.maxAtOnce = Math.max(this.maxAtOnce, this.atOnce);
		await new Promise((r) => setTimeout(r, 2));
		this.atOnce--;
		return new Response(f.bytes.slice(), { status: 200 });
	};
}

/** A pool of in-process workers; a `.boom` job makes its worker die (as an out-of-memory would). */
const pool = (v: Vault, size = 3, over: { graceMs?: number; budget?: number } = {}) => {
	const rs = readers();
	const spawn = (): PoolWorkerLike => {
		const w = inProcessWorker(rs, v.fetch);
		const post = w.postMessage.bind(w);
		w.postMessage = (m, t) => {
			if (m.job.reader === "boom") setTimeout(() => w.onerror?.(new Error("renderer gone")), 1);
			post(m, t);
		};
		return w;
	};
	return new ExtractionPool({ spawn, size, graceMs: 5, tickMs: 5, ...over });
};

const router = async (v: Vault, store: DocStore = memoryDocStore(), over: Partial<DocRouterDeps> = {}) => {
	const p = over.pool ?? pool(v);
	return new DocRouter({
		store,
		registry: catalogOf(await p.readers()),
		pool: p,
		yieldNow: () => Promise.resolve(),
		limits: { timeMs: 30 },
		...over,
	});
};

const paths = (r: DocRouter, q: string): string[] => r.query(q).hits.map((h) => h.path);
const row = (r: DocRouter, path: string) => r.files.find((f) => f.path === path);

const many = (n: number): Vault => {
	const v = new Vault();
	for (let i = 0; i < n; i++)
		v.put(`F/file ${i}.txt`, `shared words and uniq${String.fromCharCode(97 + (i % 26))}${i}`);
	return v;
};

describe("router with the extraction pool", () => {
	it("reads files through the pool, several at once, and finds them", async () => {
		const v = many(12);
		const r = await router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.stats()).toMatchObject({ files: 12, indexed: 12 });
		expect(paths(r, "uniqc2")).toEqual(["F/file 2.txt"]);
		expect(v.maxAtOnce).toBeGreaterThan(1);
		expect(v.maxAtOnce).toBeLessThanOrEqual(3);
		expect(r.stats().pool).toMatchObject({ running: 0, kills: 0 });
	});

	it("tells the extraction workers when the older formats are on, from the next file", async () => {
		const v = many(2);
		const p = pool(v);
		const jobs: Array<boolean | undefined> = [];
		const extract = p.extract.bind(p);
		p.extract = (job, opts) => {
			jobs.push(job.legacy);
			return extract(job, opts);
		};
		const r = await router(v, memoryDocStore(), { pool: p });
		await r.diff([v.item("F/file 0.txt")], false);
		await r.idle();
		r.setLegacy(true);
		await r.diff(v.items(), true);
		await r.idle();
		expect(jobs).toEqual([undefined, true]);
	});

	it("reads Word, Excel and PowerPoint files again when the older formats are turned on or off (their embedded documents), not the others", async () => {
		// Office stand-ins with the real readers' ids: what is read inside them follows the setting.
		const office = (id: string): FileReader => ({
			id,
			version: 1,
			exts: [id],
			read: (b) => ({
				kind: "office",
				meta: {},
				units: [{ n: 1, label: "", text: new TextDecoder().decode(b) }],
				flags: [],
			}),
		});
		const rs = [
			...defaultRegistry().readers.filter((x) => !["docx", "xlsx", "pptx"].includes(x.id)),
			office("docx"),
			office("xlsx"),
			office("pptx"),
		];
		const v = new Vault().put("a.docx", "alpha").put("b.xlsx", "beta").put("c.pptx", "gamma").put("d.txt", "delta");
		const store = memoryDocStore();
		const make = () => {
			const p = new ExtractionPool({ spawn: () => inProcessWorker(rs, v.fetch), size: 2, graceMs: 5, tickMs: 5 });
			const reads: string[] = [];
			const extract = p.extract.bind(p);
			p.extract = (job, opts) => {
				reads.push(`${job.ext}${job.legacy ? "+legacy" : ""}`);
				return extract(job, opts);
			};
			return { p, reads };
		};
		const one = make();
		const r = await router(v, store, { pool: one.p });
		await r.diff(v.items(), true);
		await r.idle();
		expect(one.reads.sort()).toEqual(["docx", "pptx", "txt", "xlsx"]);
		// On: the three are read again (with their embedded legacy documents); the old entries answer meanwhile.
		one.reads.length = 0;
		await r.setLegacy(true);
		expect(paths(r, "alpha")).toEqual(["a.docx"]);
		await r.idle();
		expect(one.reads.sort()).toEqual(["docx+legacy", "pptx+legacy", "xlsx+legacy"]);
		expect(r.stats()).toMatchObject({ indexed: 4, queued: 0 });
		// The same setting again: nothing.
		one.reads.length = 0;
		await r.setLegacy(true);
		await r.idle();
		expect(one.reads).toEqual([]);
		r.stop();
		// Off while no worker ran (the next start has it off): read again at open.
		const two = make();
		const r2 = await router(v, store, { pool: two.p });
		await r2.diff(v.items(), true);
		await r2.idle();
		expect(two.reads.sort()).toEqual(["docx", "pptx", "xlsx"]);
		expect(paths(r2, "delta")).toEqual(["d.txt"]);
		r2.stop();
	});

	it("estimates the work left from the rows still waiting", async () => {
		const v = many(30);
		const r = await router(v);
		r.hold(10_000);
		await r.diff(v.items(), true);
		const before = r.estimate();
		expect(before.files).toBe(30);
		expect(before.exts.txt?.files).toBe(30);
		expect(before.time.balanced.high).toBeGreaterThanOrEqual(before.time.balanced.low);
		expect(before.disk.mid).toBeGreaterThan(0);
		r.stop();
	});

	it("writes the in-flight marker before the read and clears it after", async () => {
		const v = many(3);
		const store = memoryDocStore();
		const marks: boolean[] = [];
		const putFiles = store.putFiles.bind(store);
		store.putFiles = (rows) => {
			for (const x of rows) if (x.path === "F/file 1.txt" && x.state === "reading") marks.push(!!x.inflight);
			return putFiles(rows);
		};
		const r = await router(v, store);
		await r.diff(v.items(), true);
		await r.idle();
		expect(marks[0]).toBe(true);
		const stored = [...store.files.values()].find((x) => x.path === "F/file 1.txt");
		expect(stored).toMatchObject({ state: "indexed" });
		expect(stored?.inflight).toBeUndefined();
	});

	it("stops a file that runs past its budget, tries it once more alone, then leaves it out", async () => {
		const v = many(4).put("Big/stuck.slow", "x");
		const r = await router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(row(r, "Big/stuck.slow")).toMatchObject({ state: "skipped", reason: "timeout", attempts: 2 });
		expect(r.stats()).toMatchObject({ indexed: 4, skipped: 1 });
		expect(r.stats().pool?.kills).toBe(2);
		// Its name stays searchable.
		expect(paths(r, "stuck")).toEqual(["Big/stuck.slow"]);
	});

	it("leaves out a file that kills its worker twice, as crashed; the others are read", async () => {
		const v = many(5).put("Bad/killer.boom", "x");
		const r = await router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(row(r, "Bad/killer.boom")).toMatchObject({ state: "failed", reason: "crashed" });
		expect(r.stats()).toMatchObject({ indexed: 5, failed: 1 });
		expect(r.skipped().map((s) => [s.path, s.reason])).toEqual([["Bad/killer.boom", "crashed"]]);
	});

	it("after the window dies with three files in flight, reads each again alone; only the culprit is left out", async () => {
		const v = many(3).put("Bad/killer.boom", "x");
		const store = memoryDocStore();
		const a = await router(v, store);
		await a.diff(v.items(), true);
		await a.idle();
		// The crash: all four were in flight together (one attempt each).
		for (const [id, x] of store.files) store.files.set(id, { ...x, state: "reading", inflight: true, attempts: 1 });
		// Jobs handed to the pool at once (the in-process stand-in cannot stop a dead worker's fetch, so
		// fetches are not the measure).
		const p = pool(v);
		const extract = p.extract.bind(p);
		let atOnce = 0;
		let most = 0;
		p.extract = async (job, o) => {
			most = Math.max(most, ++atOnce);
			try {
				return await extract(job, o);
			} finally {
				atOnce--;
			}
		};
		const b = await router(v, store, { pool: p });
		await b.open();
		expect(b.files.every((f) => f.state === "queued" && f.solo)).toBe(true);
		await b.diff(v.items(), true);
		await b.idle();
		expect(most).toBe(1);
		expect(row(b, "Bad/killer.boom")).toMatchObject({ state: "failed", reason: "crashed" });
		expect(b.stats()).toMatchObject({ indexed: 3, failed: 1 });
	});

	it("quarantines a file until it changes, or its reader's version does", async () => {
		const v = many(2).put("Bad/killer.boom", "x");
		const store = memoryDocStore();
		const a = await router(v, store);
		await a.diff(v.items(), true);
		await a.idle();
		expect(row(a, "Bad/killer.boom")?.state).toBe("failed");
		// Opened again, nothing changed: still left out, not tried.
		const b = await router(v, store);
		await b.diff(v.items(), true);
		await b.idle();
		expect(row(b, "Bad/killer.boom")).toMatchObject({ state: "failed", reason: "crashed" });
		// A new version of its reader: read again.
		const p = pool(v);
		const newer = catalogOf((await p.readers()).map((x) => (x.id === "boom" ? { ...x, version: 2 } : x)));
		const c = await router(v, store, { pool: p, registry: newer });
		await c.open();
		expect(row(c, "Bad/killer.boom")).toMatchObject({ state: "queued", attempts: 0 });
		// The file changed: read again too.
		const d = await router(v, store);
		await d.open();
		v.put("Bad/killer.boom", "now a different file");
		await d.changed([v.item("Bad/killer.boom")]);
		expect(row(d, "Bad/killer.boom")).toMatchObject({ state: "queued", attempts: 0 });
	});

	it("reads a file the pool could not fetch on the main thread, below 50 MB", async () => {
		const v = many(2).put("Locked/held.txt", "the moonbridge ledger");
		v.refuse.add("Locked/held.txt");
		const asked: string[] = [];
		const r = await router(v, memoryDocStore(), {
			readBinary: async (p) => {
				asked.push(p);
				return enc("the moonbridge ledger").buffer as ArrayBuffer;
			},
		});
		await r.diff(v.items(), true);
		await r.idle();
		expect(asked).toEqual(["Locked/held.txt"]);
		expect(paths(r, "ledger")).toEqual(["Locked/held.txt"]);
		// Without the fallback it is unreadable.
		const s = await router(v);
		await s.diff(v.items(), true);
		await s.idle();
		expect(row(s, "Locked/held.txt")).toMatchObject({ state: "failed", reason: "unreadable" });
	});

	it("gives reasons for files read in part: no text", async () => {
		const v = many(1).put("Docs/empty.txt", "");
		const r = await router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(row(r, "Docs/empty.txt")).toMatchObject({ state: "indexed", reason: "no-text" });
		expect(r.skipped().map((s) => [s.path, s.state, s.reason])).toEqual([["Docs/empty.txt", "indexed", "no-text"]]);
	});

	it("Retry gives a timed-out file the longer budget; Index anyway lifts the size limit for one file", async () => {
		const v = many(1).put("Docs/large.txt", `walnut ${"filler ".repeat(200)}`);
		const r = await router(v, memoryDocStore(), { maxFileBytes: 100 });
		await r.diff(v.items(), true);
		await r.idle();
		expect(row(r, "Docs/large.txt")).toMatchObject({ state: "skipped", reason: "over-size" });
		await r.retry(["Docs/large.txt"]);
		await r.idle();
		expect(row(r, "Docs/large.txt")).toMatchObject({ state: "skipped", reason: "over-size" });
		await r.retry(["Docs/large.txt"], true);
		await r.idle();
		expect(row(r, "Docs/large.txt")).toMatchObject({ state: "indexed", anyway: true });
		expect(paths(r, "walnut")).toEqual(["Docs/large.txt"]);
	});

	it("reads files over the old size limit when it is raised", async () => {
		const v = many(1).put("Docs/large.txt", `cobalt ${"filler ".repeat(200)}`);
		const r = await router(v, memoryDocStore(), { maxFileBytes: 100 });
		await r.diff(v.items(), true);
		await r.idle();
		expect(row(r, "Docs/large.txt")?.reason).toBe("over-size");
		await r.setMaxFileBytes(10_000);
		await r.idle();
		expect(row(r, "Docs/large.txt")?.state).toBe("indexed");
	});

	it("goes on reading, one file at a time, while queries hold the pool", async () => {
		const v = many(6);
		const r = await router(v);
		await r.diff(v.items(), true);
		r.hold(60_000);
		const t = performance.now();
		await r.idle();
		expect(performance.now() - t).toBeLessThan(budget(5_000));
		expect(r.stats().indexed).toBe(6);
	});

	it("hands the pool files within its memory budget, by what each read costs, filling the workers with cheap ones", async () => {
		const v = new Vault();
		for (let i = 0; i < 6; i++) v.put(`F/small ${i}.txt`, `kiosk note ${i}`);
		// Newer, so first in the queue; each costs more than half the budget below.
		for (let i = 0; i < 3; i++) v.put(`F/big ${i}.txt`, `amber studio ledger ${i} `.repeat(14_000));
		const big = readCost("txt", v.item("F/big 0.txt").size);
		const small = readCost("txt", v.item("F/small 0.txt").size);
		const budget = big + small * 1.5;
		const p = pool(v, 3, { budget });
		const handed: number[] = [];
		const seen: Array<{ big: number; small: number; cost: number }> = [];
		const extract = p.extract.bind(p);
		p.extract = async (job, opts) => {
			handed.push(job.cost ?? 0);
			const bigs = handed.filter((c) => c === big).length;
			seen.push({ big: bigs, small: handed.length - bigs, cost: handed.reduce((a, c) => a + c, 0) });
			try {
				return await extract(job, opts);
			} finally {
				handed.splice(handed.indexOf(job.cost ?? 0), 1);
			}
		};
		const r = await router(v, memoryDocStore(), { pool: p });
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.stats()).toMatchObject({ files: 9, indexed: 9 });
		expect(Math.max(...seen.map((s) => s.cost))).toBeLessThanOrEqual(budget);
		expect(Math.max(...seen.map((s) => s.big))).toBe(1);
		expect(seen.some((s) => s.big === 1 && s.small === 1)).toBe(true);
		// Cheap files alone go three at a time.
		expect(seen.some((s) => s.small === 3)).toBe(true);
	});

	it("prices the files still queued as whole reads once the worker read one whole after failed ranges, but those too large for that", async () => {
		const costs: number[] = [];
		const p: Extractor = {
			size: 1,
			budget: READ_BUDGET,
			readers: () => Promise.resolve([{ id: "pdf", version: 4, exts: ["pdf"] }]),
			extract: (job) => {
				costs.push(job.cost ?? 0);
				return Promise.resolve({
					ok: true,
					result: {
						kind: "pdf",
						meta: {},
						flags: [],
						units: [{ n: 1, label: "page 1", text: "walnut ledger" }],
					},
					ms: 1,
					readMs: 0,
					...(costs.length === 1 ? { rangesFailed: true } : {}),
				});
			},
			hold: () => {},
			stats: () => ({
				workers: 0,
				running: 0,
				waiting: 0,
				done: 0,
				kills: 0,
				crashes: 0,
				recycled: 0,
				idleStops: 0,
				progress: [],
			}),
			stop: () => {},
		};
		// Read newest first: 45 MB, 45 MB, then 60 MB (too large to be read whole after failed ranges).
		const items = [60, 45, 45].map((mb, i) => ({
			path: `Big/${i}.pdf`,
			size: mb * MB,
			mtime: i,
			url: `vault://Big/${i}.pdf`,
		}));
		const r = await router(new Vault(), memoryDocStore(), { pool: p });
		await r.diff(items, true);
		await r.idle();
		expect(costs).toEqual([
			readCost("pdf", 45 * MB, true),
			readCost("pdf", 45 * MB, false),
			readCost("pdf", 60 * MB, true),
		]);
		expect(costs[1]).toBeGreaterThan(costs[0]!);
	});

	it("prices the files still queued as whole reads once the main thread read one the worker could not fetch", async () => {
		const costs: number[] = [];
		const p: Extractor = {
			size: 1,
			budget: READ_BUDGET,
			readers: () => Promise.resolve([{ id: "pdf", version: 4, exts: ["pdf"] }]),
			extract: (job) => {
				// The first file: neither its ranges nor its whole fetch work in the worker; given its bytes, it reads.
				if (!job.bytes) costs.push(job.cost ?? 0);
				if (costs.length === 1 && !job.bytes)
					return Promise.resolve({
						ok: false,
						reason: "unreadable",
						message: "status 0",
						ms: 1,
						fetchFailed: true,
					});
				return Promise.resolve({
					ok: true,
					result: {
						kind: "pdf",
						meta: {},
						flags: [],
						units: [{ n: 1, label: "page 1", text: "walnut ledger" }],
					},
					ms: 1,
					readMs: 0,
				});
			},
			hold: () => {},
			stats: () => ({
				workers: 0,
				running: 0,
				waiting: 0,
				done: 0,
				kills: 0,
				crashes: 0,
				recycled: 0,
				idleStops: 0,
				progress: [],
			}),
			stop: () => {},
		};
		const items = [45, 45].map((mb, i) => ({
			path: `Big/${i}.pdf`,
			size: mb * MB,
			mtime: i,
			url: `vault://Big/${i}.pdf`,
		}));
		const r = await router(new Vault(), memoryDocStore(), {
			pool: p,
			readBinary: () => Promise.resolve(new ArrayBuffer(8)),
		});
		await r.diff(items, true);
		await r.idle();
		expect(costs).toEqual([readCost("pdf", 45 * MB, true), readCost("pdf", 45 * MB, false)]);
	});

	it("an excerpt reads only the chunk that holds its page, and says page n of m", async () => {
		const v = new Vault().put(
			"Docs/book.txt",
			Array.from(
				{ length: 400 },
				(_, i) => `section ${i} ${i === 377 ? "hazelnut " : ""}${"filler words here ".repeat(30)}`,
			).join("\n"),
		);
		const store = memoryDocStore();
		const r = await router(v, store);
		await r.diff(v.items(), true);
		await r.idle();
		const hit = r.query("hazelnut").hits[0];
		expect(hit?.pages).toBeGreaterThan(10);
		const n = hit?.units[0]?.n ?? 0;
		let whole = 0;
		const readText = store.readText.bind(store);
		store.readText = (id) => (whole++, readText(id));
		const [x] = await r.excerpts("hazelnut", [{ path: "Docs/book.txt", n }]);
		expect(x).toMatchObject({ n, of: hit?.pages });
		expect(x?.text).toContain("hazelnut");
		expect(x?.label).toMatch(/^lines /);
		expect(whole).toBe(0);
		expect(row(r, "Docs/book.txt")?.chunks?.length).toBeGreaterThan(1);
	});

	it("gives a page's worth of text around the words when asked for more than a line, for the preview", async () => {
		const v = new Vault().put(
			"Docs/long.txt",
			`${"filler words here ".repeat(80)} hazelnut ${"more words after ".repeat(80)}`,
		);
		const r = await router(v);
		await r.diff(v.items(), true);
		await r.idle();
		const n = r.query("hazelnut").hits[0]?.units[0]?.n ?? 0;
		const [line] = await r.excerpts("hazelnut", [{ path: "Docs/long.txt", n }]);
		const [page] = await r.excerpts("hazelnut", [{ path: "Docs/long.txt", n }], undefined, 1600);
		expect(line!.text.length).toBeLessThan(300);
		expect(page!.text.length).toBeGreaterThan(1000);
		expect(page!.text.slice(page!.marks[0]![0], page!.marks[0]![1])).toBe("hazelnut");
	});
});

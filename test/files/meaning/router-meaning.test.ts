import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "../../../src/files/readers/registry";
import type { DocItem } from "../../../src/files/worker/protocol";
import { DocRouter, type DocRouterDeps } from "../../../src/files/worker/router";
import { type DocStore, idbDocStore, memoryDocStore } from "../../../src/files/worker/store";
import { tinyPacked } from "./model";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

class Vault {
	readonly files = new Map<string, { bytes: Uint8Array; mtime: number }>();
	private clock = 1000;
	put(path: string, text: string): this {
		this.files.set(path, { bytes: enc(text), mtime: this.clock++ });
		return this;
	}
	remove(path: string): this {
		this.files.delete(path);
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
	fetch = (url: string): Promise<Uint8Array> => {
		const f = this.files.get(url.slice("vault://".length));
		return f ? Promise.resolve(f.bytes.slice()) : Promise.reject(new Error("gone"));
	};
}

const router = (vault: Vault, store: DocStore = memoryDocStore(), over: Partial<DocRouterDeps> = {}): DocRouter =>
	new DocRouter({
		store,
		registry: defaultRegistry(),
		fetch: vault.fetch,
		yieldNow: () => Promise.resolve(),
		...over,
	});

const sample = (): Vault =>
	new Vault()
		.put("Pets/notes.txt", "The kitten would purr all evening by the window.")
		.put("Money/q3.txt", "Walnut orchard ledger: invoice totals and the budget for the kiosk.")
		.put("Sky/log.txt", "A storm came after the rain; every cloud was grey.")
		.put("Other/plain.txt", "Walnut orchard walnut orchard walnut.");

const on = { buf: tinyPacked(), id: "tiny-8", long: false };

const built = async (v: Vault, store: DocStore = memoryDocStore()): Promise<DocRouter> => {
	const r = router(v, store);
	await r.diff(v.items(), true);
	await r.idle();
	await r.meaning.set({ ...on, buf: on.buf.slice(0) });
	await r.meaning.idle();
	return r;
};

describe("find files by meaning, in the doc router", () => {
	it("off by default: no vectors are read, built or kept, and questions go by words", async () => {
		const v = sample();
		const store = memoryDocStore();
		let reads = 0;
		const read = store.readVectors.bind(store);
		store.readVectors = () => {
			reads++;
			return read();
		};
		const r = router(v, store);
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.meaning.on).toBe(false);
		expect(reads).toBe(0);
		expect(store.vectors.size).toBe(0);
		expect(r.stats().meaning).toBeUndefined();
		const a = r.query("where is my cat?");
		expect(a.meaning).toBeUndefined();
		expect(a.hits).toEqual([]);
	});

	it("builds block vectors after the words, and a question finds a file in other words, marked", async () => {
		const v = sample();
		const r = await built(v);
		const st = r.stats().meaning;
		expect(st?.on).toBe(true);
		expect(st?.files).toBe(4);
		expect(st?.waiting).toBe(0);
		expect(st?.blocks).toBeGreaterThanOrEqual(4);
		// No file has the word "cat": by words nothing; by meaning, the kitten file first.
		expect(r.query("cat", { limit: 5 }).hits).toEqual([]);
		const a = r.query("where is my cat?", { limit: 5 });
		expect(a.meaning?.used).toBe(true);
		expect(a.hits[0]?.path).toBe("Pets/notes.txt");
		expect(a.hits[0]?.meaning?.by).toBe("meaning");
		expect(a.hits[0]?.units[0]?.n).toBe(a.hits[0]?.meaning?.page);
		expect(a.hits[0]?.pages).toBeGreaterThan(0);
	});

	it("a question's words still lead: the file with its words beats a file only close in meaning", async () => {
		const r = await built(sample());
		const a = r.query("what is the walnut orchard ledger?", { limit: 5 });
		expect(a.meaning?.used).toBe(true);
		expect(a.hits[0]?.path).toBe("Money/q3.txt");
		expect(a.hits[0]?.meaning?.by).not.toBe("meaning");
		expect(a.meaning?.used && a.meaning.words).toBe("walnut orchard ledger");
	});

	it("keyword searches stay words; the reply says why meaning was not used", async () => {
		const r = await built(sample());
		const a = r.query("walnut ledger");
		expect(a.hits.map((h) => h.path)).toEqual(["Money/q3.txt"]);
		expect(a.meaning).toEqual({ used: false, reason: "not-question" });
		expect(r.query("where is my cat?", { meaning: false }).meaning).toEqual({ used: false, reason: "words-only" });
		expect(r.query("zzz qqq yyy?").meaning).toEqual({ used: false, reason: "unknown-words" });
	});

	it("a long search goes by meaning only with the opt-in", async () => {
		const r = await built(sample());
		const text = "kitten purr window evening grey sofa";
		expect(r.query(text).meaning).toEqual({ used: false, reason: "not-question" });
		await r.meaning.set({ ...on, buf: on.buf.slice(0), long: true });
		expect(r.query(text).meaning?.used).toBe(true);
	});

	it("a changed file is embedded again; a deleted one is never found by meaning", async () => {
		const v = sample();
		const r = await built(v);
		v.put("Pets/notes.txt", "Invoice and budget figures only.");
		await r.changed([v.item("Pets/notes.txt")]);
		await r.idle();
		await r.meaning.idle();
		const a = r.query("where is my cat?", { limit: 5 });
		expect(a.hits[0]?.path).not.toBe("Pets/notes.txt");
		v.remove("Sky/log.txt");
		await r.deleted(["Sky/log.txt"]);
		await r.meaning.idle();
		expect(r.query("where is the storm?", { limit: 5 }).hits.map((h) => h.path)).not.toContain("Sky/log.txt");
		expect(r.stats().meaning?.files).toBe(3);
	});

	it("filters by kind apply to files found by meaning", async () => {
		const r = await built(sample());
		expect(r.query("where is my cat?", { kinds: ["json"] }).hits).toEqual([]);
	});

	it("turned off: the vectors are dropped and nothing is searched by meaning", async () => {
		const v = sample();
		const store = memoryDocStore();
		const r = await built(v, store);
		expect(store.vectors.size).toBeGreaterThan(0);
		await r.meaning.set(null);
		expect(store.vectors.size).toBe(0);
		expect(r.meaning.on).toBe(false);
		expect(r.query("where is my cat?").hits).toEqual([]);
	});

	it("keeps the vectors in the doc database: a new worker loads them and embeds nothing again", async () => {
		const v = sample();
		const store = idbDocStore("meaning-keep", indexedDB);
		const r1 = await built(v, store);
		expect(r1.stats().meaning?.files).toBe(4);
		r1.stop();
		const r2 = router(v, idbDocStore("meaning-keep", indexedDB));
		await r2.open();
		await r2.meaning.set({ ...on, buf: on.buf.slice(0) });
		expect(r2.stats().meaning).toMatchObject({ files: 4, waiting: 0 });
		expect(r2.query("where is my cat?").hits[0]?.path).toBe("Pets/notes.txt");
	});

	it("a stage killed half way stores whole files only, and the next one finishes without duplicates", async () => {
		const v = new Vault();
		for (let i = 0; i < 150; i++) v.put(`Pets/p${i}.txt`, `kitten purr number ${i} by the window`);
		const store = memoryDocStore();
		const r1 = router(v, store);
		await r1.diff(v.items(), true);
		await r1.idle();
		// Killed once the first record (64 files) is stored.
		let writes = 0;
		const write = store.writeVectors.bind(store);
		store.writeVectors = async (put, drop) => {
			await write(put, drop);
			if (++writes === 1) r1.stop();
		};
		await r1.meaning.set({ ...on, buf: on.buf.slice(0) });
		await r1.meaning.idle();
		const half = [...store.vectors.values()].flatMap((x) => x.files);
		expect(half.length).toBeGreaterThan(0);
		expect(half.length).toBeLessThan(150);
		store.writeVectors = write;
		const r2 = router(v, store);
		await r2.open();
		await r2.meaning.set({ ...on, buf: on.buf.slice(0) });
		await r2.meaning.idle();
		const all = [...store.vectors.values()].flatMap((x) => x.files);
		expect(r2.stats().meaning).toMatchObject({ files: 150, waiting: 0 });
		expect(new Set(all).size).toBe(150);
		expect(all.length).toBe(150);
	});

	it("works in short steps: it gives the event loop a turn between pages", async () => {
		const v = new Vault();
		for (let i = 0; i < 20; i++) v.put(`Pets/p${i}.txt`, `kitten purr ${"cat ".repeat(300)}`);
		let t = 0;
		let turns = 0;
		const r = router(v, memoryDocStore(), {
			// Each look at the clock is 1 ms of work; the budget is 2 ms.
			now: () => t++,
			yieldNow: () => {
				turns++;
				return Promise.resolve();
			},
		});
		await r.diff(v.items(), true);
		await r.idle();
		const before = turns;
		await r.meaning.set({ ...on, buf: on.buf.slice(0) });
		await r.meaning.idle();
		expect(r.stats().meaning?.files).toBe(20);
		expect(turns - before).toBeGreaterThanOrEqual(20);
	});

	it("waits while word work is queued, and starts when it is done", async () => {
		const v = sample();
		const r = router(v);
		await r.meaning.set({ ...on, buf: on.buf.slice(0) });
		await r.diff(v.items(), true);
		await r.idle();
		await r.meaning.idle();
		expect(r.stats().meaning?.files).toBe(4);
	});

	it("a cleared index clears the vectors too, and they are built again", async () => {
		const v = sample();
		const store = memoryDocStore();
		const r = await built(v, store);
		await r.clear();
		expect(store.vectors.size).toBe(0);
		expect(r.stats().meaning?.files).toBe(0);
		await r.diff(v.items(), true);
		await r.idle();
		await r.meaning.idle();
		expect(r.stats().meaning?.files).toBe(4);
	});
});

describe("the vectors store", () => {
	it("is added to a doc database made before it, keeping what is there", async () => {
		const name = "jet-docs/meaning-upgrade";
		await new Promise<void>((resolve, reject) => {
			const r = indexedDB.open(name, 1);
			r.onupgradeneeded = () => {
				const d = r.result;
				d.createObjectStore("files", { keyPath: "id" });
				for (const s of ["segments", "manifest", "text"]) d.createObjectStore(s);
				d.createObjectStore("manifest-probe");
			};
			r.onsuccess = () => {
				const d = r.result;
				const t = d.transaction("files", "readwrite");
				t.objectStore("files").put({ id: 7, path: "a.txt" });
				t.oncomplete = () => {
					d.close();
					resolve();
				};
				t.onerror = () => reject(t.error);
			};
			r.onerror = () => reject(r.error);
		});
		const store = idbDocStore("meaning-upgrade", indexedDB);
		const o = await store.open();
		expect(o.files.map((f) => f.id)).toEqual([7]);
		expect(await store.readVectors?.()).toEqual([]);
		store.close();
	});
});

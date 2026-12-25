import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "../../src/files/readers/registry";
import { DocRouter, type DocRouterDeps, REST_MS } from "../../src/files/worker/router";
import { type DocStore, idbDocStore, memoryDocStore } from "../../src/files/worker/store";
import type { DocItem } from "../../src/files/worker/protocol";
import { lines, textPdf } from "./pdf/make-pdf";
import { wantsOf } from "../../src/files/ui/session";
import type { Filter } from "../../src/filters/filter";

/** What these filters keep of a file, as the window sends it. */
const keepOf = (filters: Filter[]) => wantsOf(filters, null, Date.now()).spec;

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A vault of files in memory: path to bytes and mtime; the worker fetches `vault://path`. */
class Vault {
	readonly files = new Map<string, { bytes: Uint8Array; mtime: number }>();
	private clock = 1000;
	put(path: string, text: string | Uint8Array): this {
		this.files.set(path, { bytes: typeof text === "string" ? enc(text) : text, mtime: this.clock++ });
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

const paths = (r: DocRouter, q: string): string[] => r.query(q).hits.map((h) => h.path);

const sample = (): Vault =>
	new Vault()
		.put("Docs/walnut.txt", "The walnut orchard ledger for the kiosk.")
		.put("Docs/cobalt.json", JSON.stringify({ title: "Cobalt budget", notes: ["amber studio"] }))
		.put("Boards/plan.canvas", JSON.stringify({ nodes: [{ type: "text", text: "Moonbridge launch card" }] }))
		.put("Data/rows.csv", "name,city\nHazel,Atlas\n")
		.put("src/client.ts", "export const nebulaClient = () => 1;\n");

describe("doc router: what the window asks", () => {
	it("counts each word of a script once for the languages, whichever segments hold it", async () => {
		const greek = Array.from(
			{ length: 45 },
			(_, i) => `${"αβγδεζηθικ"[i % 10]}${"λμνξοπρτυφ"[Math.floor(i / 10)]}ω`,
		);
		const v = new Vault().put("Docs/a.txt", `walnut ${greek.slice(0, 30).join(" ")}`);
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		v.put("Docs/b.txt", `kiosk ${greek.slice(15).join(" ")}`);
		await r.changed(v.items());
		await r.idle();
		const inner = r as unknown as { engine: { segments: unknown[] } };
		expect(inner.engine.segments.length).toBe(2);
		expect(await r.langs()).toEqual([{ tag: "el", words: 45 }]);
	});

	it("tells the languages in steps, giving queries their turn between them", async () => {
		const letters = "αβγδεζηθικλμνξοπ";
		const words = Array.from(
			{ length: 4000 },
			(_, i) => `${letters[i % 16]}${letters[(i >> 4) % 16]}${letters[i >> 8]}ω`,
		);
		const v = new Vault().put("Docs/greek.txt", words.join(" "));
		let turns = 0;
		const r = router(v, memoryDocStore(), {
			budgetMs: 0,
			yieldNow: () => {
				turns++;
				return Promise.resolve();
			},
		});
		await r.diff(v.items(), true);
		await r.idle();
		const before = turns;
		expect(await r.langs()).toEqual([{ tag: "el", words: 4000 }]);
		expect(turns - before).toBeGreaterThanOrEqual(3);
	});

	it("lets the engine's query scratch go a minute after the last query, however small", async () => {
		let clock = 0;
		const timers: Array<{ at: number; fn: () => void }> = [];
		const v = sample();
		const r = router(v, memoryDocStore(), {
			now: () => clock,
			later: (fn, ms) => timers.push({ at: clock + ms, fn }),
		});
		await r.diff(v.items(), true);
		await r.idle();
		const engine = (r as unknown as { engine: { scratchBytes: number } }).engine;
		const tick = (to: number): void => {
			clock = to;
			for (const t of timers.splice(0).sort((a, b) => a.at - b.at))
				if (t.at <= clock) t.fn();
				else timers.push(t);
		};
		expect(paths(r, "walnut")).toEqual(["Docs/walnut.txt"]);
		// A few hundred bytes for this vault: let go all the same.
		expect(engine.scratchBytes).toBeGreaterThan(0);
		expect(engine.scratchBytes).toBeLessThan(4096);
		tick(40_000);
		expect(paths(r, "kiosk")).toEqual(["Docs/walnut.txt"]);
		tick(REST_MS);
		expect(engine.scratchBytes).toBeGreaterThan(0);
		tick(40_000 + REST_MS);
		expect(engine.scratchBytes).toBe(0);
		expect(paths(r, "walnut")).toEqual(["Docs/walnut.txt"]);
	});

	it("keeps no segment merged away: a long build holds only the segments it searches", async () => {
		const v = new Vault();
		for (let i = 0; i < 40; i++) v.put(`Docs/f${i}.txt`, `walnut ${i}`);
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		// many small batches, each a segment, merged again and again
		for (let round = 0; round < 12; round++) {
			for (let i = 0; i < 40; i += 3) v.put(`Docs/f${i}.txt`, `walnut ${i} round ${round}`);
			await r.changed(v.items());
			await r.idle();
		}
		const inner = r as unknown as { engine: { segments: unknown[] }; segIds: Map<unknown, number> };
		expect(paths(r, "round").length).toBeGreaterThan(0);
		expect(inner.segIds.size).toBe(inner.engine.segments.length);
	});

	it("Never index drops a file's text and keeps its name; taking the rule back reads it again", async () => {
		const v = sample();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		await r.setNever(["Docs/walnut.txt"]);
		await r.idle();
		expect(paths(r, "orchard")).toEqual([]);
		expect(paths(r, "walnut")).toEqual(["Docs/walnut.txt"]);
		expect(r.fileState("Docs/walnut.txt")).toMatchObject({ state: "skipped", reason: "never" });
		expect(r.skipped().map((x) => x.path)).not.toContain("Docs/walnut.txt");
		// A change to the file does not bring its text back.
		v.put("Docs/walnut.txt", "The walnut orchard ledger, edited.");
		await r.changed([v.item("Docs/walnut.txt")]);
		await r.idle();
		expect(paths(r, "orchard")).toEqual([]);
		await r.setNever([]);
		await r.idle();
		expect(paths(r, "orchard")).toEqual(["Docs/walnut.txt"]);
		expect(r.fileState("Docs/walnut.txt")).toMatchObject({ state: "indexed" });
		expect(r.fileState("Docs/none.txt")).toBeNull();
	});

	it("records a catch-up of thousands of files in steps, with a turn for queries between them", async () => {
		const v = new Vault();
		for (let i = 0; i < 2000; i++) v.put(`Docs/f${i}.txt`, `walnut ${i}`);
		const store = memoryDocStore();
		const events: string[] = [];
		const putFiles = store.putFiles.bind(store);
		store.putFiles = (rows) => (events.push(`put ${rows.length}`), putFiles(rows));
		let t = 0;
		const r = router(v, store, {
			now: () => (t += 5),
			budgetMs: 2,
			yieldNow: () => (events.push("turn"), Promise.resolve()),
		});
		await r.open();
		r.pause(true);
		events.length = 0;
		await r.diff(v.items(), false);
		const puts = events.filter((e) => e.startsWith("put")).map((e) => Number(e.slice(4)));
		expect(puts.reduce((a, b) => a + b, 0)).toBe(2000);
		expect(Math.max(...puts)).toBeLessThanOrEqual(250);
		// A turn after each step but the last.
		const order = events.filter((e) => e === "turn" || e.startsWith("put")).map((e) => (e === "turn" ? "t" : "p"));
		expect(order.join("").slice(0, 2 * puts.length - 1)).toBe("pt".repeat(puts.length - 1) + "p");
	});

	it("never reads a file stored online only: it waits for sync, its name searchable, and is read once downloaded", async () => {
		const v = sample();
		const fetched: string[] = [];
		let online = true;
		const r = router(v, memoryDocStore(), {
			fetch: (u) => (fetched.push(u), v.fetch(u)),
			onlineOnly: (p) => Promise.resolve(online && p === "Docs/walnut.txt"),
		});
		await r.diff(v.items(), true);
		await r.idle();
		expect(fetched).not.toContain("vault://Docs/walnut.txt");
		expect(paths(r, "orchard")).toEqual([]);
		expect(paths(r, "walnut")).toEqual(["Docs/walnut.txt"]);
		expect(r.skipped()).toContainEqual(expect.objectContaining({ path: "Docs/walnut.txt", reason: "changing" }));
		expect(r.stats().syncing).toBe(1);
		// Downloaded: the next look (a minute later, or Check now) reads it.
		online = false;
		await r.changed([v.item("Docs/walnut.txt")]);
		await r.idle();
		expect(paths(r, "orchard")).toEqual(["Docs/walnut.txt"]);
		expect(r.stats().syncing).toBeUndefined();
	});

	it("a file under the rule when the index opens is never read, its name searchable", async () => {
		const v = sample();
		const r = router(v, memoryDocStore(), { never: ["Docs/walnut.txt"] });
		await r.diff(v.items(), true);
		await r.idle();
		expect(paths(r, "orchard")).toEqual([]);
		expect(paths(r, "walnut")).toEqual(["Docs/walnut.txt"]);
	});

	it("Rebuild everything keeps answering from the old entries until each file is read again", async () => {
		const v = sample();
		const r = router(v, memoryDocStore(), { fetch: (u) => v.fetch(u) });
		await r.diff(v.items(), true);
		await r.idle();
		let release: () => void = () => {};
		const gate = new Promise<void>((res) => (release = res));
		const fetch = v.fetch;
		v.fetch = async (url) => {
			await gate;
			return fetch(url);
		};
		await r.rebuild("all");
		expect(r.stats()).toMatchObject({ rebuilding: true });
		expect(paths(r, "orchard")).toEqual(["Docs/walnut.txt"]);
		release();
		await r.idle();
		expect(r.stats()).toMatchObject({ rebuilding: false, indexed: 5 });
		expect(paths(r, "orchard")).toEqual(["Docs/walnut.txt"]);
		expect(new Map(r.readAt()).get("Docs/walnut.txt")).toBe(v.item("Docs/walnut.txt").mtime);
	});

	it("Pause lets nothing new start; Resume goes on; the router says when its state moved", async () => {
		const v = sample();
		let news = 0;
		const r = router(v, memoryDocStore(), { onProgress: () => news++ });
		r.pause(true);
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.stats()).toMatchObject({ paused: true, indexed: 0 });
		expect(paths(r, "walnut")).toEqual(["Docs/walnut.txt"]);
		r.pause(false);
		await r.idle();
		expect(r.stats()).toMatchObject({ paused: false, indexed: 5 });
		expect(r.stats().updatedAt).toBeGreaterThan(0);
		expect(news).toBeGreaterThan(1);
	});

	it("an index opened again still says when it was last updated", async () => {
		const v = sample();
		const store = memoryDocStore();
		const first = router(v, store);
		await first.diff(v.items(), true);
		await first.idle();
		const at = first.stats().updatedAt;
		expect(at).toBeGreaterThan(0);
		first.stop();
		const again = router(v, store);
		await again.open();
		expect(again.stats().updatedAt).toBe(at);
	});
});

describe("doc router", () => {
	it("indexes the vault's text files and finds them by their text and their names", async () => {
		const v = sample();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect(paths(r, "walnut orchard")).toEqual(["Docs/walnut.txt"]);
		expect(paths(r, "amber")).toEqual(["Docs/cobalt.json"]);
		expect(paths(r, "moonbridge")).toEqual(["Boards/plan.canvas"]);
		expect(paths(r, "hazel atlas")).toEqual(["Data/rows.csv"]);
		expect(paths(r, "nebula")).toEqual(["src/client.ts"]);
		expect(paths(r, "boards")).toEqual(["Boards/plan.canvas"]);
		const hit = r.query("walnut").hits[0];
		expect(hit).toMatchObject({ kind: "text", pages: 1 });
		expect(r.stats()).toMatchObject({ files: 5, indexed: 5, queued: 0, failed: 0 });
	});

	it("gives the preview a PDF page's text with a line for each place the words are, the list one line", async () => {
		const page = lines(
			"A short heading",
			"The lantern stood by the door.",
			"Nothing here.",
			"She lit the lantern twice.",
			"The end.",
			"A lantern and a lantern again.",
		);
		const v = new Vault()
			.put("Papers/guide.pdf", textPdf([page]))
			.put("Papers/guide.txt", "The lantern stood by the door.\nNothing here.\nShe lit the lantern twice.");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		const [pdf] = await r.excerpts("lantern", [{ path: "Papers/guide.pdf", n: 1 }], undefined, 1600);
		expect(pdf?.text.split("\n")).toEqual([
			"The lantern stood by the door.",
			"She lit the lantern twice.",
			"A lantern and a lantern again.",
		]);
		expect(pdf?.marks).toHaveLength(4);
		const [line] = await r.excerpts("lantern", [{ path: "Papers/guide.pdf", n: 1 }]);
		expect(line?.text).toBe("The lantern stood by the door.");
		const [txt] = await r.excerpts("lantern", [{ path: "Papers/guide.txt", n: 1 }], undefined, 1600);
		expect(txt?.text).toBe("The lantern stood by the door.");
	});

	it("makes new files searchable by name before their text is read", async () => {
		const v = sample();
		let release: () => void = () => {};
		const gate = new Promise<void>((res) => (release = res));
		const r = router(v, memoryDocStore(), { fetch: async (u) => (await gate, v.fetch(u)) });
		await r.diff(v.items(), true);
		const working = r.idle();
		await new Promise((res) => setTimeout(res, 10));
		expect(paths(r, "walnut")).toEqual(["Docs/walnut.txt"]);
		expect(paths(r, "orchard")).toEqual([]);
		release();
		await working;
		expect(paths(r, "orchard")).toEqual(["Docs/walnut.txt"]);
	});

	it("follows changes, deletes and renames", async () => {
		const v = sample();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		v.put("Docs/walnut.txt", "Now about pears only.");
		await r.changed([v.item("Docs/walnut.txt")]);
		await r.idle();
		expect(paths(r, "orchard")).toEqual([]);
		expect(paths(r, "pears")).toEqual(["Docs/walnut.txt"]);
		await r.deleted(["Docs/cobalt.json"]);
		expect(paths(r, "amber")).toEqual([]);
		const id = r.files.find((f) => f.path === "Boards/plan.canvas")?.id;
		v.put("Boards/renamed launch.canvas", v.files.get("Boards/plan.canvas")?.bytes as Uint8Array).remove(
			"Boards/plan.canvas",
		);
		await r.renamed("Boards/plan.canvas", v.item("Boards/renamed launch.canvas"));
		await r.idle();
		expect(paths(r, "moonbridge")).toEqual(["Boards/renamed launch.canvas"]);
		expect(paths(r, "renamed")).toEqual(["Boards/renamed launch.canvas"]);
		expect(r.files.find((f) => f.path === "Boards/renamed launch.canvas")?.id).toBe(id);
		expect(r.stats()).toMatchObject({ files: 4, indexed: 4 });
	});

	it("drops files the catch-up does not see any more", async () => {
		const v = sample();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		v.remove("src/client.ts");
		const items = v.items();
		await r.diff(items.slice(0, 2), false);
		await r.diff(items.slice(2), true);
		await r.idle();
		expect(paths(r, "nebula")).toEqual([]);
		expect(r.stats().files).toBe(4);
	});

	it("leaves out a binary file and a big one with a reason, keeping their names", async () => {
		const v = sample()
			.put("Docs/blob.txt", new Uint8Array([1, 0, 2, 0, 3]))
			.put("Docs/huge.log", "x ".repeat(5000));
		const r = router(v, memoryDocStore(), { maxFileBytes: 5000 });
		await r.diff(v.items(), true);
		await r.idle();
		const rows = Object.fromEntries(r.files.map((f) => [f.path, [f.state, f.reason]]));
		expect(rows["Docs/blob.txt"]).toEqual(["failed", "unsupported"]);
		expect(rows["Docs/huge.log"]).toEqual(["skipped", "over-size"]);
		expect(paths(r, "blob")).toEqual(["Docs/blob.txt"]);
		expect(paths(r, "huge")).toEqual(["Docs/huge.log"]);
	});

	it("lists the files the filters keep for a search with no word, names-only ones too, deleted ones not", async () => {
		const v = sample().put("Docs/huge.log", "x ".repeat(5000));
		const r = router(v, memoryDocStore(), { maxFileBytes: 5000 });
		await r.diff(v.items(), true);
		await r.idle();
		await r.deleted(["Docs/cobalt.json"]);
		const all = r.list({ keep: keepOf([{ kind: "kind", value: "files" }]), order: "best", limit: 50 });
		// The last changed first (the vault's clock moves on with each file put).
		expect(all.files).toEqual([
			{ path: "Docs/huge.log", pages: 0 },
			{ path: "src/client.ts", pages: 1 },
			{ path: "Data/rows.csv", pages: 1 },
			{ path: "Boards/plan.canvas", pages: 1 },
			{ path: "Docs/walnut.txt", pages: 1 },
		]);
		expect(all.total).toBe(5);
		const docs = r.list({ keep: keepOf([{ kind: "path", prefix: "Docs" }]), order: "title", limit: 1 });
		expect(docs).toMatchObject({ files: [{ path: "Docs/huge.log" }], total: 2 });
	});

	it("sorts a list by when each file was created, as the vault said, and keeps the first ones only", async () => {
		const v = sample();
		const r = router(v);
		const born: Record<string, number> = { "Data/rows.csv": 1, "Docs/walnut.txt": 2, "src/client.ts": 3 };
		await r.diff(
			v.items().map((it) => ({ ...it, ctime: born[it.path] ?? 9 })),
			true,
		);
		await r.idle();
		const keep = keepOf([{ kind: "kind", value: "files" }]);
		expect(r.list({ keep, order: "created-old", limit: 3 }).files.map((f) => f.path)).toEqual([
			"Data/rows.csv",
			"Docs/walnut.txt",
			"src/client.ts",
		]);
		expect(r.list({ keep: keepOf([{ kind: "created", days: 1 }]), order: "best", limit: 9 }).total).toBe(0);
	});

	it("puts the pinned files first and the lowered ones last, unless asked plainly; a folder the list is inside ranks normally", async () => {
		const v = sample();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		r.setRanks({ pinned: ["Docs/walnut.txt"], notes: ["src/client.ts"], folders: ["Data"] });
		const keep = keepOf([{ kind: "kind", value: "files" }]);
		const order = (o: { plain?: true; normal?: string[] } = {}) =>
			r.list({ keep, order: "best", limit: 9, ...o }).files.map((f) => f.path);
		expect(order()).toEqual([
			"Docs/walnut.txt",
			"Boards/plan.canvas",
			"Docs/cobalt.json",
			"src/client.ts",
			"Data/rows.csv",
		]);
		expect(order({ plain: true })[0]).toBe("src/client.ts");
		expect(order({ normal: ["Data"] })).toEqual([
			"Docs/walnut.txt",
			"Data/rows.csv",
			"Boards/plan.canvas",
			"Docs/cobalt.json",
			"src/client.ts",
		]);
	});

	it("keeps each file's creation time, and takes a new one without reading the file again", async () => {
		const v = sample();
		const store = memoryDocStore();
		const r = router(v, store);
		const at = (ctime: number) => v.items().map((it) => ({ ...it, ctime }));
		await r.diff(at(500), true);
		await r.idle();
		const read = r.stats().indexed;
		const ctimes = () => [...store.files.values()].map((row) => row.ctime);
		expect(ctimes()).toEqual([500, 500, 500, 500, 500]);
		await r.diff(at(700), true);
		await r.idle();
		expect(ctimes()).toEqual([700, 700, 700, 700, 700]);
		expect([...store.files.values()].every((row) => row.state === "indexed")).toBe(true);
		expect(r.stats().indexed).toBe(read);
	});

	it("tells the window when a catch-up changes what a list finds with no read to follow, a creation time alone", async () => {
		const v = sample();
		let news = 0;
		const r = router(v, memoryDocStore(), { onProgress: () => news++ });
		await r.diff(v.items(), true);
		await r.idle();
		const before = r.stats().listed;
		// Each catch-up below is awaited the same way, so only what it writes can make its news differ.
		const catchUp = async (items: DocItem[]): Promise<number> => {
			news = 0;
			await r.diff(items, true);
			await r.idle();
			return news;
		};
		// The same files again: nothing a list finds has changed.
		const same = await catchUp(v.items());
		expect(r.stats().listed).toBe(before);
		// An index from before creation times were kept: the catch-up brings them, and nothing is read again.
		const born = await catchUp(v.items().map((it) => ({ ...it, ctime: 5 })));
		expect(r.stats().listed).not.toBe(before);
		expect(r.stats().queued).toBe(0);
		expect(born).toBeGreaterThan(same);
	});

	it("leaves the count alone for a file the catch-up queues: its read's commit is the news", async () => {
		const v = sample();
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		const before = r.stats().listed;
		v.put("Docs/hazel.txt", "Hazel's kiosk notes.");
		await r.diff(v.items(), true);
		expect(r.stats().listed).toBe(before);
	});

	it("tells the window when a rename moves a file a list finds, one only its name is searched by too", async () => {
		const v = sample().put("Docs/huge.log", "x ".repeat(5000));
		const r = router(v, memoryDocStore(), { maxFileBytes: 5000 });
		await r.diff(v.items(), true);
		await r.idle();
		const before = r.stats().listed;
		const it = v.items().find((x) => x.path === "Docs/huge.log") as DocItem;
		await r.renamed("Docs/huge.log", { ...it, path: "Docs/huge-old.log" });
		expect(r.stats().listed).not.toBe(before);
		expect(r.stats().queued).toBe(0);
		// The list answers with the count it was made at, so the window knows which news comes after it.
		const keep = keepOf([{ kind: "kind", value: "files" }]);
		expect(r.list({ keep, order: "best", limit: 9 }).listed).toBe(r.stats().listed);
	});

	it("reads a file again later when it changes while it is read", async () => {
		const v = sample();
		const r = router(v, memoryDocStore(), {
			fetch: async (u) => {
				const b = await v.fetch(u);
				return u.endsWith("walnut.txt") ? b.subarray(1) : b;
			},
		});
		await r.diff(v.items(), true);
		await r.idle();
		expect(r.files.find((f) => f.path === "Docs/walnut.txt")).toMatchObject({
			state: "queued",
			reason: "changing",
		});
		expect(paths(r, "orchard")).toEqual([]);
		// Listed as waiting for sync, and counted, so the window looks at it again.
		expect(r.skipped().find((f) => f.path === "Docs/walnut.txt")).toMatchObject({
			state: "queued",
			reason: "changing",
		});
		expect(r.stats().syncing).toBe(1);
	});

	it("keeps everything in its store: a new router loads it and has the same answers and excerpts", async () => {
		const v = sample();
		const store = memoryDocStore();
		const a = router(v, store);
		await a.diff(v.items(), true);
		await a.idle();
		const b = router(v, store);
		await b.open();
		for (const q of ["walnut", "amber", "moonbridge", "hazel", "nebula", "docs"])
			expect(paths(b, q)).toEqual(paths(a, q));
		const x = await b.excerpts("orchard", [{ path: "Docs/walnut.txt", n: 1 }]);
		expect(x).toEqual([
			{
				path: "Docs/walnut.txt",
				n: 1,
				label: "line 1",
				of: 1,
				text: "The walnut orchard ledger for the kiosk.",
				marks: [[11, 18]],
			},
		]);
	});

	it("after a crash, reads again alone what was in flight; a file in flight at a second crash is left out", async () => {
		const v = sample();
		const store = memoryDocStore();
		const a = router(v, store);
		await a.diff(v.items(), true);
		await a.idle();
		const row = [...store.files.values()].find((f) => f.path === "Docs/walnut.txt");
		if (!row) throw new Error("no row");
		// As a crash leaves it: handed to the pool (in flight), never answered.
		store.files.set(row.id, { ...row, state: "reading", inflight: true, attempts: 1, startedAt: 2 });
		// Read but not committed when it happened: not a suspect.
		const other = [...store.files.values()].find((f) => f.path === "Data/rows.csv");
		if (!other) throw new Error("no row");
		store.files.set(other.id, { ...other, state: "reading", attempts: 1, startedAt: 1 });
		const b = router(v, store);
		await b.open();
		expect(b.files.find((f) => f.id === row.id)).toMatchObject({ state: "queued", attempts: 1, solo: true });
		expect(b.files.find((f) => f.id === other.id)).toMatchObject({ state: "queued", attempts: 0 });
		expect(b.files.find((f) => f.id === other.id)?.solo).toBeUndefined();
		store.files.set(row.id, { ...row, state: "reading", inflight: true, attempts: 2, startedAt: 3 });
		const c = router(v, store);
		await c.open();
		expect(c.files.find((f) => f.id === row.id)).toMatchObject({ state: "failed", reason: "crashed" });
		expect(c.skipped()).toEqual([
			expect.objectContaining({ path: "Docs/walnut.txt", state: "failed", reason: "crashed", kind: "text" }),
		]);
	});
});

describe("doc store in IndexedDB", () => {
	it("commits, reopens and clears one vault's files index apart from other vaults", async () => {
		const v = sample();
		const a = router(v, idbDocStore("vault-a"));
		await a.diff(v.items(), true);
		await a.idle();
		const b = router(v, idbDocStore("vault-a"));
		await b.open();
		expect(paths(b, "walnut")).toEqual(["Docs/walnut.txt"]);
		expect(b.stats()).toMatchObject({ files: 5, indexed: 5 });
		expect((await b.excerpts("kiosk", [{ path: "Docs/walnut.txt", n: 1 }]))[0]?.marks).toEqual([[34, 39]]);
		const other = router(v, idbDocStore("vault-b"));
		await other.open();
		expect(other.stats().files).toBe(0);
		await b.clear();
		const c = router(v, idbDocStore("vault-a"));
		await c.open();
		expect(c.stats().files).toBe(0);
	});
});

describe("doc router: words as written", () => {
	it("keeps only the files with a page that holds a quoted phrase or a run of Chinese characters, that page first", async () => {
		const v = new Vault()
			.put("Docs/policy.txt", "The selections policy is short.")
			.put("Docs/order.txt", "Policy selections were made today.")
			.put("Docs/tokyo.txt", "東京市、京都市の地図")
			.put("Docs/metro.txt", "東京都庁の案内");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		const found = async (q: string) => (await r.search(q)).hits.map((h) => h.path).sort();
		expect(await found("policy selections")).toEqual(["Docs/order.txt", "Docs/policy.txt"]);
		expect(await found('"policy selections"')).toEqual(["Docs/order.txt"]);
		expect(await found("東京都")).toEqual(["Docs/metro.txt"]);
		expect((await r.search('"policy selections"')).hits[0]?.units[0]?.n).toBeGreaterThan(0);
	});

	it("finds a Japanese verb typed in its dictionary form in a file that has another form of it", async () => {
		const v = new Vault().put("Docs/aozora.txt", "心の光景を眺め返して見た").put("Docs/other.txt", "遠くを見る");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect((await r.search("眺める")).hits.map((h) => h.path)).toEqual(["Docs/aozora.txt"]);
		expect((await r.search("東京都")).hits).toEqual([]);
	});

	it("reads a Hebrew abbreviation's quote mark as part of the word, not a phrase", async () => {
		const v = new Vault().put("Docs/report.txt", 'הוגש הדו"ח השנתי').put("Docs/other.txt", "דו קיום");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect((await r.search('דו"ח')).hits.map((h) => h.path)).toEqual(["Docs/report.txt"]);
	});

	it("keeps a date or a time typed in parts together", async () => {
		const v = new Vault()
			.put("Docs/run.txt", "Run logged on 2020-06-20 at 00:22:03.")
			.put("Docs/spread.txt", "In 2020 we ran 20 times in month 06.");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect((await r.search("2020-06-20")).hits.map((h) => h.path)).toEqual(["Docs/run.txt"]);
		expect((await r.search("00:22:03")).hits.map((h) => h.path)).toEqual(["Docs/run.txt"]);
	});

	it("finds a file by its name typed with the extension", async () => {
		const v = new Vault()
			.put("Docs/CITATION.bib", "@misc{x, title={Walnut}}")
			.put("Docs/citation.txt", "A bible citation.");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		expect((await r.search("CITATION.bib")).hits.map((h) => h.path)).toEqual(["Docs/CITATION.bib"]);
		// No file of that extension: the words as usual.
		expect((await r.search("citation.zzz")).hits.map((h) => h.path)).toContain("Docs/citation.txt");
	});
});

describe("figures a query must hold as written", () => {
	it("include dates, times and a Korean case number", async () => {
		const { phrasesOf } = await import("../../src/files/worker/router");
		expect(phrasesOf("hearing 2020-06-20 at 00:22:03")).toEqual(["2020-06-20", "00:22:03"]);
		expect(phrasesOf("판결 2014다22789")).toEqual(["2014다22789"]);
	});
});

describe("doc router: either-or chips", () => {
	it("finds the files with any of a chip's words, beside the words typed", async () => {
		const v = new Vault()
			.put("Docs/a.txt", "the kitchen invoice")
			.put("Docs/b.txt", "the kitchen receipt")
			.put("Docs/c.txt", "the kitchen plan")
			.put("Docs/d.txt", "the bathroom receipt");
		const r = router(v);
		await r.diff(v.items(), true);
		await r.idle();
		const hits = (await r.search("kitchen ", { either: [["invoice", "receipt"]] })).hits;
		expect(hits.map((h) => h.path).sort()).toEqual(["Docs/a.txt", "Docs/b.txt"]);
		expect(hits.every((h) => h.matched === 2)).toBe(true);
	});
});

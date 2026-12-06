import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDocSegment, DocSegment, sectionsOf } from "../../src/files/engine/segment";
import { memoryPostings, readView } from "../../src/files/engine/source";
import { defaultRegistry } from "../../src/files/readers/registry";
import { opfsDir } from "../../src/files/worker/opfs";
import {
	type FileDir,
	postingFiles,
	postingsCheck,
	UnreadableFile,
	withoutPostingFiles,
	withPostingFiles,
} from "../../src/files/worker/postings-files";
import { DOC_INDEX_VERSION, DocRouter, type DocRouterDeps } from "../../src/files/worker/router";
import { type DocStore, memoryDocStore } from "../../src/files/worker/store";
import { corpus } from "./corpus";
import { asLayout3 } from "./layout3";
import { fakeOpfs } from "./opfs-fake";
import { memoryDir } from "./postings-file";

const pace = (): Promise<void> => Promise.resolve();

describe("postings files", () => {
	const seg = DocSegment.of(buildDocSegment(corpus(9, 20).files));
	const check = postingsCheck(seg.buffer);
	const bytes = readView(seg.postings, 0, seg.postings.byteLength);

	it("are read as written, and not as another segment's, nor cut short", async () => {
		const dir = memoryDir();
		const files = postingFiles(dir);
		await files.write(3, memoryPostings(bytes), check, pace);
		expect(await files.ids()).toEqual([3]);
		const src = await files.open(3, bytes.length, check);
		expect(src && readView(src, 0, bytes.length)).toEqual(bytes);
		expect(await files.open(3, bytes.length, check + 1)).toBeNull();
		expect(await files.open(3, bytes.length - 1, check)).toBeNull();
		expect(await files.open(4, bytes.length, check)).toBeNull();
		const file = dir.files.get("3.postings") as Uint8Array;
		dir.files.set("3.postings", file.subarray(0, file.length - 1));
		expect(await files.open(3, bytes.length, check)).toBeNull();
		// Only the handle still in use stays open.
		src?.close();
		expect(dir.held("3.postings")).toBe(false);
	});

	it("tell segments apart by their buffers", () => {
		const other = DocSegment.of(buildDocSegment(corpus(10, 20).files));
		expect(postingsCheck(other.buffer)).not.toBe(check);
		expect(postingsCheck(DocSegment.of(buildDocSegment(corpus(9, 20).files)).buffer)).toBe(check);
	});

	it("are refused as unreadable, and let go of, when their trailer cannot be read", async () => {
		const dir = memoryDir();
		const files = postingFiles(dir);
		await files.write(3, memoryPostings(bytes), check, pace);
		const open = dir.open.bind(dir);
		dir.open = async (name) => {
			const f = await open(name);
			return (
				f && {
					...f,
					size: f.size,
					read: () => {
						throw new DOMException("gone", "InvalidStateError");
					},
				}
			);
		};
		await expect(files.open(3, bytes.length, check)).rejects.toBeInstanceOf(UnreadableFile);
		expect(dir.held("3.postings")).toBe(false);
	});

	it("are removed when their commit fails, written whole or in part, and the stored index stays as it was", async () => {
		const db = memoryDocStore();
		const dir = memoryDir();
		const store = withPostingFiles(db, postingFiles(dir));
		const manifest = { version: DOC_INDEX_VERSION, segments: [7], dead: [[]], nextFile: 1, nextSegment: 8 };
		await store.commit({ manifest, putSegments: [[7, { head: seg.buffer, postings: seg.postings }]] });
		const commit = db.commit.bind(db);
		const next = { ...manifest, segments: [7, 8, 9], dead: [[], [], []], nextSegment: 10 };
		const put = (): Array<[number, { head: ArrayBuffer; postings: typeof seg.postings }]> => [
			[8, { head: seg.buffer, postings: seg.postings }],
			[9, { head: seg.buffer, postings: seg.postings }],
		];
		// The database refuses it once its files are written.
		db.commit = () => Promise.reject(new DOMException("The quota has been exceeded.", "QuotaExceededError"));
		await expect(store.commit({ manifest: next, putSegments: put() })).rejects.toThrow(/quota/);
		expect([...dir.files.keys()]).toEqual(["7.postings"]);
		// A file cannot be written: the one written before it goes too.
		db.commit = commit;
		const create = dir.create.bind(dir);
		dir.create = (name) => (name === "9.postings" ? Promise.reject(new Error("no room")) : create(name));
		await expect(store.commit({ manifest: next, putSegments: put() })).rejects.toThrow(/no room/);
		expect([...dir.files.keys()]).toEqual(["7.postings"]);
		expect(db.manifest?.segments).toEqual([7]);
		expect([...db.segments.keys()]).toEqual([7]);
	});

	it("are removed once nothing holds them, at the next removal", async () => {
		const dir = memoryDir();
		const files = postingFiles(dir);
		for (const id of [1, 2]) await files.write(id, memoryPostings(bytes), check, pace);
		const held = await files.open(1, bytes.length, check);
		await files.remove([1, 2]);
		expect(await files.ids()).toEqual([1]);
		held?.close();
		await files.remove([]);
		expect(await files.ids()).toEqual([]);
		await files.write(5, memoryPostings(bytes), check, pace);
		await files.clear();
		expect(await files.ids()).toEqual([]);
	});
});

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const vault = new Map<string, Uint8Array>([
	["Docs/walnut.txt", enc("The walnut orchard ledger for the kiosk, read by the kiosk keeper.")],
	["Docs/cobalt.md.txt", enc("Cobalt budget for Amber Studio, the second quarter.")],
	["Notes/moonbridge.csv", enc("name,city\nHazel,Atlas\nNebula,Moonbridge\n")],
	["Docs/东京.txt", enc("东京都的地图和京都的地图")],
]);
const itemsOf = (files: ReadonlyMap<string, Uint8Array>) =>
	[...files].map(([path, b], i) => ({ path, size: b.length, mtime: 1000 + i, url: `vault://${path}` }));
const queries = ["walnut kiosk", "amber", "hazel", "的", "地图", "orch", "moonbridge"];
const search = (r: DocRouter): string[] => queries.map((q) => JSON.stringify(r.query(q).hits));

/** A vault's index kept in memory, its postings in a folder of files; each router reads files from `files`. */
const setup = () => {
	const db = memoryDocStore();
	const dir = memoryDir();
	let files = new Map(vault);
	const reads = { n: 0 };
	const router = (over: Partial<DocRouterDeps> = {}, store: DocStore = withPostingFiles(db, postingFiles(dir))) =>
		new DocRouter({
			store,
			registry: defaultRegistry(),
			fetch: (url) => {
				reads.n++;
				return Promise.resolve((files.get(url.slice("vault://".length)) as Uint8Array).slice());
			},
			yieldNow: () => Promise.resolve(),
			...over,
		});
	const index = async (r: DocRouter): Promise<DocRouter> => {
		await r.diff(itemsOf(files), true);
		await r.idle();
		return r;
	};
	const change = (next: Map<string, Uint8Array>) => {
		files = next;
	};
	/** The postings files there, by segment id. */
	const onDisk = (): number[] => [...dir.files.keys()].map((n) => Number(n.split(".")[0])).sort((a, b) => a - b);
	return { db, dir, router, index, change, reads, onDisk, items: () => itemsOf(files) };
};

describe("a files index with its postings in files", () => {
	it("keeps them in a file per live segment, none in the database, and answers as one kept in memory", async () => {
		const inMemory = new DocRouter({
			store: memoryDocStore(),
			registry: defaultRegistry(),
			fetch: (url) => Promise.resolve((vault.get(url.slice("vault://".length)) as Uint8Array).slice()),
			yieldNow: () => Promise.resolve(),
		});
		await inMemory.diff(itemsOf(vault), true);
		await inMemory.idle();
		const t = setup();
		const r = await t.index(t.router());
		expect(search(r)).toEqual(search(inMemory));
		expect(t.db.postings.size).toBe(0);
		expect(t.onDisk()).toEqual([...(t.db.manifest?.segments ?? [])].sort((a, b) => a - b));
		// Read from the files: a query reads its lists there (once the bytes kept from the last are let go).
		r.engine.rest();
		const before = t.dir.reads;
		r.query("walnut");
		expect(t.dir.reads).toBeGreaterThan(before);
		// A new window reads them from the files, and the same answers come.
		r.stop();
		const again = t.router();
		await again.open();
		expect(search(again)).toEqual(search(inMemory));
		expect(t.reads.n).toBe(vault.size);
	});

	it("writes and flushes a segment's file before the commit that names it, and removes merged ones after", async () => {
		const t = setup();
		const commit = t.db.commit.bind(t.db);
		t.db.commit = (c) => {
			t.dir.log.push(`commit ${(c.putSegments ?? []).map(([id]) => id).join(",")}`);
			return commit(c);
		};
		await t.index(t.router());
		const steps = t.dir.log;
		for (const [i, step] of steps.entries()) {
			const put = /^commit (.+)/.exec(step)?.[1];
			if (!put) continue;
			for (const id of put.split(",")) {
				const flushed = steps.indexOf(`flush ${id}.postings`);
				expect(flushed, step).toBeGreaterThanOrEqual(0);
				expect(flushed).toBeLessThan(i);
			}
		}
		for (const [i, step] of steps.entries()) {
			const gone = /^remove (\d+)/.exec(step)?.[1];
			if (!gone) continue;
			// The commit that dropped it came before.
			const last = steps.slice(0, i).findLastIndex((s) => s.startsWith("commit"));
			expect(last).toBeGreaterThanOrEqual(0);
		}
		expect(steps.some((s) => s.startsWith("remove"))).toBe(true);
	});

	it("leaves out a segment whose file is missing or cut short and reads its files again, the others kept", async () => {
		const t = setup();
		const first = await t.index(t.router());
		const path = "Docs/hazelnut.txt";
		t.change(new Map([...vault, [path, enc("The hazelnut grove beside the walnut orchard.")]]));
		await first.changed(t.items().filter((i) => i.path === path));
		await first.idle();
		const answers = search(first);
		first.stop();
		for (const cut of [true, false]) {
			const manifest = t.db.manifest as { segments: number[] };
			const small = manifest.segments.find((id) => sectionsOf(t.db.segments.get(id) as ArrayBuffer).files === 1);
			const name = `${small}.postings`;
			const bytes = t.dir.files.get(name) as Uint8Array;
			if (cut) t.dir.files.set(name, bytes.subarray(0, bytes.length - 3));
			else t.dir.files.delete(name);
			t.reads.n = 0;
			const r = t.router();
			await r.open();
			await r.diff(t.items(), true);
			await r.idle();
			expect(t.reads.n).toBe(1);
			expect(search(r)).toEqual(answers);
			expect(t.onDisk()).toEqual([...(t.db.manifest?.segments ?? [])].sort((a, b) => a - b));
			r.stop();
		}
	});

	it("leaves out a segment cut short in the database and reads its files again, the others kept", async () => {
		const t = setup();
		const first = await t.index(t.router());
		const path = "Docs/hazelnut.txt";
		t.change(new Map([...vault, [path, enc("The hazelnut grove beside the walnut orchard.")]]));
		await first.changed(t.items().filter((i) => i.path === path));
		await first.idle();
		const answers = search(first);
		first.stop();
		const manifest = t.db.manifest as { segments: number[] };
		const small = manifest.segments.find(
			(id) => sectionsOf(t.db.segments.get(id) as ArrayBuffer).files === 1,
		) as number;
		const buf = t.db.segments.get(small) as ArrayBuffer;
		t.db.segments.set(small, buf.slice(0, buf.byteLength >> 1));
		t.reads.n = 0;
		const r = t.router();
		await r.open();
		await r.diff(t.items(), true);
		await r.idle();
		expect(t.reads.n).toBe(1);
		expect(search(r)).toEqual(answers);
		expect(t.onDisk()).toEqual([...(t.db.manifest?.segments ?? [])].sort((a, b) => a - b));
	});

	it("keeps answering in a second window while the writer merges, and removes the merged files once it lets go", async () => {
		const t = setup();
		const writer = await t.index(t.router({ batchFiles: 1 }));
		const answers = search(writer);
		const reader = t.router({ writer: false });
		await reader.open();
		const held = t.onDisk();
		// New files and a change: the writer merges, and cannot remove the files the reader holds.
		const next = new Map(vault);
		for (let i = 0; i < 6; i++) next.set(`Docs/pine${i}.txt`, enc(`Pine cone count ${i} for the orchard.`));
		next.set("Docs/cobalt.md.txt", enc("Cobalt budget for Amber Studio, the third quarter."));
		t.change(next);
		await writer.diff(t.items(), true);
		await writer.idle();
		const live = [...(t.db.manifest?.segments ?? [])];
		expect(live.some((id) => held.includes(id))).toBe(false);
		expect(t.onDisk()).toEqual(expect.arrayContaining(held));
		expect(search(reader)).toEqual(answers);
		expect(writer.query("pine").hits.length).toBe(6);
		// The reader closes: its files go at the writer's next removal.
		reader.stop();
		next.set("Docs/pine0.txt", enc("Pine needles."));
		await writer.changed(t.items().filter((i) => i.path === "Docs/pine0.txt"));
		await writer.idle();
		expect(t.onDisk()).toEqual([...(t.db.manifest?.segments ?? [])].sort((a, b) => a - b));
	});

	it("lets go of every file it opened when the open fails after them", async () => {
		const t = setup();
		(await t.index(t.router())).stop();
		const dir = { ...t.dir, names: () => Promise.reject(new Error("no list")) };
		await expect(withPostingFiles(t.db, postingFiles(dir)).open()).rejects.toThrow(/no list/);
		for (const id of t.onDisk()) expect(t.dir.held(`${id}.postings`)).toBe(false);
	});

	it("lets go of the files of a commit that lands after the window let go of its index", async () => {
		const t = setup();
		const r = t.router();
		const commit = t.db.commit.bind(t.db);
		const put: number[] = [];
		t.db.commit = (c) => {
			if (!put.length && c.putSegments?.length) {
				put.push(...c.putSegments.map(([id]) => id));
				r.stop();
			}
			return commit(c);
		};
		await r.diff(t.items(), true);
		await r.idle();
		for (let i = 0; i < 20; i++) await new Promise((res) => setTimeout(res, 0));
		expect(put.length).toBeGreaterThan(0);
		for (const id of put) expect(t.dir.held(`${id}.postings`)).toBe(false);
	});

	it("commits nothing once the window let go of its index, so the stored index keeps its segments", async () => {
		const t = setup();
		const r = await t.index(t.router());
		const path = "Docs/pine.txt";
		t.change(new Map([...vault, [path, enc("Pine cone count for the orchard.")]]));
		const answers = search(await t.index(t.router({}, memoryDocStore())));
		const commit = t.db.commit.bind(t.db);
		let stopped = false;
		t.db.commit = (c) => {
			if (!stopped && c.putSegments?.length) {
				stopped = true;
				r.stop();
			}
			return commit(c);
		};
		await r.changed(t.items().filter((i) => i.path === path));
		for (let i = 0; i < 20; i++) await new Promise((res) => setTimeout(res, 0));
		expect(stopped).toBe(true);
		t.db.commit = commit;
		t.reads.n = 0;
		const again = await t.index(t.router());
		expect(t.reads.n).toBeLessThanOrEqual(1);
		expect(search(again)).toEqual(answers);
		expect(again.query("pine").hits.map((h) => h.path)).toEqual([path]);
	});

	/** Opens of the database, the first `stale` of them as a window opening as the writer changes it: a segment named whose file is gone. */
	const staleOpens = (db: ReturnType<typeof memoryDocStore>, stale: number) => {
		const open = db.open.bind(db);
		const opens = { n: 0 };
		db.open = async () => {
			const o = await open();
			if (opens.n++ < stale && o.manifest) {
				const ghost = 900 + opens.n;
				const [first] = o.manifest.segments;
				o.manifest.segments = [ghost, ...o.manifest.segments];
				o.manifest.dead = [[], ...o.manifest.dead];
				o.manifest.updatedAt = opens.n;
				o.segments.set(ghost, { ...(o.segments.get(first as number) as never) });
			}
			return o;
		};
		return opens;
	};

	it("opens again in a second window while the index it opened has changed under it, and sees every segment", async () => {
		const t = setup();
		const answers = search(await t.index(t.router()));
		const opens = staleOpens(t.db, 2);
		const reader = t.router({ writer: false });
		await reader.open();
		expect(opens.n).toBe(3);
		expect(search(reader)).toEqual(answers);
	});

	it("opens once more, not twice, when a file is gone and the index has not changed", async () => {
		const t = setup();
		const answers = search(await t.index(t.router()));
		const open = t.db.open.bind(t.db);
		let opens = 0;
		t.db.open = () => {
			opens++;
			return open();
		};
		const name = `${t.db.manifest?.segments[0]}.postings`;
		t.dir.files.delete(name);
		await t.router({ writer: false }).open();
		expect(opens).toBe(2);
		opens = 0;
		const r = await t.index(t.router());
		expect(opens).toBe(2);
		expect(search(r)).toEqual(answers);
	});

	it("moves an index of version 7 killed between a file flushed and its commit, nothing read again", async () => {
		const t = setup();
		const inMemory = t.router({}, t.db);
		await t.index(inMemory);
		const answers = search(inMemory);
		inMemory.stop();
		for (const [id, head] of t.db.segments) {
			t.db.segments.set(id, asLayout3(DocSegment.of({ head, postings: t.db.postings.get(id) as Uint8Array })));
			t.db.postings.delete(id);
		}
		(t.db.manifest as { version: number }).version = 7;
		// The first segment's file is written and flushed, and the window is killed before its commit lands
		// (its commits never do).
		const dying = withPostingFiles({ ...t.db, commit: () => new Promise(() => {}) }, postingFiles(t.dir));
		void t.router({ chunk: 100 }, dying).open();
		const flushed = () => t.dir.log.some((l) => l.startsWith("flush"));
		for (let i = 0; i < 10_000 && !flushed(); i++) await Promise.resolve();
		expect(flushed()).toBe(true);
		t.dir.kill();
		t.reads.n = 0;
		const r = await t.index(t.router({ chunk: 100 }));
		expect(t.reads.n).toBe(0);
		expect(search(r)).toEqual(answers);
		expect(t.onDisk()).toEqual([...(t.db.manifest?.segments ?? [])].sort((a, b) => a - b));
	});

	it("removes files no segment names at open, in the writer only", async () => {
		const t = setup();
		const r = await t.index(t.router());
		r.stop();
		const stray = Math.max(...t.onDisk()) + 10;
		t.dir.files.set(`${stray}.postings`, new Uint8Array(32));
		const reader = t.router({ writer: false });
		await reader.open();
		expect(t.onDisk()).toContain(stray);
		reader.stop();
		const writer = t.router();
		await writer.open();
		expect(t.onDisk()).not.toContain(stray);
		// Ids go on past it: no file is written over.
		await writer.changed([{ path: "Docs/new.txt", size: 3, mtime: 5, url: "vault://Docs/walnut.txt" }]);
		await writer.idle();
		expect(Math.max(...(t.db.manifest?.segments ?? []))).toBeGreaterThan(stray);
	});

	it("leaves an index it cannot read to the writer to clear: a second window clears nothing", async () => {
		const t = setup();
		(await t.index(t.router())).stop();
		(t.db.manifest as { version: number }).version = 5;
		const files = t.onDisk();
		const segments = [...t.db.segments.keys()];
		const reader = t.router({ writer: false });
		await reader.open();
		expect(reader.query("walnut").hits).toEqual([]);
		expect(t.onDisk()).toEqual(files);
		expect([...t.db.segments.keys()]).toEqual(segments);
		expect(t.db.files.size).toBe(vault.size);
		reader.stop();
		await t.router().open();
		expect(t.onDisk()).toEqual([]);
		expect(t.db.segments.size).toBe(0);
	});

	it("is not opened in a window that cannot read files, which would drop every segment and read every file again", async () => {
		const t = setup();
		(await t.index(t.router())).stop();
		const files = t.onDisk();
		const segments = [...t.db.segments.keys()];
		t.reads.n = 0;
		await expect(t.router({}, withoutPostingFiles(t.db)).open()).rejects.toThrow(/postings in files/);
		expect(t.onDisk()).toEqual(files);
		expect([...t.db.segments.keys()]).toEqual(segments);
		expect(t.reads.n).toBe(0);
		// An index kept whole in the database opens there as before.
		const inDb = setup();
		await inDb.index(inDb.router({}, inDb.db));
		const answers = search(await inDb.index(inDb.router({}, withoutPostingFiles(inDb.db))));
		expect(answers).toEqual(search(await inDb.index(inDb.router({}, inDb.db))));
		expect(answers.some((a) => a !== "[]")).toBe(true);
	});

	it("opens there as a last resort, its segments kept in files left out and their files read again", async () => {
		const t = setup();
		const answers = search(await t.index(t.router()));
		const rows = t.db.files.size;
		t.reads.n = 0;
		const r = await t.index(t.router({}, withoutPostingFiles(t.db, { lastResort: true })));
		expect(t.reads.n).toBe(vault.size);
		expect(t.db.files.size).toBe(rows);
		// Kept in the database now, as this window can keep them.
		expect([...t.db.postings.keys()].sort()).toEqual([...(t.db.manifest?.segments ?? [])].sort());
		expect(search(r)).toEqual(answers);
	});

	it("removes them when the index is cleared, and numbers segments on from before", async () => {
		const t = setup();
		const r = await t.index(t.router());
		const before = Math.max(...(t.db.manifest?.segments ?? []));
		await r.clear();
		expect(t.onDisk()).toEqual([]);
		await t.index(r);
		expect(Math.min(...(t.db.manifest?.segments ?? []))).toBeGreaterThan(before);
	});

	it("moves an index of version 7 into files at open, nothing read again", async () => {
		const t = setup();
		const inMemory = t.router({}, t.db);
		await t.index(inMemory);
		const answers = search(inMemory);
		inMemory.stop();
		for (const [id, head] of t.db.segments) {
			const seg = DocSegment.of({ head, postings: t.db.postings.get(id) as Uint8Array });
			t.db.segments.set(id, asLayout3(seg));
			t.db.postings.delete(id);
		}
		(t.db.manifest as { version: number }).version = 7;
		t.reads.n = 0;
		const r = t.router({ chunk: 100 });
		await r.open();
		await r.diff(t.items(), true);
		await r.idle();
		expect(t.reads.n).toBe(0);
		expect(t.db.manifest?.version).toBe(DOC_INDEX_VERSION);
		expect(t.db.postings.size).toBe(0);
		expect(t.onDisk()).toEqual([...(t.db.manifest?.segments ?? [])].sort((a, b) => a - b));
		expect(search(r)).toEqual(answers);
	});
});

describe("a files index with its postings in the origin's private file system", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	/** An index built on the file system, its writer stopped; `store()` is the store a new window opens. */
	const built = async () => {
		const fs = fakeOpfs();
		fs.install();
		const dir = (await opfsDir("vault")) as FileDir;
		const t = setup();
		const store = () => withPostingFiles(t.db, postingFiles(dir));
		const first = await t.index(t.router({}, store()));
		const answers = search(first);
		first.stop();
		const live = [...(t.db.manifest?.segments ?? [])];
		return { fs, t, store, answers, live, name: `${live[0]}.postings` };
	};

	it("never drops a segment whose file a handle that writes it holds: it tries again, then does not open", async () => {
		const { fs, t, store, answers, live, name } = await built();
		const file = fs.file("jet-docs/vault", name);
		if (!file) throw new Error("no file");
		// Held by a handle that writes it.
		file.writer = true;
		await expect(t.router({}, store()).open()).rejects.toThrow(/cannot be opened/);
		expect(t.db.manifest?.segments).toEqual(live);
		expect([...t.db.segments.keys()]).toEqual(expect.arrayContaining(live));
		expect(fs.names("jet-docs/vault")).toContain(name);
		expect(fs.counts.closed).toBe(fs.counts.opened);
		// Let go: the next window opens it whole, nothing read again.
		file.writer = false;
		t.reads.n = 0;
		const again = await t.index(t.router({}, store()));
		expect(t.reads.n).toBe(0);
		expect(search(again)).toEqual(answers);
	});

	it("leaves out a segment whose file is there but cannot be read, with no wait, and reads its files again", async () => {
		const { fs, t, answers, live } = await built();
		const dir = (await opfsDir("vault")) as FileDir;
		const filesIn = (id: number): number => sectionsOf(t.db.segments.get(id) as ArrayBuffer).files;
		const lost = live.reduce((a, b) => (filesIn(b) > filesIn(a) ? b : a));
		const name = `${lost}.postings`;
		// Damaged storage: the file is refused, or its trailer cannot be read.
		const damaged: FileDir = {
			...dir,
			open: (n) => (n === name ? Promise.reject(new DOMException("damaged", "NotReadableError")) : dir.open(n)),
		};
		const opens = { n: 0 };
		const open = t.db.open.bind(t.db);
		t.db.open = () => (opens.n++, open());
		t.reads.n = 0;
		const r = await t.index(t.router({}, withPostingFiles(t.db, postingFiles(damaged))));
		// Opened once more, as for a file missing (the index may have changed under it), not tried till it fails.
		expect(opens.n).toBe(2);
		expect(t.reads.n).toBeGreaterThan(0);
		expect(search(r)).toEqual(answers);
		expect(t.db.manifest?.segments).not.toContain(lost);
		r.stop();
		expect(fs.counts.closed).toBe(fs.counts.opened);
	});

	it("does not open, dropping nothing, when every file is refused or its trailer cannot be read", async () => {
		const { fs, t, store, answers, live } = await built();
		const dir = (await opfsDir("vault")) as FileDir;
		// A failure that passes refuses every file at once: not taken for damaged files, the open is tried again.
		const refused: FileDir = { ...dir, open: () => Promise.reject(new DOMException("busy", "UnknownError")) };
		t.reads.n = 0;
		await expect(t.router({}, withPostingFiles(t.db, postingFiles(refused))).open()).rejects.toThrow(
			/cannot be opened/,
		);
		fs.fail.add("read");
		await expect(t.router({}, store()).open()).rejects.toThrow(/cannot be opened/);
		expect(t.db.manifest?.segments).toEqual(live);
		expect([...t.db.segments.keys()]).toEqual(expect.arrayContaining(live));
		expect(t.reads.n).toBe(0);
		expect(fs.counts.closed).toBe(fs.counts.opened);
		// The failure passed: the next window opens it whole, nothing read again.
		fs.fail.delete("read");
		const again = await t.index(t.router({}, store()));
		expect(t.reads.n).toBe(0);
		expect(search(again)).toEqual(answers);
	});

	it("does not open, dropping nothing, when every file but one missing is refused", async () => {
		const { t, store, answers, live, name } = await built();
		expect(live.length).toBeGreaterThan(1);
		const dir = (await opfsDir("vault")) as FileDir;
		// One file is gone; the others are refused by a failure that passes, not taken for damaged files.
		const refused: FileDir = {
			...dir,
			open: (n) =>
				n === name ? Promise.resolve(null) : Promise.reject(new DOMException("busy", "UnknownError")),
		};
		t.reads.n = 0;
		await expect(t.router({}, withPostingFiles(t.db, postingFiles(refused))).open()).rejects.toThrow(
			/cannot be opened/,
		);
		expect(t.db.manifest?.segments).toEqual(live);
		expect(t.reads.n).toBe(0);
		const again = await t.index(t.router({}, store()));
		expect(t.reads.n).toBe(0);
		expect(search(again)).toEqual(answers);
	});

	it("opens as a last resort when every file and the folder's list are refused, those segments left out and their files read again", async () => {
		const { t, answers, live } = await built();
		const dir = (await opfsDir("vault")) as FileDir;
		const refuse = () => Promise.reject(new DOMException("broken", "UnknownError"));
		const refused: FileDir = { ...dir, open: refuse, names: refuse };
		t.reads.n = 0;
		const r = await t.index(t.router({}, withPostingFiles(t.db, postingFiles(refused), { lastResort: true })));
		expect(t.reads.n).toBe(vault.size);
		expect(t.db.manifest?.segments.some((id) => live.includes(id))).toBe(false);
		expect(search(r)).toEqual(answers);
	});

	it("opens as a last resort when a file stays held by a handle that writes it, its segment left out after its tries", async () => {
		const { fs, t, store, answers, live } = await built();
		const filesIn = (id: number): number => sectionsOf(t.db.segments.get(id) as ArrayBuffer).files;
		const lost = live.reduce((a, b) => (filesIn(b) > filesIn(a) ? b : a));
		const file = fs.file("jet-docs/vault", `${lost}.postings`);
		if (!file) throw new Error("no file");
		file.writer = true;
		await expect(t.router({}, store()).open()).rejects.toThrow(/cannot be opened/);
		const opens = { n: 0 };
		const open = t.db.open.bind(t.db);
		t.db.open = () => (opens.n++, open());
		t.reads.n = 0;
		const dir = (await opfsDir("vault")) as FileDir;
		const r = await t.index(t.router({}, withPostingFiles(t.db, postingFiles(dir), { lastResort: true })));
		expect(opens.n).toBe(3);
		expect(t.reads.n).toBeGreaterThan(0);
		expect(t.db.manifest?.segments).not.toContain(lost);
		expect(search(r)).toEqual(answers);
	});

	it("opens a file let go of between two tries, nothing read again", async () => {
		const { fs, t, store, answers, name } = await built();
		const file = fs.file("jet-docs/vault", name);
		if (!file) throw new Error("no file");
		file.writer = true;
		const open = t.db.open.bind(t.db);
		let opens = 0;
		t.db.open = () => {
			if (++opens === 2) file.writer = false;
			return open();
		};
		t.reads.n = 0;
		const r = await t.index(t.router({}, store()));
		expect(opens).toBe(2);
		expect(t.reads.n).toBe(0);
		expect(search(r)).toEqual(answers);
	});
});

/**
 * Crash safety of the files index: the doc worker is killed (as kill -9 would: no more writes, nothing
 * in memory survives) at 100 random points of a build with changes, deletes and renames; the vault keeps
 * changing while it is down; a new worker opens the same IndexedDB, catches up and finishes. Every
 * time: one row per file, every file indexed once (no duplicate, none missing), the index readable. It runs
 * twice: files read by the router one at a time, and by an extraction pool of three (several in flight).
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { DocSegment } from "../../src/files/engine/segment";
import { defaultRegistry } from "../../src/files/readers/registry";
import type { DocItem } from "../../src/files/worker/protocol";
import { inProcessWorker } from "../../src/files/pool/local";
import { ExtractionPool } from "../../src/files/pool/pool";
import { DocRouter } from "../../src/files/worker/router";
import { type FileDir, postingFiles, withPostingFiles } from "../../src/files/worker/postings-files";
import { type DocStore, idbDocStore } from "../../src/files/worker/store";
import { memoryDir } from "./postings-file";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const rng = (seed: number) => () => {
	seed |= 0;
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Vault = Map<string, { bytes: Uint8Array; mtime: number }>;
const EXT = ["txt", "json", "csv", "ts", "canvas", "log"];
let clock = 1;
/** A word only file `i` has: letters only (a digit would split it into parts other files share). */
const word = (i: number): string => {
	// Two edits apart from every other file's word, so a typo of one never finds another.
	const a = String.fromCharCode(97 + Math.floor(i / 26));
	const b = String.fromCharCode(97 + (i % 26));
	return `uniq${a}${a}${b}${b}`;
};
const content = (ext: string, word: string, i: number): string =>
	ext === "json"
		? JSON.stringify({ note: `${word} shared words ${i}` })
		: ext === "canvas"
			? JSON.stringify({ nodes: [{ type: "text", text: `${word} shared words` }] })
			: ext === "csv"
				? `col\n${word} shared\n`
				: `${word} shared words for file ${i}\n${"filler text ".repeat(40 + (i % 7) * 30)}`;
const makeVault = (): Vault => {
	const v: Vault = new Map();
	for (let i = 0; i < 30; i++) {
		const ext = EXT[i % EXT.length] as string;
		v.set(`F${i % 3}/file ${i}.${ext}`, { bytes: enc(content(ext, word(i), i)), mtime: clock++ });
	}
	return v;
};
const items = (v: Vault): DocItem[] =>
	[...v].map(([path, f]) => ({ path, size: f.bytes.length, mtime: f.mtime, url: `vault://${path}` }));
const itemOf = (v: Vault, path: string): DocItem => items(v).find((i) => i.path === path) as DocItem;

/**
 * A store that dies at its `killAt`-th operation: before it (nothing written) or after it (written). With
 * a folder of postings files, each file created, opened or removed, and each write to a file and its
 * flush, is an operation too, and a death drops the window's open files (a file being written stays as
 * far as it got, cut short).
 */
const killable = (inner: DocStore, killAt: number, after: boolean, dir: ReturnType<typeof memoryDir> | null) => {
	let ops = 0;
	let dead = false;
	/** Whether the death came at a write to a file or its flush (a file left cut short). */
	let inWrite = false;
	let onDeath: () => void = () => {};
	const died = new Promise<void>(
		(res) =>
			(onDeath = () => {
				dir?.kill();
				res();
			}),
	);
	const hang = new Promise<never>(() => {});
	const wrap =
		<A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
		async (...a: A): Promise<R> => {
			if (dead) return hang;
			ops++;
			if (ops === killAt) {
				if (after) await fn(...a);
				dead = true;
				onDeath();
				return hang;
			}
			return fn(...a);
		};
	const killed: DocStore = {
		kind: inner.kind,
		open: wrap(inner.open),
		commit: wrap(inner.commit),
		putFiles: wrap(inner.putFiles),
		deleteSegments: wrap(inner.deleteSegments),
		readText: wrap(inner.readText),
		clear: wrap(inner.clear),
		close: () => inner.close(),
	};
	/** A write or flush of a file, an operation done at once (no promise). */
	const step =
		<A extends unknown[]>(fn: (...a: A) => void) =>
		(...a: A): void => {
			if (dead) return;
			ops++;
			if (ops === killAt) {
				if (after) fn(...a);
				dead = true;
				inWrite = true;
				onDeath();
				return;
			}
			fn(...a);
		};
	const create = dir && wrap(dir.create);
	const files: FileDir | null = dir &&
		create && {
			names: wrap(dir.names),
			async create(name) {
				const f = await create(name);
				return { write: step(f.write), flush: step(f.flush), close: f.close };
			},
			open: wrap(dir.open),
			remove: wrap(dir.remove),
		};
	const store = files ? withPostingFiles(killed, postingFiles(files)) : killed;
	return { store, died, ops: () => ops, dead: () => dead, inWrite: () => inWrite };
};

/** How files are read: by the router itself (one at a time), or by an extraction pool of three. */
type Mode = "router" | "pool";
let mode: Mode = "router";

const routerOn = (store: DocStore, v: Vault, dead: () => boolean = () => false): DocRouter => {
	const reg = defaultRegistry();
	const bytes = (url: string): Promise<Uint8Array> => {
		if (dead()) return new Promise(() => {});
		const f = v.get(url.slice("vault://".length));
		return f ? Promise.resolve(f.bytes.slice()) : Promise.reject(new Error("gone"));
	};
	const fetch = async (url: string): Promise<Response> =>
		new Response((await bytes(url)) as BlobPart, { status: 200 });
	return new DocRouter({
		store,
		registry: reg,
		...(mode === "pool"
			? { pool: new ExtractionPool({ spawn: () => inProcessWorker(reg.readers, fetch), size: 3 }) }
			: { fetch: bytes }),
		yieldNow: () => Promise.resolve(),
		batchFiles: 4,
		chunk: 200,
	});
};

/** A session: the first catch-up, then edits, a delete, a rename and a new file, each told to the worker. */
const session = async (r: DocRouter, v: Vault, stopWhen: Promise<void>): Promise<void> => {
	const steps: Array<() => Promise<void>> = [
		() => r.diff(items(v), true),
		() => r.idle(),
		async () => {
			v.set("F0/file 0.txt", { bytes: enc(content("txt", "editedzero", 0)), mtime: clock++ });
			await r.changed([itemOf(v, "F0/file 0.txt")]);
		},
		async () => {
			v.delete("F1/file 4.canvas");
			await r.deleted(["F1/file 4.canvas"]);
		},
		async () => {
			const f = v.get("F2/file 5.log");
			if (!f) return;
			v.delete("F2/file 5.log");
			v.set("F2/moved 5.log", { ...f, mtime: clock++ });
			await r.renamed("F2/file 5.log", itemOf(v, "F2/moved 5.log"));
		},
		async () => {
			v.set("F0/new 99.txt", { bytes: enc(content("txt", word(99), 99)), mtime: clock++ });
			await r.changed([itemOf(v, "F0/new 99.txt")]);
		},
		() => r.idle(),
	];
	for (const s of steps) {
		const stopped = await Promise.race([s().then(() => false), stopWhen.then(() => true)]);
		if (stopped) return;
	}
};

/** The store a window opens: the database, with its postings in `dir` when there is one. */
const storeOn = (factory: IDBFactory, dir: ReturnType<typeof memoryDir> | null): DocStore =>
	dir ? withPostingFiles(idbDocStore("chaos", factory), postingFiles(dir)) : idbDocStore("chaos", factory);

/** Every segment the database names is opened with its postings (none left out for a missing or partial file). */
const expectWhole = async (factory: IDBFactory, dir: ReturnType<typeof memoryDir> | null): Promise<void> => {
	const { manifest } = await idbDocStore("chaos", factory).open();
	const r = new DocRouter({
		store: storeOn(factory, dir),
		registry: defaultRegistry(),
		writer: false,
		fetch: () => Promise.reject(new Error("no reads")),
		yieldNow: () => Promise.resolve(),
	});
	await r.open();
	expect(r.stats().segments).toBe(manifest?.segments.length ?? 0);
	r.stop();
};

/** What must hold after any crash and catch-up. */
const check = async (factory: IDBFactory, v: Vault, dir: ReturnType<typeof memoryDir> | null): Promise<void> => {
	const r = routerOn(storeOn(factory, dir), v);
	await r.open();
	// No postings file left over.
	const { manifest } = await idbDocStore("chaos", factory).open();
	await expectWhole(factory, dir);
	if (dir)
		expect([...dir.files.keys()].sort()).toEqual((manifest?.segments ?? []).map((id) => `${id}.postings`).sort());
	const rows = r.files;
	expect(rows.map((x) => x.path).sort()).toEqual([...v.keys()].sort());
	expect(new Set(rows.map((x) => x.id)).size).toBe(rows.length);
	for (const row of rows) expect(row.state, row.path).toBe("indexed");
	// Each file once in the index: no live copy twice, none missing.
	const state = r.engine.save();
	const live = new Map<number, number>();
	state.segments.forEach(({ head, postings }, i) => {
		const seg = new DocSegment(head, postings);
		const dead = new Set(state.dead[i]);
		for (let f = 0; f < seg.fileCount; f++) {
			const id = seg.fileId[f] as number;
			if (!dead.has(id)) live.set(id, (live.get(id) ?? 0) + 1);
		}
	});
	for (const row of rows) expect(live.get(row.id), row.path).toBe(1);
	expect(live.size).toBe(rows.length);
	for (const row of rows) {
		const w = /uniq[a-z]{4}|editedzero/.exec(new TextDecoder().decode(v.get(row.path)?.bytes))?.[0] as string;
		expect(
			r.query(w).hits.map((h) => h.path),
			w,
		).toEqual([row.path]);
	}
};

describe.each([
	["router", "IndexedDB"],
	["pool", "IndexedDB"],
	["router", "files"],
] as const)("files index crash safety, files read by the %s, postings in %s", (m, where) => {
	it("loses or duplicates nothing when killed at 100 random points", async () => {
		mode = m;
		const folder = () => (where === "files" ? memoryDir() : null);
		// A full run's store operations, to pick the points from.
		const probeFactory = new IDBFactory();
		const probe = killable(idbDocStore("chaos", probeFactory), Number.POSITIVE_INFINITY, false, folder());
		const pv = makeVault();
		await session(routerOn(probe.store, pv), pv, new Promise(() => {}));
		const total = probe.ops();
		expect(total).toBeGreaterThan(30);
		if (process.env.JET_CHAOS_LOG) console.log(`store operations in a full run: ${total}`);
		const r = rng(2026);
		const points: string[] = [];
		let kills = 0;
		let cut = 0;
		for (let k = 0; k < 100; k++) {
			const at = 1 + Math.floor(r() * total);
			const after = r() < 0.5;
			points.push(`${at}${after ? "+" : "-"}`);
			const factory = new IDBFactory();
			const dir = folder();
			const v = makeVault();
			const ks = killable(idbDocStore("chaos", factory), at, after, dir);
			await session(routerOn(ks.store, v, ks.dead), v, ks.died);
			if (ks.dead()) kills++;
			if (ks.inWrite()) cut++;
			// Just after the crash, every segment the database names has its postings, whole.
			await expectWhole(factory, dir);
			// Down: the vault changes while nothing listens.
			v.set("F1/file 7.ts", { bytes: enc(content("ts", word(77), 77)), mtime: clock++ });
			v.set("F2/offline 50.txt", { bytes: enc(content("txt", word(50), 50)), mtime: clock++ });
			v.delete("F2/file 8.json");
			// Up again: open the same database, catch up, finish.
			const next = routerOn(storeOn(factory, dir), v);
			await next.diff(items(v), true);
			await next.idle();
			await check(factory, v, dir);
		}
		expect(points).toHaveLength(100);
		// Every point is inside a run (a run that never reached its point would prove nothing). With a pool
		// the order of reads, and so the count of store operations, varies a little from run to run.
		expect(kills).toBeGreaterThanOrEqual(m === "pool" ? 95 : 100);
		// With files, some deaths leave a file cut short in the middle of its writes.
		if (where === "files") expect(cut).toBeGreaterThan(0);
	}, 120_000);
});

/**
 * Where the files index lives: its own IndexedDB database per vault (`jet-docs/<vaultId>`), outside
 * the vault and apart from the notes index, so a notes rebuild never touches it.
 *
 *   files      one row per file: path, stat, state, reason, attempts, signature (the durable job table)
 *   segments   the index segments' buffers, by id
 *   postings   their postings, by id, where there are no postings files (see `postings-files.ts`)
 *   manifest   the live segments in order, their dead files, the next ids, the index version
 *   text       each file's unit text, deflated, in chunks keyed `fileId:chunk` (excerpts, rebuilds)
 *   vectors    block vectors by meaning, one record per group of files (only while it is on)
 *
 * A commit writes its segment, the manifest, the file rows and their text in one transaction: a crash
 * leaves the old state or the new one, never a mix. With postings files, a commit's segments' files are
 * written and flushed first, and those of the segments it removes are removed after. Segments (and
 * postings files) the manifest does not name are removed at open.
 */

import { memoryPostings, type PostingSource, readView } from "../engine/source";
import type { VectorRecord } from "../meaning/plane";

/** What a file is in the job table. */
export type FileState = "queued" | "reading" | "indexed" | "failed" | "skipped";

export type FileRow = {
	/** Never reused: segments hold it, not the path. */
	id: number;
	path: string;
	size: number;
	mtime: number;
	state: FileState;
	/** Why it failed or was skipped (a reader error code, "size", "crashed", "no-reader"…). */
	reason?: string;
	/** Reads started; a read that never finished counts (a file that crashes the reader is not retried for ever). */
	attempts: number;
	/** What its index entry was made from: size, mtime and the reader's id and version. */
	signature: string;
	/** The kind code of its reader. */
	kind: number;
	/** When its last read started. */
	startedAt?: number;
	/** The write-ahead marker: handed to the extraction pool and not answered yet. */
	inflight?: boolean;
	/** A crash suspect: read alone, so a second crash is its own. */
	solo?: boolean;
	/** The user's Retry: the next read gets the longer time budget. */
	retry?: boolean;
	/** The user's Index anyway: no size limit for this file. */
	anyway?: boolean;
	/** Pages (units) in the file, for "page 37 of 214". */
	pages?: number;
	/** The first unit number of each stored text chunk. */
	chunks?: number[];
	/** Pages (units) only OCR can read, as the reader marked them (a picture is unit 1); and those OCR has done. */
	ocr?: number[];
	ocrDone?: number[];
	/** What read the done pages (OCR's version and models): another reading lists them again. */
	ocrSig?: string;
	/** When its text was last committed (ms since 1970): Explain's "Last read". */
	readTime?: number;
	/** A file with such pages: the reader's properties, kept so it can be indexed again with its OCR text. */
	meta?: { title?: string; author?: string; subject?: string; keywords?: string };
};

export type Manifest = {
	version: number;
	/** Live segment ids, in engine order, and each one's dead file ids. */
	segments: number[];
	dead: number[][];
	nextFile: number;
	nextSegment: number;
	/** When this index last changed (ms since 1970), for the settings' "Updated". */
	updatedAt?: number;
	/**
	 * Its segments are being rewritten in this version's layout from the one before: some may still be in
	 * that one. Stored with this version, so an older plugin starts the index again rather than misreading it.
	 */
	upgrading?: boolean;
};

/** A segment to store: its buffer, and its postings as they are read now (none: kept in files instead). */
export type SegmentRecord = { head: ArrayBuffer; postings?: PostingSource };

/**
 * A segment as stored: its buffer, and its postings (none for a buffer of an earlier layout, which held
 * them, or when they are missing).
 */
export type StoredSegment = { buffer: ArrayBuffer; postings: PostingSource | null };

/** One commit: everything in it is written together or not at all. */
export type Commit = {
	manifest: Manifest;
	putSegments?: Array<[number, SegmentRecord]>;
	deleteSegments?: number[];
	putFiles?: FileRow[];
	deleteFiles?: number[];
	/** Files whose stored text is replaced (all chunks dropped first) or dropped. */
	dropText?: number[];
	putText?: Array<[string, Uint8Array]>;
};

export type Opened = {
	manifest: Manifest | null;
	files: FileRow[];
	segments: Map<number, StoredSegment>;
	orphans: number[];
};

export type DocStore = {
	kind: string;
	open(): Promise<Opened>;
	/**
	 * Write a commit; `pace` gives queries turns while postings files are written. Resolves to the postings
	 * of its segments read from where they are now stored, when that is not memory (a file each).
	 */
	commit(c: Commit, pace?: () => Promise<void>): Promise<ReadonlyMap<number, PostingSource>>;
	/** File rows alone (a state change: reading, failed). */
	putFiles(rows: FileRow[]): Promise<void>;
	deleteSegments(ids: number[]): Promise<void>;
	/** A file's stored text chunks, in order. */
	readText(fileId: number): Promise<Uint8Array[]>;
	/** One stored chunk of a file's text (null when it has no such chunk). */
	readTextChunk?(fileId: number, chunk: number): Promise<Uint8Array | null>;
	/** The meaning records (only read while files by meaning is on). */
	readVectors?(): Promise<VectorRecord[]>;
	/** Meaning records added and removed, in one transaction. */
	writeVectors?(put: VectorRecord[], drop: number[]): Promise<void>;
	clearVectors?(): Promise<void>;
	clear(): Promise<void>;
	close(): void;
};

const request = <T>(r: IDBRequest<T>): Promise<T> =>
	new Promise((resolve, reject) => {
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
	});

const done = (t: IDBTransaction): Promise<void> =>
	new Promise((resolve, reject) => {
		t.oncomplete = () => resolve();
		t.onerror = () => reject(t.error ?? new Error("IndexedDB transaction failed"));
		t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
	});

const STORES = ["files", "segments", "postings", "manifest", "text", "vectors"] as const;
/** 2: the `vectors` store. 3: the `postings` store. */
const DB_VERSION = 3;

/** Postings as one ArrayBuffer of their own, to store: their source's bytes, copied only when they share one. */
const postingsBuffer = (source: PostingSource): ArrayBuffer => {
	const v = readView(source, 0, source.byteLength);
	return v.byteOffset === 0 && v.byteLength === v.buffer.byteLength ? (v.buffer as ArrayBuffer) : v.slice().buffer;
};

/** The key range of one file's text chunks (`12:0`, `12:1`… but not `120:0`). */
const textRange = (fileId: number): IDBKeyRange => IDBKeyRange.bound(`${fileId}:`, `${fileId}:￿`);
const chunkNo = (key: IDBValidKey): number => Number((key as string).split(":")[1]);

export const DB_PREFIX = "jet-docs";

/**
 * A write that removes segments the manifest named (a merge's parts, a clear) is on disk before it
 * resolves: their postings files are removed after it, and a write lost in a crash would leave a
 * manifest naming files that are gone.
 */
const ON_DISK: IDBTransactionOptions = { durability: "strict" };

/**
 * How long an open waits while a connection of an older version holds the database (that window's doc
 * worker closes it as its plugin unloads, as in a reload) before it says so.
 */
export const BLOCKED_MS = 10_000;

/** The worker's timers (it has no window). */
type Timers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void };

/**
 * The database `name`, its stores made or added. A newer version opening it elsewhere makes this
 * connection close at once (`gone` is told), so it never blocks that one.
 */
const openDb = (factory: IDBFactory, name: string, gone: () => void): Promise<IDBDatabase> =>
	new Promise((resolve, reject) => {
		const timers = self as unknown as Timers;
		const r = factory.open(name, DB_VERSION);
		let timer: unknown = null;
		let given = false;
		r.onupgradeneeded = () => {
			const d = r.result;
			if (!d.objectStoreNames.contains("files")) d.createObjectStore("files", { keyPath: "id" });
			for (const s of ["segments", "postings", "manifest", "text", "vectors"])
				if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
		};
		r.onblocked = () => {
			timer ??= timers.setTimeout(() => {
				given = true;
				reject(new Error("Jet Search: the files index is held open by an older version of the plugin"));
			}, BLOCKED_MS);
		};
		r.onsuccess = () => {
			if (timer !== null) timers.clearTimeout(timer);
			const d = r.result;
			// Opened after this open gave up waiting: let go, and opened again at the next use.
			if (given) return d.close();
			d.onversionchange = () => {
				d.close();
				gone();
			};
			resolve(d);
		};
		r.onerror = () => {
			if (timer !== null) timers.clearTimeout(timer);
			reject(r.error ?? new Error("IndexedDB request failed"));
		};
	});

/**
 * The vault's store in IndexedDB. `onClosed` is told when a newer version took the database (its
 * connection closed): this window can write no more, and its worker should end, letting go of the
 * writer's lock.
 */
export const idbDocStore = (vaultId: string, factory: IDBFactory = indexedDB, onClosed?: () => void): DocStore => {
	const name = `${DB_PREFIX}/${vaultId}`;
	let db: Promise<IDBDatabase> | null = null;
	const forget = (): void => {
		db = null;
	};
	const gone = (): void => {
		forget();
		onClosed?.();
	};
	const get = (): Promise<IDBDatabase> =>
		(db ??= openDb(factory, name, gone).catch((e: unknown) => {
			forget();
			throw e;
		}));
	return {
		kind: "indexeddb",
		async open() {
			const d = await get();
			const t = d.transaction([...STORES], "readonly");
			const manifest =
				(await request(t.objectStore("manifest").get("manifest") as IDBRequest<Manifest | undefined>)) ?? null;
			const files = await request(t.objectStore("files").getAll() as IDBRequest<FileRow[]>);
			const keys = (await request(t.objectStore("segments").getAllKeys())) as number[];
			const live = new Set(manifest?.segments ?? []);
			const segments = new Map<number, StoredSegment>();
			for (const k of keys) {
				if (!live.has(k)) continue;
				const buffer = await request(t.objectStore("segments").get(k) as IDBRequest<ArrayBuffer>);
				const postings = await request(t.objectStore("postings").get(k) as IDBRequest<ArrayBuffer | undefined>);
				segments.set(k, { buffer, postings: postings ? memoryPostings(new Uint8Array(postings)) : null });
			}
			return { manifest, files, segments, orphans: keys.filter((k) => !live.has(k)) };
		},
		async commit(c) {
			const d = await get();
			const t = d.transaction([...STORES], "readwrite", c.deleteSegments?.length ? ON_DISK : undefined);
			const seg = t.objectStore("segments");
			const post = t.objectStore("postings");
			const files = t.objectStore("files");
			const text = t.objectStore("text");
			for (const [id, { head, postings }] of c.putSegments ?? []) {
				seg.put(head, id);
				if (postings) post.put(postingsBuffer(postings), id);
			}
			for (const id of c.deleteSegments ?? []) {
				seg.delete(id);
				post.delete(id);
			}
			for (const row of c.putFiles ?? []) files.put(row);
			for (const id of c.deleteFiles ?? []) files.delete(id);
			for (const id of c.dropText ?? []) text.delete(textRange(id));
			for (const [k, v] of c.putText ?? []) text.put(v, k);
			t.objectStore("manifest").put(c.manifest, "manifest");
			await done(t);
			return new Map();
		},
		async putFiles(rows) {
			if (!rows.length) return;
			const d = await get();
			const t = d.transaction("files", "readwrite");
			for (const r of rows) t.objectStore("files").put(r);
			await done(t);
		},
		async deleteSegments(ids) {
			if (!ids.length) return;
			const d = await get();
			const t = d.transaction(["segments", "postings"], "readwrite");
			for (const id of ids) {
				t.objectStore("segments").delete(id);
				t.objectStore("postings").delete(id);
			}
			await done(t);
		},
		async readText(fileId) {
			const d = await get();
			const t = d.transaction("text", "readonly");
			const s = t.objectStore("text");
			const [keys, values] = await Promise.all([
				request(s.getAllKeys(textRange(fileId))),
				request(s.getAll(textRange(fileId)) as IDBRequest<Uint8Array[]>),
			]);
			return keys
				.map((k, i) => [chunkNo(k), values[i] as Uint8Array] as const)
				.sort((a, b) => a[0] - b[0])
				.map((x) => x[1]);
		},
		async readTextChunk(fileId, chunk) {
			const d = await get();
			const t = d.transaction("text", "readonly");
			const v = await request(
				t.objectStore("text").get(`${fileId}:${chunk}`) as IDBRequest<Uint8Array | undefined>,
			);
			return v ?? null;
		},
		async readVectors() {
			const d = await get();
			const t = d.transaction("vectors", "readonly");
			return request(t.objectStore("vectors").getAll() as IDBRequest<VectorRecord[]>);
		},
		async writeVectors(put, drop) {
			if (!put.length && !drop.length) return;
			const d = await get();
			const t = d.transaction("vectors", "readwrite");
			const s = t.objectStore("vectors");
			for (const id of drop) s.delete(id);
			for (const r of put) s.put(r, r.id);
			await done(t);
		},
		async clearVectors() {
			const d = await get();
			const t = d.transaction("vectors", "readwrite");
			t.objectStore("vectors").clear();
			await done(t);
		},
		async clear() {
			const d = await get();
			const t = d.transaction([...STORES], "readwrite", ON_DISK);
			for (const s of STORES) t.objectStore(s).clear();
			await done(t);
		},
		close() {
			void db?.then((d) => d.close());
			db = null;
		},
	};
};

/** The store in memory: for tests, and when IndexedDB is missing (search works, nothing is kept). */
export const memoryDocStore = (): DocStore & {
	files: Map<number, FileRow>;
	segments: Map<number, ArrayBuffer>;
	postings: Map<number, Uint8Array>;
	text: Map<string, Uint8Array>;
	vectors: Map<number, VectorRecord>;
	manifest: Manifest | null;
} => {
	const m = {
		kind: "memory",
		files: new Map<number, FileRow>(),
		segments: new Map<number, ArrayBuffer>(),
		postings: new Map<number, Uint8Array>(),
		text: new Map<string, Uint8Array>(),
		vectors: new Map<number, VectorRecord>(),
		manifest: null as Manifest | null,
		open() {
			const live = new Set(m.manifest?.segments ?? []);
			const segments = new Map<number, StoredSegment>();
			for (const [k, buffer] of m.segments) {
				if (!live.has(k)) continue;
				const postings = m.postings.get(k);
				segments.set(k, { buffer, postings: postings ? memoryPostings(postings) : null });
			}
			return Promise.resolve({
				manifest: m.manifest ? structuredClone(m.manifest) : null,
				files: [...m.files.values()].map((r) => ({ ...r })),
				segments,
				orphans: [...m.segments.keys()].filter((k) => !live.has(k)),
			});
		},
		commit(c: Commit) {
			for (const [id, { head, postings }] of c.putSegments ?? []) {
				m.segments.set(id, head);
				if (postings) m.postings.set(id, readView(postings, 0, postings.byteLength));
			}
			for (const id of c.deleteSegments ?? []) {
				m.segments.delete(id);
				m.postings.delete(id);
			}
			for (const r of c.putFiles ?? []) m.files.set(r.id, { ...r });
			for (const id of c.deleteFiles ?? []) m.files.delete(id);
			for (const id of c.dropText ?? [])
				for (const k of m.text.keys()) if (k.startsWith(`${id}:`)) m.text.delete(k);
			for (const [k, v] of c.putText ?? []) m.text.set(k, v);
			m.manifest = structuredClone(c.manifest);
			return Promise.resolve(new Map<number, PostingSource>());
		},
		putFiles(rows: FileRow[]) {
			for (const r of rows) m.files.set(r.id, { ...r });
			return Promise.resolve();
		},
		deleteSegments(ids: number[]) {
			for (const id of ids) {
				m.segments.delete(id);
				m.postings.delete(id);
			}
			return Promise.resolve();
		},
		readText(fileId: number) {
			return Promise.resolve(
				[...m.text.entries()]
					.filter(([k]) => k.startsWith(`${fileId}:`))
					.sort((a, b) => chunkNo(a[0]) - chunkNo(b[0]))
					.map(([, v]) => v),
			);
		},
		readTextChunk(fileId: number, chunk: number) {
			return Promise.resolve(m.text.get(`${fileId}:${chunk}`) ?? null);
		},
		readVectors() {
			return Promise.resolve([...m.vectors.values()]);
		},
		writeVectors(put: VectorRecord[], drop: number[]) {
			for (const id of drop) m.vectors.delete(id);
			for (const r of put) m.vectors.set(r.id, r);
			return Promise.resolve();
		},
		clearVectors() {
			m.vectors.clear();
			return Promise.resolve();
		},
		clear() {
			m.files.clear();
			m.segments.clear();
			m.postings.clear();
			m.text.clear();
			m.vectors.clear();
			m.manifest = null;
			return Promise.resolve();
		},
		close() {},
	};
	return m;
};

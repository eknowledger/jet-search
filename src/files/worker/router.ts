import { parseQuery } from "../../engine/query";
import { cutExcerpt } from "../../excerpt/excerpt";
import { DocEngine } from "../engine/engine";
import { type DocFileInput, DocSegment } from "../engine/segment";
import { docInput } from "../engine/input";
import { isFailure, kindCode, kindName, type ReaderRegistry, runReader } from "../readers/registry";
import { DEFAULT_LIMITS, type FileUnit, type ReadLimits } from "../readers/types";
import type { DocExcerpt, DocHitOut, DocItem, DocQueryReply, DocStats } from "./protocol";
import type { Commit, DocStore, FileRow, Manifest } from "./store";
import { packText, unpackText } from "./textstore";
import { MeaningRoute } from "../meaning/route";
import { wordsFor } from "../meaning/question";

/**
 * The doc worker's logic, without the Worker object (tests drive it directly): the files table and
 * its states, the durable job queue, reading files through the reader registry, building and merging
 * segments in small steps, and committing each batch in one transaction. Queries are answered from
 * the engine between steps.
 *
 * States: queued → reading → indexed | failed | skipped. A row left "reading" by a crash goes back to
 * queued; the file that was being read when it happened counts the attempt, and after two it is failed
 * ("crashed") until it changes.
 */

/** Bump when the index layout or what goes into it changes: an older index is cleared and rebuilt. */
export const DOC_INDEX_VERSION = 1;
/** Files read per segment, and terms, at most: a batch is committed when either is reached. */
const BATCH_FILES = 64;
const BATCH_TERMS = 250_000;
/** Crashes while reading one file before it is left out. */
const MAX_ATTEMPTS = 2;
/** Until the extraction pool reads big files in its own killable workers, this worker reads files up to this size. */
export const MAX_READ_BYTES = 8 * 1024 * 1024;

export type DocRouterDeps = {
	store: DocStore;
	registry: ReaderRegistry;
	/** The file's bytes, from the URL discovery gave. */
	fetch: (url: string) => Promise<Uint8Array>;
	/** Give the event loop a turn so messages (queries) are answered between steps. */
	yieldNow?: () => Promise<void>;
	now?: () => number;
	limits?: ReadLimits;
	/** Longest stretch of work between turns, in ms. */
	budgetMs?: number;
	maxReadBytes?: number;
	batchFiles?: number;
	batchTerms?: number;
	/** Work steps per build or merge step (smaller: shorter steps). */
	chunk?: number;
	/** False in a window that is not the vault's writer: it answers queries and writes nothing. */
	writer?: boolean;
};

type Timers = { setTimeout(fn: () => void, ms: number): unknown };

type Parsed = { row: FileRow; input: DocFileInput; units: FileUnit[]; signature: string; textOnly: boolean };

const extOf = (path: string): string => {
	const name = path.split("/").pop() ?? path;
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

const statOf = (row: FileRow) => ({ fileId: row.id, path: row.path, kind: row.kind, mtime: row.mtime, size: row.size });

export class DocRouter {
	readonly engine = new DocEngine();
	private readonly rows = new Map<number, FileRow>();
	private readonly byPath = new Map<string, FileRow>();
	private readonly urls = new Map<string, string>();
	private manifest: Manifest = { version: DOC_INDEX_VERSION, segments: [], dead: [], nextFile: 1, nextSegment: 1 };
	private readonly segIds = new Map<DocSegment, number>();
	/** Name-only entries waiting for the next commit (new files, searchable by name before their text). */
	private names = new Map<number, DocFileInput>();
	/** New files came: their names are committed before any file is read. */
	private namesFirst = false;
	private batch: Parsed[] = [];
	private batchTerms = 0;
	/** Paths seen by the diff in progress. */
	private seen: Set<string> | null = null;
	private queue: number[] | null = null;
	private opened: Promise<void> | null = null;
	private chain: Promise<unknown> = Promise.resolve();
	private working: Promise<void> | null = null;
	private stopped = false;
	private sliceStart = 0;
	/** Find files by meaning (nothing while it is off). */
	readonly meaning: MeaningRoute;
	private readonly d: Required<Omit<DocRouterDeps, "store" | "registry" | "fetch">> &
		Pick<DocRouterDeps, "store" | "registry" | "fetch">;

	constructor(deps: DocRouterDeps) {
		this.d = {
			// A macrotask, so messages waiting in the worker are handled first (a worker has no window).
			yieldNow: () => new Promise((r) => (self as unknown as Timers).setTimeout(r, 0)),
			now: () => performance.now(),
			limits: DEFAULT_LIMITS,
			budgetMs: 2,
			maxReadBytes: MAX_READ_BYTES,
			batchFiles: BATCH_FILES,
			batchTerms: BATCH_TERMS,
			chunk: 20_000,
			writer: true,
			...deps,
		};
		// Find files by meaning: nothing while it is off (see `MeaningRoute`).
		this.meaning = new MeaningRoute({
			store: {
				readVectors: () => this.d.store.readVectors?.() ?? Promise.resolve([]),
				writeVectors: (put, drop) => this.d.store.writeVectors?.(put, drop) ?? Promise.resolve(),
				clearVectors: () => this.d.store.clearVectors?.() ?? Promise.resolve(),
			},
			text: async (id) => unpackText(await this.d.store.readText(id)),
			indexed: () => [...this.rows.values()].filter((r) => r.state === "indexed"),
			signature: (id) => {
				const r = this.rows.get(id);
				return r?.state === "indexed" ? r.signature : undefined;
			},
			busy: () => !!this.working || this.stopped,
			yieldNow: () => this.d.yieldNow(),
			now: () => this.d.now(),
			budgetMs: this.d.budgetMs,
			writer: this.d.writer,
		});
	}

	/** Work, one piece at a time, behind every other write (one writer, in order). */
	private locked<T>(fn: () => Promise<T>): Promise<T> {
		const next = this.chain.then(fn, fn);
		this.chain = next.catch(() => undefined);
		return next;
	}

	/** A turn for the event loop when the current stretch of work is over budget. */
	private async pace(): Promise<void> {
		if (this.d.now() - this.sliceStart < this.d.budgetMs) return;
		await this.d.yieldNow();
		this.sliceStart = this.d.now();
	}

	open(): Promise<void> {
		return (this.opened ??= this.locked(() => this.load()));
	}

	private async load(): Promise<void> {
		const o = await this.d.store.open();
		if (o.manifest && o.manifest.version !== DOC_INDEX_VERSION) {
			// Another layout: start again (the files are read again).
			await this.d.store.clear();
			return;
		}
		let nextFile = o.manifest?.nextFile ?? 1;
		let nextSegment = o.manifest?.nextSegment ?? 1;
		for (const r of o.files) nextFile = Math.max(nextFile, r.id + 1);
		for (const k of [...o.segments.keys(), ...o.orphans]) nextSegment = Math.max(nextSegment, k + 1);
		this.manifest = { ...(o.manifest ?? this.manifest), nextFile, nextSegment };
		const segments: ArrayBuffer[] = [];
		const dead: number[][] = [];
		const ids: number[] = [];
		(o.manifest?.segments ?? []).forEach((id, i) => {
			const buf = o.segments.get(id);
			if (!buf) return;
			segments.push(buf);
			dead.push(o.manifest?.dead[i] ?? []);
			ids.push(id);
		});
		this.engine.load({ segments, dead });
		this.engine.segments.forEach((s, i) => this.segIds.set(s, ids[i] as number));
		this.storedSegments = new Set(ids);
		for (const r of o.files) {
			this.rows.set(r.id, r);
			this.byPath.set(r.path, r);
		}
		if (!this.d.writer) return;
		// Recovery: rows a crash left reading go back to the queue; the last one started was being read.
		const fixed: FileRow[] = [];
		const reading = o.files.filter((r) => r.state === "reading");
		const suspect = reading.reduce<FileRow | null>(
			(a, r) => (!a || (r.startedAt ?? 0) > (a.startedAt ?? 0) ? r : a),
			null,
		);
		for (const r of reading) {
			if (r === suspect && r.attempts >= MAX_ATTEMPTS) {
				r.state = "failed";
				r.reason = "crashed";
			} else {
				r.state = "queued";
				if (r !== suspect) r.attempts = Math.max(0, r.attempts - 1);
			}
			fixed.push(r);
		}
		// A row marked indexed whose entry is not in the index (or the reverse) is read again or dropped.
		for (const r of o.files)
			if (r.state === "indexed" && !this.engine.has(r.id)) {
				r.state = "queued";
				fixed.push(r);
			}
		for (const id of this.liveIds()) if (!this.rows.has(id)) this.engine.delete(id);
		// Names searchable for every file not indexed yet (a crash may have lost the commit that had them).
		for (const r of o.files)
			if (!this.engine.has(r.id) && r.state !== "indexed") this.names.set(r.id, docInput(statOf(r), null));
		await this.d.store.putFiles(fixed);
		await this.d.store.deleteSegments(o.orphans);
	}

	private liveIds(): number[] {
		const out: number[] = [];
		for (const s of this.engine.segments) for (let f = 0; f < s.fileCount; f++) out.push(s.fileId[f] as number);
		return out.filter((id) => this.engine.has(id));
	}

	private newRow(item: DocItem): FileRow {
		const ext = extOf(item.path);
		const reader = this.d.registry.forFile(ext);
		return {
			id: this.manifest.nextFile++,
			path: item.path,
			size: item.size,
			mtime: item.mtime,
			state: "queued",
			attempts: 0,
			signature: "",
			kind: reader ? kindCode(reader.id) : 0,
		};
	}

	/** New or changed files are queued (new ones are searchable by name at once); unchanged ones stay. */
	private upsert(items: readonly DocItem[], put: FileRow[]): void {
		for (const it of items) {
			if (it.url) this.urls.set(it.path, it.url);
			this.seen?.add(it.path);
			const row = this.byPath.get(it.path);
			if (!row) {
				const r = this.newRow(it);
				this.rows.set(r.id, r);
				this.byPath.set(r.path, r);
				this.names.set(r.id, docInput(statOf(r), null));
				this.namesFirst = true;
				put.push(r);
				continue;
			}
			if (row.size === it.size && row.mtime === it.mtime) {
				// Unchanged; one that was waiting for its address can go now.
				if (row.state === "queued") this.queue = null;
				continue;
			}
			row.size = it.size;
			row.mtime = it.mtime;
			row.state = "queued";
			row.attempts = 0;
			delete row.reason;
			put.push(row);
		}
		this.queue = null;
	}

	/** A slice of the catch-up: the vault's files (enabled kinds) in batches; `done` ends it, and files not seen are gone. */
	diff(items: readonly DocItem[], done: boolean): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					this.seen ??= new Set();
					const put: FileRow[] = [];
					this.upsert(items, put);
					await this.d.store.putFiles(put);
					if (!done) return;
					const seen = this.seen;
					this.seen = null;
					const gone = [...this.byPath.keys()].filter((p) => !seen.has(p));
					await this.drop(gone);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	changed(items: readonly DocItem[]): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					const put: FileRow[] = [];
					this.upsert(items, put);
					await this.d.store.putFiles(put);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	deleted(paths: readonly string[]): Promise<void> {
		return this.open().then(() =>
			this.locked(async () => {
				if (this.d.writer) await this.drop(paths);
			}),
		);
	}

	/** A rename: the row keeps its id; the file is read again for its new name (its text is kept until then). */
	renamed(from: string, to: DocItem): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					const row = this.byPath.get(from);
					const put: FileRow[] = [];
					if (!row) {
						this.upsert([to], put);
						await this.d.store.putFiles(put);
						return;
					}
					const other = this.byPath.get(to.path);
					if (other && other !== row) await this.drop([to.path]);
					this.byPath.delete(from);
					this.urls.delete(from);
					row.path = to.path;
					this.byPath.set(to.path, row);
					if (to.url) this.urls.set(to.path, to.url);
					row.size = to.size;
					row.mtime = to.mtime;
					if (row.state === "failed" || row.state === "skipped")
						this.names.set(row.id, docInput(statOf(row), null));
					else row.state = "queued";
					row.attempts = 0;
					this.queue = null;
					await this.d.store.putFiles([row]);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	/** Files gone from the vault: out of the index, the table and the text store, in one commit. */
	private async drop(paths: readonly string[]): Promise<void> {
		const ids: number[] = [];
		for (const p of paths) {
			const row = this.byPath.get(p);
			if (!row) continue;
			this.byPath.delete(p);
			this.rows.delete(row.id);
			this.urls.delete(p);
			this.names.delete(row.id);
			this.engine.delete(row.id);
			ids.push(row.id);
		}
		if (!ids.length) return;
		this.queue = null;
		await this.commit({ deleteFiles: ids, dropText: ids });
	}

	/** The manifest for the engine as it is (only segments already stored, or stored by this commit, are named). */
	private manifestFor(stored: ReadonlySet<number>): Manifest {
		const state = this.engine.save();
		const segments: number[] = [];
		const dead: number[][] = [];
		this.engine.segments.forEach((s, i) => {
			const id = this.segIds.get(s);
			if (id === undefined || !stored.has(id)) return;
			segments.push(id);
			dead.push(state.dead[i] ?? []);
		});
		return { ...this.manifest, version: DOC_INDEX_VERSION, segments, dead };
	}

	private storedSegments = new Set<number>();

	private async commit(c: Omit<Commit, "manifest">): Promise<void> {
		const stored = new Set(this.storedSegments);
		for (const [id] of c.putSegments ?? []) stored.add(id);
		for (const id of c.deleteSegments ?? []) stored.delete(id);
		const manifest = this.manifestFor(stored);
		await this.d.store.commit({ ...c, manifest });
		this.storedSegments = stored;
		this.manifest = manifest;
	}

	/** Start the job loop if it is not running; resolves when the queue is empty. */
	kick(): Promise<void> {
		if (!this.d.writer || this.stopped) return Promise.resolve();
		return (this.working ??= this.work().finally(() => {
			this.working = null;
			// Words first; then the vectors of files whose words are searchable.
			void this.meaning.kick();
		}));
	}

	/** Stop working (the worker goes to sleep, or a test kills it); a later kick does not restart it. */
	stop(): void {
		this.stopped = true;
	}

	/** Resolves when no job is left. */
	idle(): Promise<void> {
		return this.kick();
	}

	private next(): FileRow | null {
		if (!this.queue) {
			const q = [...this.rows.values()].filter((r) => r.state === "queued" && this.urls.has(r.path));
			// Newest and smallest first: small files in one band, then by time.
			q.sort((a, b) => (a.size > 1e6 ? 1 : 0) - (b.size > 1e6 ? 1 : 0) || b.mtime - a.mtime || a.size - b.size);
			this.queue = q.map((r) => r.id).reverse();
		}
		while (this.queue.length) {
			const row = this.rows.get(this.queue.pop() as number);
			if (row && row.state === "queued" && this.urls.has(row.path)) return row;
		}
		return null;
	}

	private async work(): Promise<void> {
		await this.open();
		this.sliceStart = this.d.now();
		while (!this.stopped) {
			// New files' names first: searchable before any text is read.
			if (this.namesFirst && !this.batch.length) await this.locked(() => this.flush());
			const row = this.next();
			if (!row) {
				if (this.batch.length || this.names.size) await this.locked(() => this.flush());
				if (this.engine.wantsMerge) await this.locked(() => this.mergeNow());
				// Work that arrived while the last batch was written.
				if (!this.next()) break;
				this.queue = null;
				continue;
			}
			await this.locked(() => this.readOne(row));
			if (this.batch.length >= this.d.batchFiles || this.batchTerms >= this.d.batchTerms)
				await this.locked(() => this.flush());
			await this.pace();
		}
	}

	private async readOne(row: FileRow): Promise<void> {
		if (this.stopped || row.state !== "queued" || this.rows.get(row.id) !== row) return;
		const url = this.urls.get(row.path);
		if (!url) return;
		const ext = extOf(row.path);
		const reader = this.d.registry.forFile(ext);
		const put = async (state: FileRow["state"], reason?: string): Promise<void> => {
			row.state = state;
			if (reason) row.reason = reason;
			else delete row.reason;
			// The name stays searchable.
			this.names.set(row.id, docInput(statOf(row), null));
			await this.d.store.putFiles([row]);
		};
		if (!reader) return put("skipped", "no-reader");
		if (row.size > this.d.maxReadBytes) return put("skipped", "size");
		const stat = { size: row.size, mtime: row.mtime };
		row.state = "reading";
		row.attempts++;
		row.startedAt = Date.now();
		await this.d.store.putFiles([row]);
		let bytes: Uint8Array;
		try {
			bytes = await this.d.fetch(url);
		} catch {
			return put("failed", "unreadable");
		}
		// Changed while it was read (another stat came, or the bytes are not the size it had): read again later.
		if (
			row.size !== stat.size ||
			row.mtime !== stat.mtime ||
			bytes.length !== row.size ||
			this.rows.get(row.id) !== row
		) {
			if (this.rows.get(row.id) === row) {
				row.state = "queued";
				row.reason = "changing";
				row.attempts = Math.max(0, row.attempts - 1);
				this.urls.delete(row.path);
				await this.d.store.putFiles([row]);
			}
			return;
		}
		await this.pace();
		const r = await runReader(reader, bytes, ext, this.d.limits);
		if (isFailure(r)) return put(r.code === "limit" ? "skipped" : "failed", r.code);
		await this.pace();
		row.kind = kindCode(reader.id);
		const input = docInput(statOf(row), r);
		let terms = 0;
		for (const u of input.units) terms += u.terms.length;
		this.names.delete(row.id);
		this.batch.push({
			row,
			input,
			units: r.units,
			signature: `${row.size}:${row.mtime}:${this.d.registry.signatureOf(reader)}`,
			textOnly: false,
		});
		this.batchTerms += terms;
	}

	/** Build the batch (and the waiting names) into a segment in steps, then commit it with its rows and text. */
	private async flush(): Promise<void> {
		const batch = this.batch;
		this.batch = [];
		this.batchTerms = 0;
		const names = [...this.names.values()].filter((n) => this.rows.has(n.fileId));
		this.names = new Map();
		this.namesFirst = false;
		// One entry per file: a file read in this batch does not also go in by name.
		const read = new Set(batch.map((b) => b.row.id));
		const inputs = [...names.filter((n) => !read.has(n.fileId)), ...batch.map((b) => b.input)];
		if (!inputs.length) return;
		const before = new Set(this.engine.segments);
		const g = this.engine.addSteps(inputs, this.d.chunk);
		while (!g.next().done) await this.pace();
		const seg = this.engine.segments.find((s) => !before.has(s));
		if (!seg) return;
		const segId = this.manifest.nextSegment++;
		this.segIds.set(seg, segId);
		const putFiles: FileRow[] = [];
		const putText: Array<[string, Uint8Array]> = [];
		const dropText: number[] = [];
		for (const b of batch) {
			const { row } = b;
			// Deleted or changed while the batch was built: not indexed from these bytes.
			if (this.rows.get(row.id) !== row || row.state !== "reading") {
				if (this.rows.get(row.id) !== row) this.engine.delete(row.id);
				continue;
			}
			row.state = "indexed";
			row.signature = b.signature;
			row.attempts = 0;
			delete row.reason;
			putFiles.push(row);
			dropText.push(row.id);
			putText.push(...(await packText(row.id, b.units)));
			await this.pace();
		}
		for (const n of names) if (!this.rows.has(n.fileId)) this.engine.delete(n.fileId);
		await this.commit({ putSegments: [[segId, seg.buffer]], putFiles, dropText, putText });
		await this.pruneSegments();
	}

	/** Segments no longer live (merged away) are deleted with a manifest that no longer names them. */
	private async pruneSegments(): Promise<void> {
		const live = new Set(this.engine.segments.map((s) => this.segIds.get(s)));
		const gone = [...this.storedSegments].filter((id) => !live.has(id));
		if (gone.length) await this.commit({ deleteSegments: gone });
	}

	private async mergeNow(): Promise<void> {
		const before = new Set(this.engine.segments);
		const g = this.engine.mergeSteps(false, this.d.chunk);
		while (!g.next().done) await this.pace();
		const fresh = this.engine.segments.filter((s) => !before.has(s));
		const put: Array<[number, ArrayBuffer]> = [];
		for (const s of fresh) {
			const id = this.manifest.nextSegment++;
			this.segIds.set(s, id);
			put.push([id, s.buffer]);
		}
		const live = new Set(this.engine.segments.map((s) => this.segIds.get(s)));
		await this.commit({ putSegments: put, deleteSegments: [...this.storedSegments].filter((id) => !live.has(id)) });
	}

	query(
		text: string,
		opts: { limit?: number; kinds?: readonly string[]; seq?: number; meaning?: boolean } = {},
	): DocQueryReply {
		const t = this.d.now();
		// A question's words route leaves its stop words out.
		const words = wordsFor(text);
		const q = parseQuery(words);
		const mq = { text, words, limit: opts.limit ?? 50, kinds: opts.kinds, meaning: opts.meaning, seq: opts.seq };
		const m = this.meaning.on
			? this.meaning.query(mq, this.engine, q, (id) => this.rows.get(id), this.d.now)
			: null;
		if (m && !("info" in m)) return m;
		const kinds = opts.kinds?.length ? new Set(opts.kinds.map(kindCode)) : undefined;
		const r = this.engine.query(q, { limit: opts.limit ?? 50, ...(kinds ? { kinds } : {}) });
		const hits: DocHitOut[] = [];
		for (const h of r.hits) {
			const row = this.rows.get(h.fileId);
			if (!row) continue;
			hits.push({
				path: row.path,
				kind: kindName(h.kind),
				score: h.score,
				matched: h.matched,
				pages: h.pages,
				units: h.units.map((u) => ({ n: u.n, score: u.score })),
			});
		}
		return {
			seq: opts.seq ?? 0,
			hits,
			terms: r.terms,
			ms: this.d.now() - t,
			...(m && "info" in m ? { meaning: m.info } : {}),
		};
	}

	/** One line of text around the query's words in a unit of each file, from the text store. */
	async excerpts(text: string, items: ReadonlyArray<{ path: string; n: number }>): Promise<DocExcerpt[]> {
		await this.open();
		const terms = this.query(text, { limit: 1 }).terms;
		const out: DocExcerpt[] = [];
		for (const it of items) {
			const row = this.byPath.get(it.path);
			if (!row) continue;
			const units = await unpackText(await this.d.store.readText(row.id));
			const u = units.find((x) => x[0] === it.n) ?? units[0];
			if (!u) continue;
			const x = cutExcerpt(u[2], terms);
			out.push({
				path: it.path,
				n: u[0],
				label: u[1],
				text: x?.text ?? u[2].slice(0, 160),
				marks: x?.marks ?? [],
			});
		}
		return out;
	}

	stats(): DocStats {
		const s: DocStats = {
			files: this.rows.size,
			indexed: 0,
			queued: 0,
			reading: 0,
			failed: 0,
			skipped: 0,
			segments: this.engine.segments.length,
			bytes: this.engine.segments.reduce((a, x) => a + x.buffer.byteLength, 0),
			writer: this.d.writer,
			...(this.meaning.on ? { meaning: this.meaning.stats() } : {}),
		};
		for (const r of this.rows.values()) s[r.state]++;
		return s;
	}

	/** The rows, for tests and the skipped-files list. */
	get files(): readonly FileRow[] {
		return [...this.rows.values()];
	}

	clear(): Promise<void> {
		return this.locked(async () => {
			await this.d.store.clear();
			this.rows.clear();
			this.byPath.clear();
			this.names.clear();
			this.batch = [];
			this.queue = null;
			this.engine.load({ segments: [], dead: [] });
			this.segIds.clear();
			this.storedSegments.clear();
			this.manifest = { version: DOC_INDEX_VERSION, segments: [], dead: [], nextFile: 1, nextSegment: 1 };
			await this.meaning.cleared();
		});
	}
}

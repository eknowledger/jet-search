/**
 * The doc worker: the files index off the main thread, apart from the notes worker. Queries are answered
 * at once (an older one waiting behind a newer one is answered as stale); everything else runs in the
 * router, which works in short steps so queries never wait long. One window per vault writes the index
 * (a Web Lock); another only reads it. Files are read by the extraction pool, nested workers started
 * from the source the main thread sends at open; this worker holds no reader code.
 */
import { ExtractionPool, type PoolWorkerLike, poolSize } from "../pool/pool";
import { READER_CATALOG } from "../readers/catalog";
import { drainOrder } from "./drain";
import type { DocAnswer, DocAsk, DocAskAnswer, DocConfig, DocEnvelope, DocRequest } from "./protocol";
import { catalogOf, DocRouter } from "./router";
import { opfsDir } from "./opfs";
import { postingFiles, withoutPostingFiles, withPostingFiles } from "./postings-files";
import { type DocStore, idbDocStore, memoryDocStore } from "./store";

type Scope = {
	onmessage: ((e: MessageEvent<DocEnvelope>) => void) | null;
	postMessage(msg: DocAnswer, transfer?: Transferable[]): void;
	setTimeout(fn: () => void, ms: number): number;
};
const scope = self as unknown as Scope;

type Locks = {
	request(name: string, opts: { ifAvailable: boolean }, fn: (lock: unknown) => Promise<void> | void): Promise<void>;
};

/** Whether this window may write the vault's files index: it holds the lock until the worker ends. */
const writerLock = (name: string): Promise<boolean> => {
	const locks = (navigator as unknown as { locks?: Locks }).locks;
	if (!locks) return Promise.resolve(true);
	return new Promise((resolve) => {
		void locks.request(name, { ifAvailable: true }, (lock) => {
			resolve(!!lock);
			// Held for the worker's life.
			return lock ? new Promise<void>(() => {}) : undefined;
		});
	});
};

/**
 * The vault's index store: IndexedDB, with the postings in files where they can be read synchronously
 * (else in IndexedDB too, read whole at open, and an index kept in files is not opened); in memory where
 * there is no IndexedDB.
 */
const storeFor = async (vaultId: string): Promise<DocStore> => {
	if (typeof indexedDB === "undefined") return memoryDocStore();
	const dir = await opfsDir(vaultId);
	// Its database taken by a newer version: this worker can write no more, and the main thread ends it.
	const store = idbDocStore(vaultId, indexedDB, () =>
		scope.postMessage({ event: "ended", reason: "Jet Search: a newer version of the plugin took the files index" }),
	);
	return dir ? withPostingFiles(store, postingFiles(dir)) : withoutPostingFiles(store);
};

let router: DocRouter | null = null;
let opening: Promise<DocRouter> | null = null;

/** Progress news at most this often while the index changes; the last state always goes out. */
const PROGRESS_MS = 400;
let progressTimer: number | null = null;
let progressAt = 0;
const progress = (): void => {
	if (progressTimer !== null) return;
	const wait = Math.max(0, progressAt + PROGRESS_MS - performance.now());
	progressTimer = scope.setTimeout(() => {
		progressTimer = null;
		progressAt = performance.now();
		if (router) scope.postMessage({ event: "progress", stats: router.stats() });
	}, wait);
};

/** Asks of this worker to the main thread, by number. */
const asks = new Map<number, { resolve: (a: DocAskAnswer) => void; reject: (e: Error) => void }>();
let nextAsk = 1;
const askMain = (op: DocAsk["op"], path: string): Promise<DocAskAnswer> =>
	new Promise((resolve, reject) => {
		const ask = nextAsk++;
		asks.set(ask, { resolve, reject });
		scope.postMessage({ ask, op, path });
	});
const readOnMain = async (path: string): Promise<ArrayBuffer> => {
	const a = await askMain("read", path);
	if (!a.bytes) throw new Error(a.error ?? "not read");
	return a.bytes;
};
const onlineOnMain = async (path: string): Promise<boolean> => (await askMain("online", path)).online === true;
const answered = (a: DocAskAnswer): void => {
	const w = asks.get(a.answer);
	if (!w) return;
	asks.delete(a.answer);
	w.resolve(a);
};

/** Extraction workers from their source, as Blob workers nested in this one. */
const spawner = (code: string): (() => PoolWorkerLike) => {
	const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
	return () => new Worker(url, { name: "jet-search-extract" }) as unknown as PoolWorkerLike;
};

/**
 * The index opened, once per worker. A failed open is this worker's end: the main thread ends it, which
 * lets go of the writer's lock, the extraction workers, the database and the postings files' handles,
 * and opens the index again in a new worker.
 */
const open = (vaultId: string, poolCode: string | undefined, config: DocConfig = {}): Promise<DocRouter> =>
	(opening ??= (async () => {
		if (!poolCode || typeof Worker === "undefined")
			throw new Error("Jet Search: extraction workers cannot start here");
		const writer = await writerLock(`jet-docs/${vaultId}`);
		const pool = new ExtractionPool({
			spawn: spawner(poolCode),
			size: config.workers ?? poolSize(navigator.hardwareConcurrency),
		});
		const r = new DocRouter({
			store: await storeFor(vaultId),
			// Known without an extraction worker: none starts before a file is to be read.
			registry: catalogOf(READER_CATALOG),
			pool,
			readBinary: readOnMain,
			...(config.onlineOnly ? { onlineOnly: onlineOnMain } : {}),
			writer,
			...(config.maxFileBytes !== undefined ? { maxFileBytes: config.maxFileBytes } : {}),
			...(config.legacy ? { legacy: true } : {}),
			...(config.never ? { never: config.never } : {}),
			onProgress: progress,
		});
		if (config.stemming) r.engine.configure({ stemming: config.stemming });
		await r.open();
		router = r;
		return r;
	})());

const handle = async (req: DocRequest): Promise<unknown> => {
	if (req.op === "docs:open") return (await open(req.vaultId, req.poolCode, req.config)).stats();
	const r = router;
	if (!r) throw new Error("Jet Search: the files index is not open");
	switch (req.op) {
		case "docs:config":
			if (req.config.maxFileBytes !== undefined) await r.setMaxFileBytes(req.config.maxFileBytes);
			if (req.config.legacy !== undefined) await r.setLegacy(req.config.legacy);
			if (req.config.never !== undefined) await r.setNever(req.config.never);
			if (req.config.stemming !== undefined) r.engine.configure({ stemming: req.config.stemming });
			return { ok: true };
		case "docs:skipped":
			return r.skipped();
		case "docs:estimate":
			return r.estimate();
		case "docs:retry":
			await r.retry(req.paths, req.anyway);
			return { ok: true };
		case "docs:diff":
			await r.diff(req.items, req.done);
			return { ok: true };
		case "docs:changed":
			await r.changed(req.items);
			return { ok: true };
		case "docs:deleted":
			await r.deleted(req.paths);
			return { ok: true };
		case "docs:renamed":
			await r.renamed(req.from, req.to);
			return { ok: true };
		case "docs:query":
			return r.search(req.text, { limit: req.limit, kinds: req.kinds, seq: req.seq, meaning: req.meaning });
		case "docs:meaning":
			return r.meaning.set(req.model);
		case "docs:excerpts":
			return r.excerpts(req.text, req.items, req.terms, req.width);
		case "docs:file":
			return r.fileState(req.path);
		case "docs:read-at":
			return r.readAt();
		case "docs:rebuild":
			await r.rebuild(req.mode);
			return { ok: true };
		case "docs:pause":
			r.pause(req.on);
			return { ok: true };
		case "docs:ocr-todo":
			return r.ocrTodo(req.sig);
		case "docs:ocr":
			await r.ocrCommit(req.commit);
			return { ok: true };
		case "docs:stats":
			return r.stats();
		case "docs:langs":
			return r.langs();
		case "docs:idle":
			await r.idle();
			return { ok: true };
		case "docs:clear":
			await r.clear();
			return { ok: true };
	}
};

type Request = Extract<DocEnvelope, { req: DocRequest }>;
const queue: Request[] = [];
let scheduled = false;

const answer = (id: number, p: Promise<unknown>): void => {
	p.then(
		(result) => scope.postMessage({ id, result }),
		(e: unknown) => scope.postMessage({ id, error: e instanceof Error ? (e.stack ?? e.message) : String(e) }),
	);
};

/** Messages that arrived together (see `drainOrder`): the newest query first, the rest in the next turn. */
const drain = (): void => {
	scheduled = false;
	const { stale, now, later } = drainOrder(queue.splice(0));
	for (const { id, req } of stale)
		if (req.op === "docs:query")
			scope.postMessage({ id, result: { seq: req.seq, hits: [], terms: [], ms: 0, stale: true } });
	for (const { id, req } of now) answer(id, handle(req));
	// A timer set now fires before any drain a later message sets, so the order of writes is kept.
	if (later.length) scope.setTimeout(() => later.forEach(({ id, req }) => answer(id, handle(req))), 0);
};

scope.onmessage = (e) => {
	const m = e.data;
	if ("answer" in m) return answered(m);
	// A query arriving holds back new reads at once, before it waits its turn.
	if (m.req.op === "docs:query") router?.hold();
	queue.push(m);
	if (scheduled) return;
	scheduled = true;
	scope.setTimeout(drain, 0);
};

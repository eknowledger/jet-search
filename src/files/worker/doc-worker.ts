/**
 * The doc worker: the files index off the main thread, apart from the notes worker. Queries are answered
 * at once (an older one waiting behind a newer one is answered as stale); everything else runs in the
 * router, which works in short steps so queries never wait long. One window per vault writes the index
 * (a Web Lock); another only reads it.
 */
import { defaultRegistry } from "../readers/registry";
import type { DocAnswer, DocEnvelope, DocRequest } from "./protocol";
import { DocRouter } from "./router";
import { idbDocStore, memoryDocStore } from "./store";

type Scope = {
	onmessage: ((e: MessageEvent<DocEnvelope>) => void) | null;
	postMessage(msg: DocAnswer): void;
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

let router: DocRouter | null = null;

const open = async (vaultId: string): Promise<DocRouter> => {
	if (router) return router;
	const writer = await writerLock(`jet-docs/${vaultId}`);
	router = new DocRouter({
		store: typeof indexedDB === "undefined" ? memoryDocStore() : idbDocStore(vaultId),
		registry: defaultRegistry(),
		fetch: async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer()),
		writer,
	});
	await router.open();
	return router;
};

const handle = async (req: DocRequest): Promise<unknown> => {
	if (req.op === "docs:open") return (await open(req.vaultId)).stats();
	const r = router;
	if (!r) throw new Error("Jet Search: the files index is not open");
	switch (req.op) {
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
			return r.query(req.text, { limit: req.limit, kinds: req.kinds, seq: req.seq, meaning: req.meaning });
		case "docs:meaning":
			return r.meaning.set(req.model);
		case "docs:excerpts":
			return r.excerpts(req.text, req.items);
		case "docs:stats":
			return r.stats();
		case "docs:idle":
			await r.idle();
			return { ok: true };
		case "docs:clear":
			await r.clear();
			return { ok: true };
	}
};

const queue: DocEnvelope[] = [];
let scheduled = false;

const answer = (id: number, p: Promise<unknown>): void => {
	p.then(
		(result) => scope.postMessage({ id, result }),
		(e: unknown) => scope.postMessage({ id, error: e instanceof Error ? (e.stack ?? e.message) : String(e) }),
	);
};

/** Messages that arrived together: a query a newer one replaces is answered as stale, unrun. */
const drain = (): void => {
	scheduled = false;
	const batch = queue.splice(0);
	batch.forEach(({ id, req }, i) => {
		if (req.op === "docs:query" && batch.slice(i + 1).some((x) => x.req.op === "docs:query")) {
			scope.postMessage({ id, result: { seq: req.seq, hits: [], terms: [], ms: 0, stale: true } });
			return;
		}
		answer(id, handle(req));
	});
};

scope.onmessage = (e) => {
	queue.push(e.data);
	if (scheduled) return;
	scheduled = true;
	scope.setTimeout(drain, 0);
};

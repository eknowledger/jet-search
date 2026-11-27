import code from "worker:./doc-worker";
import type { DocAnswer, DocQueryReply, DocReply, DocRequest } from "./protocol";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/**
 * The main thread's end of the doc worker, a second worker apart from the notes one. Created only
 * when Files is on; the worker starts on the first call. Queries carry their own sequence numbers: an
 * answer older than the latest query is dropped.
 */
export class DocClient {
	private worker: Worker | null = null;
	private url: string | null = null;
	private id = 0;
	private seq = 0;
	private readonly pending = new Map<number, Pending>();
	/** Called when the worker fails (it is stopped; the next call starts another). */
	onCrash: ((message: string) => void) | null = null;
	/** Called when a new worker starts (it needs opening and a catch-up). */
	onStart: (() => void) | null = null;

	get running(): boolean {
		return !!this.worker;
	}

	call<R extends DocRequest>(req: R): Promise<DocReply<R>> {
		const worker = this.start();
		const id = ++this.id;
		return new Promise<DocReply<R>>((resolve, reject) => {
			this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
			worker.postMessage({ id, req });
		});
	}

	/** A query; null when a newer one was asked meanwhile. `meaning: false`: by words only. */
	async query(
		text: string,
		opts: { limit?: number; kinds?: string[]; meaning?: boolean } = {},
	): Promise<DocQueryReply | null> {
		const seq = ++this.seq;
		const r = await this.call({
			op: "docs:query",
			seq,
			text,
			limit: opts.limit ?? 20,
			kinds: opts.kinds,
			...(opts.meaning === false ? { meaning: false } : {}),
		});
		return r.stale || r.seq !== this.seq ? null : r;
	}

	stop(): void {
		this.worker?.terminate();
		this.worker = null;
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = null;
		for (const p of this.pending.values()) p.reject(new Error("Jet Search: the files worker stopped"));
		this.pending.clear();
	}

	private start(): Worker {
		if (this.worker) return this.worker;
		this.url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
		const worker = new Worker(this.url, { name: "jet-search-files" });
		worker.onmessage = (e: MessageEvent<DocAnswer>) => {
			const m = e.data;
			const p = this.pending.get(m.id);
			if (!p) return;
			this.pending.delete(m.id);
			if (m.error !== undefined) p.reject(new Error(m.error));
			else p.resolve(m.result);
		};
		worker.onerror = (e) => {
			const message = e.message || "worker error";
			console.error("Jet Search: files worker error", message);
			this.stop();
			this.onCrash?.(message);
		};
		this.worker = worker;
		this.onStart?.();
		return worker;
	}
}

/**
 * An extraction worker: reads one file at a time with the readers of the registry. Started by the doc
 * worker's pool, which stops it (`terminate()`) when a file runs past its budget or stops beating, and
 * replaces it after a number of files, after a big file and after any failure. It says hello with the
 * readers it has, so the doc worker never loads reader code itself.
 */
import { defaultRegistry } from "../readers/registry";
import { runJob } from "./extract";
import { rangeSource, xhrRange } from "./source";
import type { PoolMessage, PoolRequest } from "./protocol";

type Scope = {
	onmessage: ((e: MessageEvent<PoolRequest>) => void) | null;
	postMessage(msg: PoolMessage): void;
	fetch: typeof fetch;
};
const scope = self as unknown as Scope;
const registry = defaultRegistry();
/** Beats at most this often: enough for the watchdog, cheap for a file of thousands of pages. */
const BEAT_MS = 250;

scope.postMessage({
	type: "hello",
	readers: registry.readers.map((r) => ({ id: r.id, version: r.version, exts: [...r.exts] })),
});

scope.onmessage = (e) => {
	const m = e.data;
	if (m.type !== "job") return;
	const { job } = m;
	let last = 0;
	void runJob(job, {
		readers: registry.readers,
		fetch: (url, init) => scope.fetch(url, init),
		...(typeof XMLHttpRequest === "undefined"
			? {}
			: {
					source: (url: string, size: number, onRead: (b: number) => void) =>
						rangeSource(xhrRange, url, size, { onRead }),
				}),
		beat: (units, bytes) => {
			const t = performance.now();
			if (t - last < BEAT_MS) return;
			last = t;
			scope.postMessage({ type: "beat", id: job.id, units, bytes });
		},
	}).then((outcome) => {
		try {
			scope.postMessage({ type: "done", id: job.id, outcome });
		} catch {
			// A result that cannot be sent (a reader put something odd in it): the reader's fault.
			scope.postMessage({
				type: "done",
				id: job.id,
				outcome: { ok: false, reason: "reader-bug", message: "result not sendable", ms: outcome.ms },
			});
		}
	});
};

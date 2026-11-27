import type { FileReader } from "../readers/types";
import type { FetchLike } from "./bytes";
import { runJob } from "./extract";
import type { PoolMessage, PoolRequest } from "./protocol";
import type { PoolWorkerLike } from "./pool";

/**
 * An extraction "worker" on the calling thread: the same messages, the same job code, but nothing can
 * stop a reader that loops. For tests, and for places with no nested workers. `terminate()` only drops
 * what it would still say.
 */
export const inProcessWorker = (readers: readonly FileReader[], fetch: FetchLike): PoolWorkerLike => {
	let dead = false;
	const w: PoolWorkerLike = {
		onmessage: null,
		onerror: null,
		postMessage(m: PoolRequest) {
			if (m.type !== "job" || dead) return;
			const { job } = m;
			void runJob(job, {
				readers,
				fetch,
				beat: (units, bytes) => say({ type: "beat", id: job.id, units, bytes }),
			}).then((outcome) => say({ type: "done", id: job.id, outcome }));
		},
		terminate() {
			dead = true;
		},
	};
	const say = (data: PoolMessage): void => {
		if (!dead) w.onmessage?.({ data });
	};
	queueMicrotask(() =>
		say({ type: "hello", readers: readers.map((r) => ({ id: r.id, version: r.version, exts: [...r.exts] })) }),
	);
	return w;
};

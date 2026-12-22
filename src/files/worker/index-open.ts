import { ExtractionPool, type PoolWorkerLike, poolSize } from "../pool/pool";
import { READER_CATALOG } from "../readers/catalog";
import type { DocConfig } from "./protocol";
import { catalogOf, DocRouter } from "./router";
import type { DocStore } from "./store";
import { timers } from "./timers";
import { type Locks, writerLock } from "./writer-lock";

/** What the doc worker gives the open of its index. */
export type OpenWorld = {
	/** The Web Locks the writer's lock is asked of (none: every window writes). */
	locks: Locks | undefined;
	/** Extraction workers from their source; null where a worker cannot start one. */
	spawner: ((code: string) => () => PoolWorkerLike) | null;
	/** The cores the extraction pool is sized by. */
	cores: number;
	/** The vault's store. `onTaken`: a newer version of the plugin took its database. */
	store: (vaultId: string, opts: { lastResort: boolean; onTaken: () => void }) => Promise<DocStore>;
	/** The fallback read of a file on the main thread. */
	readBinary: (path: string) => Promise<ArrayBuffer>;
	/** Whether a file is stored online only, asked of the main thread. */
	onlineOnly: (path: string) => Promise<boolean>;
	onProgress: () => void;
	/** This worker cannot go on as it is: the main thread ends it, and the next use starts another. */
	ended: (reason: string) => void;
};

/**
 * The index opened, once per worker. A failed open is this worker's end: the main thread ends it, which
 * lets go of the writer's lock, the extraction workers, the database and the postings files' handles,
 * and opens the index again in a new worker.
 */
export const indexOpener = (world: OpenWorld) => {
	let opening: Promise<DocRouter> | null = null;
	return (vaultId: string, poolCode: string | undefined, config: DocConfig = {}): Promise<DocRouter> =>
		(opening ??= (async () => {
			if (!poolCode || !world.spawner) throw new Error("Jet Search: extraction workers cannot start here");
			const writer = await writerLock(
				world.locks,
				`jet-docs/${vaultId}`,
				// This window may write now: once open, this worker ends and the next one writes (an open that
				// fails ends it anyway). A turn later, so the open's answer goes out first: ended before it, the
				// open would be taken for a failed one.
				() =>
					void opening?.then(
						() =>
							timers().setTimeout(
								() => world.ended("Jet Search: this window now writes the files index"),
								0,
							),
						() => undefined,
					),
			);
			const pool = new ExtractionPool({
				spawn: world.spawner(poolCode),
				size: config.workers ?? poolSize(world.cores),
			});
			const store = await world.store(vaultId, {
				// Only where it writes: the writer reads again the files of the segments it leaves out; a window
				// that only reads, opened so, would search without them and never try their postings again.
				lastResort: writer && config.lastResort === true,
				// Its database taken by a newer version: this worker can write no more.
				onTaken: () => world.ended("Jet Search: a newer version of the plugin took the files index"),
			});
			const r = new DocRouter({
				store,
				// Known without an extraction worker: none starts before a file is to be read.
				registry: catalogOf(READER_CATALOG),
				pool,
				readBinary: world.readBinary,
				...(config.onlineOnly ? { onlineOnly: world.onlineOnly } : {}),
				writer,
				...(config.maxFileBytes !== undefined ? { maxFileBytes: config.maxFileBytes } : {}),
				...(config.legacy ? { legacy: true } : {}),
				...(config.never ? { never: config.never } : {}),
				onProgress: world.onProgress,
			});
			if (config.stemming) r.engine.configure({ stemming: config.stemming });
			if (config.ranks) r.setRanks(config.ranks);
			await r.open();
			return r;
		})());
};

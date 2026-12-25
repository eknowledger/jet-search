/**
 * The files worker's list, for tests of the window: the index's files, kept and sorted as the worker does
 * (`listFiles`), with its pins and lower ranks applied as the router applies them.
 */
import type { Ranks } from "../../src/pins/ranks";
import { type Listable, listFiles } from "../../src/files/worker/list";
import type { DocListReply, ListFilesAsk } from "../../src/files/worker/protocol";

export const workerList =
	(index: readonly Listable[], ranks: Ranks | null = null) =>
	(ask: ListFilesAsk): DocListReply => {
		const r = ask.plain ? null : (ranks?.without(ask.normal ?? []) ?? null);
		return {
			...listFiles(index, {
				keep: ask.keep,
				order: ask.order,
				limit: ask.limit,
				...(r ? { group: (p: string) => r.group(p) } : {}),
			}),
			ms: 0,
			listed: 0,
		};
	};

/** An index of the vault's files, each with its times and these pages. */
export const indexOf = (vault: Readonly<Record<string, { mtime: number; ctime: number }>>, pages = 4): Listable[] =>
	Object.entries(vault).map(([path, st]) => ({ path, mtime: st.mtime, ctime: st.ctime, pages }));

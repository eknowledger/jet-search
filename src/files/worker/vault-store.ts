import { opfsDir } from "./opfs";
import { postingFiles, withoutPostingFiles, withPostingFiles } from "./postings-files";
import { type DocStore, idbDocStore, memoryDocStore } from "./store";

/**
 * The vault's index store: IndexedDB, with the postings in files where they can be read synchronously
 * (else in IndexedDB too, read whole at open, and an index kept in files is not opened); in memory where
 * there is no IndexedDB. A failure of the files fails the open until the wait before the next one is at
 * its longest; the tries after that are the writer's last resort (`lastResort`), where it is taken for
 * files missing: the segments whose files fail are left out and their files read again, and where the
 * folder cannot be had or its check cannot be made, the postings go to IndexedDB. Files that work are used as ever.
 * `onTaken`: a newer version of the plugin took the database, so this store can write no more.
 */
export const vaultStore = async (
	vaultId: string,
	{ idb, lastResort = false, onTaken }: { idb: IDBFactory | undefined; lastResort?: boolean; onTaken: () => void },
): Promise<DocStore> => {
	if (!idb) return memoryDocStore();
	const dir = await opfsDir(vaultId).catch((e: unknown) => {
		if (lastResort) return null;
		throw e;
	});
	const store = idbDocStore(vaultId, idb, onTaken);
	return dir
		? withPostingFiles(store, postingFiles(dir), { lastResort })
		: withoutPostingFiles(store, { lastResort });
};

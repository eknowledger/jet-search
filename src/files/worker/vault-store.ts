import { opfsDir } from "./opfs";
import { postingFiles, withoutPostingFiles, withPostingFiles } from "./postings-files";
import { type DocStore, idbDocStore, memoryDocStore } from "./store";

/**
 * The vault's index store: IndexedDB, with the postings in files where they can be read synchronously
 * (else in IndexedDB too, read whole at open, and an index kept in files is not opened); in memory where
 * there is no IndexedDB. As a last resort (the index failed to open again and again), files are not
 * looked at: the postings go to IndexedDB, and segments whose postings are in files are read again.
 * `onTaken`: a newer version of the plugin took the database, so this store can write no more.
 */
export const vaultStore = async (
	vaultId: string,
	{ idb, lastResort = false, onTaken }: { idb: IDBFactory | undefined; lastResort?: boolean; onTaken: () => void },
): Promise<DocStore> => {
	if (!idb) return memoryDocStore();
	const dir = lastResort ? null : await opfsDir(vaultId);
	const store = idbDocStore(vaultId, idb, onTaken);
	return dir ? withPostingFiles(store, postingFiles(dir)) : withoutPostingFiles(store, { lastResort });
};

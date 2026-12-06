import type { FileDir } from "./postings-files";
import { DB_PREFIX } from "./store";

/**
 * The vault's folder for postings files in the origin's private file system, read with synchronous
 * handles in the doc worker. The origin is shared by every vault, so the folder is named as the
 * vault's database is (`jet-docs/<vaultId>`). Several windows may read one file at once (read-only
 * handles); a file one of them holds open cannot be removed.
 */

/** What of the origin's private file system the index uses (not in the DOM types). */
type SyncHandle = {
	read(into: Uint8Array, opts: { at: number }): number;
	write(bytes: Uint8Array, opts: { at: number }): number;
	truncate(size: number): void;
	getSize(): number;
	flush(): void;
	close(): void;
};
type FileHandle = { createSyncAccessHandle(opts?: { mode: "readwrite" | "read-only" }): Promise<SyncHandle> };
type DirHandle = {
	getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirHandle>;
	getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileHandle>;
	removeEntry(name: string): Promise<void>;
	keys(): AsyncIterable<string>;
};

const notFound = (e: unknown): boolean => e instanceof DOMException && e.name === "NotFoundError";

/** A file opened only to check how the file system shares files, removed after (named as no segment's is). */
const CHECK_FILE = "read-check";

/**
 * Whether two read-only handles can be open on one file at once, as windows reading the index together
 * need: not where `mode` is ignored (a read-only handle then holds its file alone) or where a file has one
 * handle at a time (WebKit).
 */
const sharedReads = async (dir: DirHandle): Promise<boolean> => {
	const file = await dir.getFileHandle(CHECK_FILE, { create: true });
	const first = await file.createSyncAccessHandle({ mode: "read-only" });
	try {
		(await file.createSyncAccessHandle({ mode: "read-only" })).close();
		return true;
	} catch {
		return false;
	} finally {
		first.close();
		// Another window checking at the same time may hold it: the last one removes it.
		await dir.removeEntry(CHECK_FILE).catch(() => undefined);
	}
};

/**
 * The vault's folder, or null where there are no synchronous file reads (no such file system, not a
 * worker) or several windows cannot read one file at once: the postings then stay in IndexedDB.
 */
export const opfsDir = async (vaultId: string): Promise<FileDir | null> => {
	if (typeof navigator.storage?.getDirectory !== "function" || !("FileSystemSyncAccessHandle" in self)) return null;
	let dir: DirHandle;
	try {
		const top = (await navigator.storage.getDirectory()) as unknown as DirHandle;
		const root = await top.getDirectoryHandle(DB_PREFIX, { create: true });
		dir = await root.getDirectoryHandle(encodeURIComponent(vaultId), { create: true });
		if (!(await sharedReads(dir))) return null;
	} catch {
		return null;
	}
	return {
		async names() {
			const out: string[] = [];
			for await (const name of dir.keys()) out.push(name);
			return out;
		},
		async create(name) {
			const h = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
			try {
				h.truncate(0);
			} catch (e) {
				h.close();
				throw e;
			}
			return {
				write(bytes, at) {
					if (h.write(bytes, { at }) !== bytes.length)
						throw new Error("a files index postings file not written whole");
				},
				flush: () => h.flush(),
				close: () => h.close(),
			};
		},
		async open(name) {
			try {
				const h = await (await dir.getFileHandle(name)).createSyncAccessHandle({ mode: "read-only" });
				let size: number;
				try {
					size = h.getSize();
				} catch (e) {
					h.close();
					throw e;
				}
				return { size, read: (into, at) => h.read(into, { at }), close: () => h.close() };
			} catch (e) {
				// Missing: none. Held by a handle that writes it, or any other failure, is not a missing file:
				// it is thrown, so its segment is never dropped for it.
				if (notFound(e)) return null;
				throw e;
			}
		},
		async remove(name) {
			try {
				await dir.removeEntry(name);
				return true;
			} catch (e) {
				if (notFound(e)) return true;
				// Held open, here or in another window: removed later.
				return false;
			}
		},
	};
};

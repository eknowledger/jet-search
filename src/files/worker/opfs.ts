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
/** Refused because another handle holds the file. */
const held = (e: unknown): boolean => e instanceof DOMException && e.name === "NoModificationAllowedError";

/**
 * Files opened only to check how the file system shares files, each check its own (named as no segment's
 * is): two windows checking at once never remove each other's file as it is opened.
 */
const CHECK_PREFIX = "read-check-";
/** Checks made when another window removes this one's file, or holds it, as it opens it (it sweeps leftovers). */
const CHECK_TRIES = 3;

/**
 * Whether two read-only handles can be open on one file at once, as windows reading the index together
 * need: not where `mode` is ignored (a read-only handle then holds its file alone) or where a file has one
 * handle at a time (WebKit). Throws when the check cannot be made: only a second handle refused says no.
 */
const sharedReads = async (dir: DirHandle): Promise<boolean> => {
	for (let tries = 1; ; tries++) {
		const name = `${CHECK_PREFIX}${Math.random().toString(36).slice(2)}`;
		const file = await dir.getFileHandle(name, { create: true });
		let first: SyncHandle;
		try {
			first = await file.createSyncAccessHandle({ mode: "read-only" });
		} catch (e) {
			// Removed by another window's sweep before it was open, or held by it as it removes it: checked
			// again with another file (one left held is swept later).
			if ((notFound(e) || held(e)) && tries < CHECK_TRIES) continue;
			throw e;
		}
		try {
			(await file.createSyncAccessHandle({ mode: "read-only" })).close();
			return true;
		} catch {
			return false;
		} finally {
			first.close();
			await dir.removeEntry(name).catch(() => undefined);
		}
	}
};

/** Remove the files of checks a window left behind (killed during one); one still open stays. */
const sweepChecks = async (dir: DirHandle): Promise<void> => {
	const names: string[] = [];
	for await (const name of dir.keys()) if (name.startsWith(CHECK_PREFIX)) names.push(name);
	for (const name of names) await dir.removeEntry(name).catch(() => undefined);
};

/**
 * The vault's folder, or null where there are no synchronous file reads (no such file system, not a
 * worker) or several windows cannot read one file at once: the postings then stay in IndexedDB. Throws
 * when the folder cannot be had or the check cannot be made (the open fails, and is tried again): a file
 * system whose files can be shared is never taken for one whose cannot.
 */
export const opfsDir = async (vaultId: string): Promise<FileDir | null> => {
	if (typeof navigator.storage?.getDirectory !== "function" || !("FileSystemSyncAccessHandle" in self)) return null;
	const top = (await navigator.storage.getDirectory()) as unknown as DirHandle;
	const root = await top.getDirectoryHandle(DB_PREFIX, { create: true });
	const dir = await root.getDirectoryHandle(encodeURIComponent(vaultId), { create: true });
	const shared = await sharedReads(dir);
	await sweepChecks(dir).catch(() => undefined);
	if (!shared) return null;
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
				// Missing: none. Any other refusal is thrown: held by a handle that writes it (tried again, its
				// segment kept) or not readable (its segment read again), as the postings files tell apart.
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

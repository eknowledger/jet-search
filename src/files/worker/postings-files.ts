import { sectionsOf } from "../engine/segment";
import { filePostings, type PostingFile, type PostingSource, ReadBuffer, readView } from "../engine/source";
import { current } from "../engine/upgrade";
import type { Commit, DocStore, Opened } from "./store";
import { wait } from "./timers";

/**
 * Segments' postings as files, one per segment, so a query reads the few lists it needs and the rest of
 * the index alone stays in memory. A file is the postings, then a trailer: a mark, their byte length and
 * a check of the segment's buffer, so a file cut short, or another segment's, is never read as its own.
 *
 * The writer writes and flushes a segment's file before the commit that names it: a crash leaves a file
 * no commit names (removed at the next open), never a commit naming a missing or partial file. No file
 * a stored segment names is written over: a new segment's id goes on past every id stored, and a segment
 * rewritten from an earlier layout keeps its id but named no file before. A commit that removes segments
 * is on disk before their files are removed. A file still open (in this window until a merge lets go of
 * it, or in another window reading the index) cannot be removed: it is tried again at the next removal
 * and the next open. A file held by a handle that writes it is never taken for a missing one (the index
 * is not opened while it stays held); one that is there but cannot be read is left out as one cut short,
 * unless none of the files opened (a failure of the storage that may pass: the index is not opened, and
 * is tried again). Such failures fail the open until the writer's last resort, which takes them for
 * files missing.
 */

/** A file opened to read: its size, and reads at a position. */
export type ReadFile = PostingFile & { readonly size: number };

/** A new file being written: bytes at positions, then flushed to disk and closed. */
export type WriteFile = { write(bytes: Uint8Array, at: number): void; flush(): void; close(): void };

/** The folder the files are kept in, as the origin's private file system gives one. */
export type FileDir = {
	names(): Promise<string[]>;
	/** A file to write, empty (one of that name emptied). */
	create(name: string): Promise<WriteFile>;
	/**
	 * A file to read, null when there is none (thrown when it is there but cannot be opened); several may
	 * read one file at once.
	 */
	open(name: string): Promise<ReadFile | null>;
	/** Remove a file (none there is fine): false while it is open, here or in another window. */
	remove(name: string): Promise<boolean>;
};

export type PostingFiles = {
	/** Write segment `id`'s postings with `check`, flushed before it resolves; `pace` gives queries turns. */
	write(id: number, postings: PostingSource, check: number, pace: () => Promise<void>): Promise<void>;
	/**
	 * Segment `id`'s postings read from its file: null when it is missing or is not these postings. Thrown
	 * while a handle that writes it holds it, and as `UnreadableFile` when it is there but cannot be read.
	 */
	open(id: number, byteLength: number, check: number): Promise<PostingSource | null>;
	/** The segments with a file. */
	ids(): Promise<number[]>;
	/** Remove the files of these segments (and any left from before); those still open stay till later. */
	remove(ids: readonly number[]): Promise<void>;
	/** Remove every file (those still open stay till later). */
	clear(): Promise<void>;
};

/** The trailer: a mark, the postings' byte length, the check, and a word kept zero. */
const TRAILER = 16;
const MARK = 0x3150444a; // "JDP1"
/** Bytes written at once: 1 MB copies in well under a millisecond, so queries get their turns between. */
const WRITE_BYTES = 1 << 20;

/** A file refused because a handle that writes it holds it (the one refusal tried again). */
const heldError = (e: unknown): boolean => e instanceof DOMException && e.name === "NoModificationAllowedError";

/** A postings file that is there but cannot be read: refused for another reason, or its trailer unreadable. */
export class UnreadableFile extends Error {
	constructor(cause: unknown) {
		super("Jet Search: a files index postings file cannot be read", { cause });
	}
}

const nameOf = (id: number): string => `${id}.postings`;
const idOf = (name: string): number | null => {
	const m = /^(\d+)\.postings$/.exec(name);
	return m ? Number(m[1]) : null;
};

/**
 * A check of a segment's buffer, which its postings file carries: FNV-1a over its header (counts and
 * every section's length) and its dictionary's blocks (where each block's postings start).
 */
export const postingsCheck = (head: ArrayBuffer): number => {
	const s = sectionsOf(head);
	const words = [s.header, s.tables().dict.blocks];
	let h = 0x811c9dc5;
	for (const w of words)
		for (let i = 0; i < w.length; i++) {
			h ^= w[i] as number;
			h = Math.imul(h, 0x01000193);
		}
	return h >>> 0;
};

const trailer = (byteLength: number, check: number): Uint8Array => {
	const t = new Uint8Array(TRAILER);
	const v = new DataView(t.buffer);
	v.setUint32(0, MARK, true);
	v.setUint32(4, byteLength, true);
	v.setUint32(8, check, true);
	return t;
};

/** Postings files in `dir`, read into one buffer for them all. */
export const postingFiles = (dir: FileDir, buffer = new ReadBuffer()): PostingFiles => {
	const ids = async (): Promise<number[]> => {
		const out: number[] = [];
		for (const name of await dir.names()) {
			const id = idOf(name);
			if (id !== null) out.push(id);
		}
		return out;
	};
	/** Files that could not be removed yet (still open somewhere). */
	const later = new Set<number>();
	const removeAll = async (ids: Iterable<number>): Promise<void> => {
		for (const id of ids) {
			if (await dir.remove(nameOf(id))) later.delete(id);
			else later.add(id);
		}
	};
	return {
		async write(id, postings, check, pace) {
			const file = await dir.create(nameOf(id));
			try {
				const n = postings.byteLength;
				for (let at = 0; at < n; at += WRITE_BYTES) {
					file.write(readView(postings, at, Math.min(n, at + WRITE_BYTES)), at);
					await pace();
				}
				file.write(trailer(n, check), n);
				file.flush();
			} finally {
				file.close();
			}
		},
		async open(id, byteLength, check) {
			let file: ReadFile | null;
			try {
				file = await dir.open(nameOf(id));
			} catch (e) {
				// Held by a handle that writes it: thrown as it is, its segment kept. Any other refusal (damaged
				// storage, or a failure that passes) is a file that cannot be read.
				throw heldError(e) ? e : new UnreadableFile(e);
			}
			if (!file) return null;
			const t = new Uint8Array(TRAILER);
			let ok: boolean;
			try {
				ok =
					file.size === byteLength + TRAILER &&
					file.read(t, byteLength) === TRAILER &&
					t.join() === trailer(byteLength, check).join();
			} catch (e) {
				file.close();
				throw new UnreadableFile(e);
			}
			if (ok) return filePostings(file, byteLength, buffer);
			file.close();
			return null;
		},
		ids,
		async remove(gone) {
			await removeAll(new Set([...later, ...gone]));
		},
		async clear() {
			await removeAll(await ids());
		},
	};
};

/** What tells one stored index from the next: when it changed, and its segments. */
const versionOf = (o: Opened): string => `${o.manifest?.updatedAt ?? 0}:${o.manifest?.segments.join(",") ?? ""}`;

/**
 * Times a window opens the index when a postings file is missing, before it does without it (it opens
 * again only while the index changes), or is held by a handle that writes it, before it gives up.
 */
const OPEN_TRIES = 3;
/**
 * Wait before opening again when a handle that writes a file holds it. The writer closes each file before
 * the commit that names it, so no window opening the index should meet one; the tries only guard against
 * a handle elsewhere, and the index is not opened while the file stays held, its segment never dropped
 * for it but at the writer's last resort.
 */
const BUSY_WAIT_MS = 100;

/** A file that cannot be read as none; any other failure thrown. */
const keptIfUnreadable = (e: unknown): null => {
	if (e instanceof UnreadableFile) return null;
	throw e;
};

/** Every segment's postings opened there let go of (an open read again, or given up). */
const closeAll = (o: Opened): void => {
	for (const s of o.segments.values()) s.postings?.close();
};

/** What segment `buffer`'s postings file must hold: null for a buffer of an earlier layout, or one that cannot be read. */
const wantedOf = (buffer: ArrayBuffer): { byteLength: number; check: number } | null => {
	try {
		return current(buffer) ? { byteLength: sectionsOf(buffer).postingBytes, check: postingsCheck(buffer) } : null;
	} catch {
		// Cut short, or not a files segment.
		return null;
	}
};

/**
 * `store` with its segments' postings in `files`: each commit's written and flushed before it, those of
 * the segments it removes removed after it; read from their files at open, a file missing, not its
 * segment's or that cannot be read (while some others open), or a segment whose buffer cannot be read,
 * given as no postings (the segment is then left out and its files read again). Files no live segment
 * names are orphans, which the writer removes. Any other failure of the files fails the open, except as
 * the writer's last resort (`lastResort`): the segments whose files failed are then left out as well, as
 * for files missing, and a folder that cannot be listed has no orphans.
 */
export const withPostingFiles = (
	store: DocStore,
	files: PostingFiles,
	{ lastResort = false }: { lastResort?: boolean } = {},
): DocStore => {
	/**
	 * Postings of each current segment opened from its file: `all` false when one is missing or failed.
	 * `failure`, what fails the open: a file held by a handle that writes it, or one that cannot be read
	 * when none opened (a failure that refuses every file at once is not taken for damaged files, whose
	 * segments would be dropped, nor is it when one of them is missing too).
	 */
	const attach = async (o: Opened): Promise<{ all: boolean; failure: unknown }> => {
		let all = true;
		let opened = 0;
		let held: unknown = null;
		let unreadable: UnreadableFile | null = null;
		for (const [id, s] of o.segments) {
			if (s.postings) continue;
			// A buffer of an earlier layout holds its postings (it is rewritten at open); one that cannot be
			// read has none, and is left out.
			const want = wantedOf(s.buffer);
			if (!want) continue;
			try {
				s.postings = await files.open(id, want.byteLength, want.check);
			} catch (e) {
				if (e instanceof UnreadableFile) unreadable ??= e;
				else held ??= e;
				s.postings = null;
			}
			if (s.postings) opened++;
			else all = false;
		}
		return { all, failure: held ?? (opened === 0 ? unreadable : null) };
	};
	return {
		...store,
		async open() {
			/** The index as the last open with a file missing found it. */
			let missedIn: string | null = null;
			for (let tries = 1; ; tries++) {
				const o = await store.open();
				const { all, failure } = await attach(o);
				// A file held by a handle that writes it is not a missing one: it is tried again, and then the
				// index is not opened, its segment never dropped for it but at the last resort.
				const again = failure !== null && heldError(failure) && tries < OPEN_TRIES;
				if (failure !== null && (again || !lastResort)) {
					closeAll(o);
					if (again) {
						await wait(BUSY_WAIT_MS);
						continue;
					}
					throw new Error("Jet Search: a files index postings file cannot be opened", { cause: failure });
				}
				// A file missing: the index may have changed under this window as it opened (another window's
				// merge removes its parts' files after its commit), so it is opened again; not when it opened
				// as it did the last time (the file is gone).
				if (!all && tries < OPEN_TRIES && versionOf(o) !== missedIn) {
					missedIn = versionOf(o);
					closeAll(o);
					continue;
				}
				const live = new Set(o.manifest?.segments ?? []);
				const known = new Set([...o.segments.keys(), ...o.orphans]);
				const ids = await files.ids().catch((e: unknown) => {
					if (lastResort) return [];
					closeAll(o);
					throw e;
				});
				for (const id of ids) if (!live.has(id) && !known.has(id)) o.orphans.push(id);
				return o;
			}
		},
		async commit(c: Commit, pace = () => Promise.resolve()) {
			const puts = (c.putSegments ?? []).map(([id, s]) => ({ id, ...s, check: postingsCheck(s.head) }));
			try {
				for (const p of puts) if (p.postings) await files.write(p.id, p.postings, p.check, pace);
				await store.commit({ ...c, putSegments: puts.map((p) => [p.id, { head: p.head }]) });
			} catch (e) {
				await files.remove(puts.map((p) => p.id));
				throw e;
			}
			await files.remove(c.deleteSegments ?? []);
			const opened = new Map<number, PostingSource>();
			for (const p of puts) {
				// One that cannot be read is kept in memory, as it was written.
				const src =
					p.postings && (await files.open(p.id, p.postings.byteLength, p.check).catch(keptIfUnreadable));
				if (src) opened.set(p.id, src);
			}
			return opened;
		},
		async deleteSegments(ids) {
			await store.deleteSegments(ids);
			await files.remove(ids);
		},
		async clear() {
			await store.clear();
			await files.clear();
		},
	};
};

/**
 * `store` in a window that cannot read postings files (no such file system, or its files cannot be
 * shared), or whose folder for them cannot be had at the writer's last resort. An index whose segments
 * keep their postings in files is not opened there (the open fails, and is tried again): taken for one
 * whose postings are all missing, the writer would drop every segment and read every file again. As the
 * last resort it is opened so: those segments are left out, as for files missing, and their files read
 * again. A segment of this layout stored with none in the database has them in a file.
 */
export const withoutPostingFiles = (store: DocStore, { lastResort = false } = {}): DocStore => ({
	...store,
	async open() {
		const o = await store.open();
		if (lastResort) return o;
		for (const s of o.segments.values())
			if (!s.postings && wantedOf(s.buffer)) {
				closeAll(o);
				throw new Error(
					"Jet Search: the files index keeps its postings in files, which this window cannot read",
				);
			}
		return o;
	},
});

/**
 * What's new's recordings and screenshots: files in Jet's own repository, downloaded as the repository is at the
 * installed version's tag (which holds every release's files, so the releases carry only the plugin), only when the
 * window (or an earlier release in it) is opened, a few at a time, the page on screen's first, and kept in
 * IndexedDB, outside the vault, so the next window shows them at once. A file GitHub is too busy to send is asked
 * for again a little later (`withRetries`), then from a mirror of the repository at the same tag (jsDelivr). A
 * download is the file only when its size and SHA-256 are those the manifest records; anything else is a failed
 * download from that place. What is kept is removed at the next update (`purgeMedia`).
 *
 * A file is kept as its bytes and its type, not as a Blob: WebKit refuses a Blob in IndexedDB when its
 * storage is private.
 */
import { HttpError, TRIES, withRetries } from "../retry";
import { sha256 } from "../sha256";
import type { Media } from "./notes";
import { Queue } from "./queue";

const REPO = "https://raw.githubusercontent.com/eknowledger/jet-search";
const MIRROR = "https://cdn.jsdelivr.net/gh/eknowledger/jet-search";

/** A file's address: the repository at a tag, the folder every release's files are in, its name. No query, no id. */
export const mediaUrl = (tag: string, file: string): string => `${REPO}/${tag}/docs/media/whats-new/${file}`;
/** The same file from jsDelivr's copy of the repository at that tag, asked for only when GitHub did not send it. */
export const mirrorUrl = (tag: string, file: string): string => `${MIRROR}@${tag}/docs/media/whats-new/${file}`;

/** GitHub's tries before the mirror: enough for a moment's refusal, short of a wait when GitHub stays busy. */
export const GITHUB_TRIES = 3;
/** A request with no answer by then counts as none, so a stalled connection does not hold a turn. */
export const ANSWER_MS = 30_000;
/** Where a file is asked for, in this order, and how many times each. */
const SOURCES = [
	{ url: mediaUrl, tries: GITHUB_TRIES },
	{ url: mirrorUrl, tries: TRIES },
] as const;

export type MediaState = "none" | "loading" | "loaded" | "failed";

/** Downloads at once: enough to fill the page on screen, few enough not to crowd a busy server. */
export const AT_ONCE = 3;

export type MediaHost = {
	/** The body of a GET; throws when it does not come (an `HttpError` says why, and whether to ask again). */
	get(url: string): Promise<ArrayBuffer>;
	/** Resolves after `ms`: the wait before a file is asked for again. */
	wait(ms: number): Promise<void>;
	/** Where files are kept; null keeps nothing. */
	idb: IDBFactory | null;
	/** The tag files are downloaded at: the installed version. */
	ref: string;
	/** This vault's database. */
	dbName: string;
	/** A file was kept (so the next update knows there is something to remove). */
	kept(): void;
};

const STORE = "files";
const typeOf = (m: Media): string => (m.kind === "rec" ? "video/mp4" : "image/webp");
const keyOf = (version: string, m: Media): string => `${version}/${m.file}`;

/** Throws unless `bytes` is the file the manifest names: its size, then its SHA-256. */
const check = async (url: string, bytes: ArrayBuffer, m: Media): Promise<void> => {
	if (bytes.byteLength !== m.bytes) throw new Error(`${url}: ${bytes.byteLength} bytes, not ${m.bytes}`);
	if ((await sha256(bytes)) !== m.sha256) throw new Error(`${url}: not the file named`);
};

const req = <T>(r: IDBRequest<T>): Promise<T> =>
	new Promise((resolve, reject) => {
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
	});

/** Removes every file kept. */
export const purgeMedia = (idb: IDBFactory, name: string): Promise<void> =>
	new Promise((resolve) => {
		const r = idb.deleteDatabase(name);
		r.onsuccess = r.onerror = r.onblocked = () => resolve();
	});

export class MediaStore {
	private readonly states = new Map<string, MediaState>();
	private readonly blobs = new Map<string, Blob>();
	private readonly listeners = new Set<(version: string, m: Media) => void>();
	private readonly queue = new Queue(AT_ONCE);
	private closed = false;
	private db: Promise<IDBDatabase | null> | null = null;

	constructor(private readonly host: MediaHost) {}

	state(version: string, m: Media): MediaState {
		return this.states.get(keyOf(version, m)) ?? "none";
	}

	/** The file, once it has landed. */
	blob(version: string, m: Media): Blob | null {
		return this.blobs.get(keyOf(version, m)) ?? null;
	}

	/** Every file that is not loading or here yet: those kept are read at once, the others wait their turn. */
	fetch(version: string, media: readonly Media[]): void {
		for (const m of media) {
			const s = this.state(version, m);
			if (s === "none") void this.load(version, m);
		}
	}

	/** The page on screen: its files go ahead of every other one still waiting, in this order. */
	first(version: string, media: readonly Media[]): void {
		this.queue.first(media.map((m) => keyOf(version, m)));
	}

	retry(version: string, m: Media): void {
		if (this.state(version, m) === "failed") void this.load(version, m);
	}

	onChange(f: (version: string, m: Media) => void): () => void {
		this.listeners.add(f);
		return () => this.listeners.delete(f);
	}

	private set(version: string, m: Media, s: MediaState): void {
		this.states.set(keyOf(version, m), s);
		for (const f of this.listeners) f(version, m);
	}

	private async load(version: string, m: Media): Promise<void> {
		const key = keyOf(version, m);
		this.set(version, m, "loading");
		try {
			let bytes = await this.read(key);
			if (bytes?.byteLength !== m.bytes) {
				bytes = await this.download(key, m);
				// Its window closed before its turn: nothing was asked for, and the next window asks for it.
				if (bytes === null) {
					this.states.delete(key);
					return;
				}
				if (await this.write(key, { type: typeOf(m), bytes })) this.host.kept();
			}
			this.blobs.set(key, new Blob([bytes], { type: typeOf(m) }));
			this.set(version, m, "loaded");
		} catch {
			this.set(version, m, "failed");
		}
	}

	/**
	 * The file, in its turn: from GitHub, else from the mirror, each asked again while busy; null when its window
	 * closed before its turn. Throws the last place's failure when neither sent the file the manifest names.
	 */
	private async download(key: string, m: Media): Promise<ArrayBuffer | null> {
		if (!(await this.queue.take(key))) return null;
		try {
			let failed = new Error(`${key}: not downloaded`);
			for (const source of SOURCES) {
				if (this.closed) break;
				const url = source.url(this.host.ref, m.file);
				try {
					const bytes = await withRetries(() => this.answered(url), {
						wait: (ms) => this.host.wait(ms),
						stopped: () => this.closed,
						tries: source.tries,
					});
					// Another file than the manifest names is not asked for again from the same place.
					await check(url, bytes, m);
					return bytes;
				} catch (e) {
					failed = e instanceof Error ? e : new Error(String(e));
				}
			}
			throw failed;
		} finally {
			this.queue.give();
		}
	}

	/** A GET that has not answered within `ANSWER_MS` is no answer; what it brings later is left. */
	private answered(url: string): Promise<ArrayBuffer> {
		const late = this.host.wait(ANSWER_MS).then(() => Promise.reject(new HttpError(url, null)));
		// The race's loser must not be an unhandled rejection.
		late.catch(() => {});
		return Promise.race([this.host.get(url), late]);
	}

	private open(): Promise<IDBDatabase | null> {
		const idb = this.host.idb;
		this.db ??= idb
			? new Promise((resolve) => {
					const r = idb.open(this.host.dbName, 1);
					r.onupgradeneeded = () => {
						if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
					};
					r.onsuccess = () => {
						// Removing the files (the next update) must not wait for a window still open.
						r.result.onversionchange = () => r.result.close();
						resolve(r.result);
					};
					// No database (a browser that refuses one): nothing is kept, everything is downloaded.
					r.onerror = () => resolve(null);
				})
			: Promise.resolve(null);
		return this.db;
	}

	private async read(key: string): Promise<ArrayBuffer | null> {
		const db = await this.open();
		if (!db) return null;
		try {
			const v = (await req(db.transaction(STORE, "readonly").objectStore(STORE).get(key))) as
				| { bytes?: ArrayBuffer }
				| undefined;
			return v?.bytes ?? null;
		} catch {
			return null;
		}
	}

	/** Keep a file; false when it could not be kept (no database, no room), which only means a new download later. */
	private async write(key: string, value: { type: string; bytes: ArrayBuffer }): Promise<boolean> {
		const db = await this.open();
		if (!db) return false;
		return new Promise((resolve) => {
			try {
				const t = db.transaction(STORE, "readwrite");
				t.objectStore(STORE).put(value, key);
				t.oncomplete = () => resolve(true);
				t.onerror = t.onabort = () => resolve(false);
			} catch {
				resolve(false);
			}
		});
	}

	/**
	 * The window closed: its listeners go, and no file is asked for again or for the first time. The connection
	 * stays, so a download still on its way is kept; it closes itself when the files are to be removed.
	 */
	close(): void {
		this.closed = true;
		this.listeners.clear();
		this.queue.stop();
	}
}

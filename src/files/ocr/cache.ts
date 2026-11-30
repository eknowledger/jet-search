/**
 * OCR results by content: the SHA-256 of a picture's bytes (an image file, or a scanned page's image),
 * with the engine and models that read it. A picture is read once; a copy, a renamed file or a rebuilt
 * index finds its text here. Kept in IndexedDB, outside the vault, in a database of its own.
 */

export type OcrCached = {
	text: string;
	/** Mean confidence, 0 to 1. */
	conf: number;
	/** The engine and models that read it, for example "tesseract:eng" or "ppocr:v6". */
	engine: string;
	/** The checker found no text (nothing was read). */
	noText?: boolean;
	/** When it was read (ms since 1970). */
	at: number;
};

export type OcrCache = {
	get(key: string): Promise<OcrCached | undefined>;
	put(key: string, value: OcrCached): Promise<void>;
	clear(): Promise<void>;
};

/**
 * Bump when the OCR output for the same picture and route changes: older entries are not used, and pages
 * the files index has from an older OCR are read again. 2: right-to-left lines in reading order. 3: Tesseract
 * on pictures of pages only for the scripts PP-OCR read on them. 4: a picture read poorly is read upside down too, and a wide one sideways.
 */
export const OCR_VERSION = 4;

/**
 * Bump when what is kept of the same OCR output changes (the cache stays good, the pages are committed again).
 * 1: a page read with too little confidence is kept out.
 */
const KEEP_VERSION = 1;

/**
 * A page OCR read with less confidence than this is no text (measured: pages in a script none of the models
 * read, Tamil, Thai, Hindi or Hebrew read with Latin, Arabic or Syriac, score 0.47–0.62 and come out as junk
 * that false-matches; clean pages in a script read score 0.74 and up).
 */
export const OCR_KEEP_CONF = 0.65;

/** What reads pages now: OCR's version and the models the languages pick. Pages read otherwise are read again. */
export const ocrSignature = (plan: { tess: readonly string[]; rec: readonly string[] }): string =>
	`${OCR_VERSION}.${KEEP_VERSION}|${plan.tess.join("+")}|${plan.rec.join("+")}`;

export const cacheKey = (contentSha: string, route: string): string => `${OCR_VERSION}|${route}|${contentSha}`;

export class MemoryOcrCache implements OcrCache {
	readonly map = new Map<string, OcrCached>();
	get(key: string): Promise<OcrCached | undefined> {
		return Promise.resolve(this.map.get(key));
	}
	put(key: string, value: OcrCached): Promise<void> {
		this.map.set(key, value);
		return Promise.resolve();
	}
	clear(): Promise<void> {
		this.map.clear();
		return Promise.resolve();
	}
}

const STORE = "ocr";

const req = <T>(r: IDBRequest<T>): Promise<T> =>
	new Promise((resolve, reject) => {
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
	});

/** The cache in IndexedDB (works in a worker). One database per vault: its name carries the vault's id. */
export class IdbOcrCache implements OcrCache {
	private db: Promise<IDBDatabase> | null = null;
	constructor(
		readonly name: string,
		private readonly idb: IDBFactory = indexedDB,
	) {}

	private open(): Promise<IDBDatabase> {
		this.db ??= new Promise((resolve, reject) => {
			const r = this.idb.open(this.name, 1);
			r.onupgradeneeded = () => {
				if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
			};
			r.onsuccess = () => resolve(r.result);
			r.onerror = () => reject(r.error ?? new Error("IndexedDB open failed"));
		});
		return this.db;
	}

	async get(key: string): Promise<OcrCached | undefined> {
		const db = await this.open();
		return (await req(db.transaction(STORE, "readonly").objectStore(STORE).get(key))) as OcrCached | undefined;
	}

	async put(key: string, value: OcrCached): Promise<void> {
		const db = await this.open();
		await req(db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key));
	}

	async clear(): Promise<void> {
		const db = await this.open();
		await req(db.transaction(STORE, "readwrite").objectStore(STORE).clear());
	}

	close(): void {
		void this.db?.then((d) => d.close());
		this.db = null;
	}
}

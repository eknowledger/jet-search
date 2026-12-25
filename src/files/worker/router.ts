import { hebrewAbbreviations, runPhrases } from "../../engine/analyzer";
import { parseQuery, typingWord, withEither } from "../../engine/query";
import { cutExcerpt, cutHitLines, hasPhrase } from "../../excerpt/excerpt";
import { DocEngine, type DocEngineState } from "../engine/engine";
import { type DocFileInput, DocSegment, UnitKind } from "../engine/segment";
import { docInput, docInputSteps } from "../engine/input";
import { memoryPostings } from "../engine/source";
import { current, upgradable, upgradeSteps } from "../engine/upgrade";
import { type KeyedList, keysOf, unionKeys } from "../engine/steps";
import { FALLBACK_MAX_BYTES, limitsFor, readCost, readsByRanges, sizeLimit } from "../pool/budget";
import { calibrate, type Estimate, estimateWork, readMs } from "../pool/estimate";
import { inProcessWorker } from "../pool/local";
import { ExtractionPool, type Extractor } from "../pool/pool";
import type { ExtractOutcome } from "../pool/protocol";
import { type SkipReason, stateOfReason } from "../pool/reasons";
import { kindCode, kindName } from "../readers/kinds";
import type { FileReader, FileReadResult, FileUnit, ReadLimits } from "../readers/types";
import type {
	DocExcerpt,
	DocFileState,
	DocHitOut,
	DocItem,
	DocListReply,
	DocQueryReply,
	DocStats,
	OcrCommit,
	OcrTodo,
	SkippedFile,
} from "./protocol";
import { ReadQueue } from "./queue";
import type { Commit, DocStore, FileRow, Manifest, Opened, SegmentRecord, StoredSegment } from "./store";
import { wordsFor } from "../meaning/question";
import { isQuestion } from "../../meaning/question";
import { FIRST_SCRIPT_LETTER, type FoundLang, LanguageCount } from "../ocr/detect";
import { MeaningRoute } from "../meaning/route";
import { chunkOf, chunkStarts, packChunk, type StoredUnit, textChunks, unpackText } from "./textstore";
import { timers, wait } from "./timers";
import { Ranks, type RankLists } from "../../pins/ranks";
import type { Sort } from "../../modal/jet-modal";
import type { FileKeep } from "../keep";
import { type Listable, listFiles } from "./list";

/**
 * The doc worker's logic, without the Worker object (tests drive it directly): the files table and
 * its states, the durable job queue, reading files through the reader registry, building and merging
 * segments in small steps, and committing each batch in one transaction. Queries are answered from
 * the engine between steps.
 *
 * States: queued → reading → indexed | failed | skipped. Files are read by the extraction pool, up to
 * its size at once. Before a file goes to the pool its row is written "in flight" (the write-ahead
 * marker); the marker is cleared once the pool answers. A row still in flight when the doc worker
 * opens was being read when the worker, the pool or the whole window died: it is read again alone
 * (so nothing else is blamed), and a second death leaves it out as "crashed". A file the watchdog
 * stopped is treated the same way. Left-out files are read again when their size, mtime or reader
 * version changes, or when the user retries.
 */

/**
 * Bump when the index layout or what goes into it changes: an older index is cleared and rebuilt (one whose
 * segments only changed layout is rewritten at open, see `UPGRADABLE_VERSION`).
 * 2: the words as notes now index them (digits of every script as 0 to 9, a hamza before و on a و seat, the
 * Arabic article only on a plain alef, Hebrew abbreviations and prefixes, Persian
 * words joined by a zero-width non-joiner also in parts, ä ö ü also as ae oe ue, traditional Chinese as
 * simplified).
 * 3: a file's author, subject and keywords in a unit of their own, apart from its name and title.
 * 4: the words as notes now index them (Cyrillic й, Persian heh, Hebrew final letters, Devanagari nasals, Lao
 * ຼ, Chinese forms, elision, Vietnamese tones, kana, Thai sara am, checksums, Persian and Arabic spellings).
 * 5: an Office or EPUB file's author, publisher and description in the properties unit too.
 * 6: each file's languages, for word forms.
 * 7: the terms in blocks read from the bytes (not decoded at open), and the terms found by their ending.
 * 8: the postings kept apart from the segments' buffers, in files of their own where there can be such.
 */
export const DOC_INDEX_VERSION = 8;
/** An index of these versions is rewritten in this one at open (its segments' layout), not read again. */
const UPGRADABLE_VERSIONS: readonly number[] = [6, 7];
/**
 * After this long without a query the engine lets go of its query scratch; the next query makes it again.
 * That costs the first query after a pause about 1 ms at 65,000 pages (1.8 MB of scratch), 5 ms at a
 * million (26 MB) and 14 ms at 3 million (78 MB): little beside the memory an index left alone keeps.
 */
export const REST_MS = 60_000;
/** Rows recorded per step of a catch-up or a change: 2,000 at once held a query for about 20 ms. */
const UPSERT_STEP = 250;

/** Words the languages walk takes between looks at the clock: about 1.5 ms of them on 2 million terms. */
const LANGS_STEP = 1000;
/** Files read per segment, and terms, at most: a batch is committed when either is reached. */
const BATCH_FILES = 64;
const BATCH_TERMS = 250_000;
/** Crashes (or watchdog stops) while reading one file before it is left out. */
const MAX_ATTEMPTS = 2;
/** After a query, one file is read at a time for this long (slower while typing, never stopped). */
export const HOLD_MS = 150;
/** Files whose text is checked for a search's phrases, at most; and the text read whole for it, at most. */
const PHRASE_FILES = 60;
const PHRASE_TEXT = 8_000_000;

/**
 * What a search asks to find as written, in order: its quoted phrases; each run of Chinese or Japanese
 * characters of three or more (indexed as overlapping pairs, which alone would match "東京市、京都市" for 東京都);
 * and each date, time or figure in parts ("2020-06-20", "00:22:03", "34.90"), indexed as its numbers.
 */
export const phrasesOf = (typed: string): string[] => {
	// A " inside a Hebrew abbreviation (דו"ח) is part of the word, not a quote.
	const text = hebrewAbbreviations(typed);
	const quoted = [...text.matchAll(/["“”«»]([^"“”«»]+)["“”«»]/gu)].map((m) => (m[1] ?? "").trim()).filter(Boolean);
	const rest = text.replace(/["“”«»][^"“”«»]*["“”«»]/gu, " ");
	// Chinese, Japanese and Thai stretches stand together, as written (without a verb ending or particle).
	const runs = runPhrases(rest);
	return [...quoted, ...runs];
};

/** Decoded text chunks kept for excerpts (Tab through a file's pages reads one chunk). */
const CHUNK_CACHE = 16;
/** A PDF's row kind: its page in the preview is drawn, every place of the words marked. */
const PDF = kindCode("pdf");

/** What the router needs of the readers: which one takes an extension, and its version. No code. */
export type ReaderCatalog = { forFile(ext: string): { id: string; version: number } | null };

/** A catalog from the readers' list the extraction workers sent. */
export const catalogOf = (readers: ReadonlyArray<{ id: string; version: number; exts: readonly string[] }>) => {
	const byExt = new Map<string, { id: string; version: number }>();
	for (const r of readers) for (const e of r.exts) if (!byExt.has(e)) byExt.set(e, { id: r.id, version: r.version });
	return { forFile: (ext: string) => byExt.get(ext.toLowerCase()) ?? null };
};

export type DocRouterDeps = {
	store: DocStore;
	/** The readers by extension. Without a pool it must also hold the readers themselves (`readers`). */
	registry: ReaderCatalog & { readers?: readonly FileReader[] };
	/** The extraction pool. Without one, files are read on this thread with `fetch` (tests). */
	pool?: Extractor;
	/** The file's bytes, from the URL discovery gave (only without a pool). */
	fetch?: (url: string) => Promise<Uint8Array>;
	/** The main thread's read of a file the pool could not fetch (below 50 MB). */
	readBinary?: (path: string) => Promise<ArrayBuffer>;
	/** Whether a file is stored online only (the window looks, before any read): such a file waits for sync. */
	onlineOnly?: (path: string) => Promise<boolean>;
	/** Give the event loop a turn so messages (queries) are answered between steps. */
	yieldNow?: () => Promise<void>;
	now?: () => number;
	/** Budget overrides for every file (tests, settings). */
	limits?: Partial<ReadLimits>;
	/** Longest stretch of work between turns, in ms. */
	budgetMs?: number;
	/** "Skip files larger than", in bytes (never more than `HARD_MAX_FILE_BYTES` is read). */
	maxFileBytes?: number;
	/** The older formats are on (embedded legacy documents are read too). */
	legacy?: boolean;
	/** Never index: paths whose text is not read (their names stay searchable). */
	never?: readonly string[];
	/** The index's state moved on (a commit, a pause, the work stopped): the worker tells the window. */
	onProgress?: () => void;
	batchFiles?: number;
	batchTerms?: number;
	/** Work steps per build or merge step (smaller: shorter steps). */
	chunk?: number;
	/** False in a window that is not the vault's writer: it answers queries and writes nothing. */
	writer?: boolean;
	/** Call `fn` in about `ms` (the engine's scratch is let go once queries stop). */
	later?: (fn: () => void, ms: number) => void;
};

type Parsed = {
	row: FileRow;
	input: DocFileInput;
	units: FileUnit[];
	signature: string;
	textOnly: boolean;
	/** Indexed in part: why (over-text, no-text, ocr-needed). */
	reason?: SkipReason;
	pages: number;
	/** Pages only OCR reads, those it has done, and the properties kept for indexing again with their text. */
	ocr?: number[];
	ocrDone?: number[];
	ocrSig?: string;
	meta?: FileRow["meta"];
};

/** The properties a file with pages for OCR keeps on its row. */
const keptMeta = (m: FileReadResult["meta"]): FileRow["meta"] => {
	const out: NonNullable<FileRow["meta"]> = {};
	for (const k of ["title", "author", "subject", "keywords"] as const) if (m[k]) out[k] = m[k];
	return out;
};

const extOf = (path: string): string => {
	const name = path.split("/").pop() ?? path;
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The reader part of a signature (`size:mtime:reader@version`). */
const readerPart = (sig: string): string => sig.split(":").slice(2).join(":");

/** Readers whose text depends on the older formats' setting: they read the legacy documents embedded in them. */
const EMBEDS_LEGACY = new Set(["docx", "xlsx", "pptx"]);

/**
 * What a file's vectors by meaning are made from: its read, and the pages OCR has read on it since (their
 * text is the file's too, so the file is embedded again when they come).
 */
const meaningSignature = (r: FileRow): string =>
	r.ocrDone?.length ? `${r.signature}|ocr ${r.ocrSig ?? ""} ${r.ocrDone.join(",")}` : r.signature;

/** A reader as a signature has it: id and version, and "+legacy" when it read embedded legacy documents. */
const readerSig = (r: { id: string; version: number }, legacy: boolean): string =>
	`${r.id}@${r.version}${legacy && EMBEDS_LEGACY.has(r.id) ? "+legacy" : ""}`;

/** Why a file read well is still only partly searchable. */
const partReason = (r: FileReadResult): SkipReason | undefined => {
	if (r.ocrPages?.length || r.flags.includes("needs-ocr")) return "ocr-needed";
	if (!r.units.some((u) => u.n > 0 && (u.text.trim() || u.extra?.trim()))) return "no-text";
	if (r.flags.includes("truncated")) return "over-text";
	return undefined;
};

/** A segment to store, as the engine holds it. */
const recordOf = (seg: DocSegment): SegmentRecord => ({ head: seg.buffer, postings: seg.postings });

const statOf = (row: FileRow) => ({ fileId: row.id, path: row.path, kind: row.kind, mtime: row.mtime, size: row.size });

export class DocRouter {
	readonly engine = new DocEngine();
	private readonly rows = new Map<number, FileRow>();
	/** The pins and lower ranks the window sent; null: nothing pinned or lowered. */
	private ranks: Ranks | null = null;
	private readonly byPath = new Map<string, FileRow>();
	private readonly urls = new Map<string, string>();
	private manifest: Manifest = { version: DOC_INDEX_VERSION, segments: [], dead: [], nextFile: 1, nextSegment: 1 };
	private readonly segIds = new Map<DocSegment, number>();
	/** Name-only entries waiting for the next commit (new files, searchable by name before their text). */
	private names = new Map<number, DocFileInput>();
	/** New files came: their names are committed before any file is read. */
	private namesFirst = false;
	private batch: Parsed[] = [];
	private batchTerms = 0;
	/** Paths seen by the diff in progress. */
	private seen: Set<string> | null = null;
	private queue: ReadQueue | null = null;
	private opened: Promise<void> | null = null;
	private chain: Promise<unknown> = Promise.resolve();
	private working: Promise<void> | null = null;
	private stopped = false;
	private sliceStart = 0;
	private readonly pool: Extractor;
	/** Reads waiting in the pool or running. */
	private readonly inflight = new Set<Promise<void>>();
	/** A crash suspect is being read: nothing else starts. */
	private soloRunning = false;
	/** What the reads handed to the pool cost together (see `readCost`): no more than the pool's budget. */
	private inflightCost = 0;
	/** How many files passed each queued file that did not fit (see `ReadQueue`), across rebuilds of the queue. */
	private readonly passes = new Map<number, number>();
	/** Ranged reads work here; once they failed, every file is priced as read whole. */
	private rangesWork = true;
	/** Rows whose in-flight marker was cleared in memory: written with the next marker (or commit). */
	private cleared: FileRow[] = [];
	/** No new file starts before this (a query came). */
	private holdUntil = 0;
	/** This session's reads: measured and table times (the estimate's calibration), files done. */
	private readonly timing = { measured: 0, predicted: 0, files: 0, done: 0 };
	/** Decoded text chunks, most recent last: `fileId:chunk`. */
	private readonly chunkCache = new Map<string, StoredUnit[]>();
	private readonly d: Required<
		Omit<
			DocRouterDeps,
			"store" | "registry" | "fetch" | "pool" | "readBinary" | "onlineOnly" | "never" | "onProgress"
		>
	> &
		Pick<DocRouterDeps, "store" | "registry" | "fetch" | "pool" | "readBinary" | "onlineOnly" | "onProgress">;
	/** Never index rules, by path. */
	private neverPaths: Set<string>;
	/** Rebuild everything is under way: the old entries answer until each file's new one lands. */
	private rebuilding = false;
	/** Pause: no new file starts. */
	private paused = false;
	private updatedAt: number | null = null;
	/** Moves on when rows are written with no read to follow (`unread`): what a list finds changed (`stats().listed`). */
	private listed = 0;
	/** Find files by meaning (nothing while it is off). */
	readonly meaning: MeaningRoute;

	constructor(deps: DocRouterDeps) {
		this.d = {
			// A macrotask, so messages waiting in the worker are handled first (a worker has no window).
			yieldNow: () => wait(0),
			now: () => performance.now(),
			limits: {},
			budgetMs: 2,
			maxFileBytes: sizeLimit(),
			legacy: false,
			batchFiles: BATCH_FILES,
			batchTerms: BATCH_TERMS,
			chunk: 20_000,
			writer: true,
			later: (fn, ms) => timers().setTimeout(fn, ms),
			...deps,
		};
		this.neverPaths = new Set(deps.never ?? []);
		this.pool = deps.pool ?? this.localPool();
		// Find files by meaning: nothing while it is off (see `MeaningRoute`).
		this.meaning = new MeaningRoute({
			store: {
				readVectors: () => this.d.store.readVectors?.() ?? Promise.resolve([]),
				writeVectors: (put, drop) => this.d.store.writeVectors?.(put, drop) ?? Promise.resolve(),
				clearVectors: () => this.d.store.clearVectors?.() ?? Promise.resolve(),
			},
			text: async (id) => unpackText(await this.d.store.readText(id)),
			indexed: () =>
				[...this.rows.values()]
					.filter((r) => r.state === "indexed")
					.map((r) => ({ id: r.id, signature: meaningSignature(r), ...(r.pages ? { pages: r.pages } : {}) })),
			signature: (id) => {
				const r = this.rows.get(id);
				return r?.state === "indexed" ? meaningSignature(r) : undefined;
			},
			busy: () => !!this.working || this.stopped,
			yieldNow: () => this.d.yieldNow(),
			now: () => this.d.now(),
			budgetMs: this.d.budgetMs,
			writer: this.d.writer,
			onProgress: () => this.d.onProgress?.(),
		});
	}

	/** Without a pool: the readers run on this thread, from bytes this router fetches (tests). */
	private localPool(): Extractor {
		const readers = this.d.registry.readers;
		if (!readers || !this.d.fetch) throw new Error("Jet Search: a router without a pool needs readers and fetch");
		return new ExtractionPool({
			spawn: () => inProcessWorker(readers, () => Promise.reject(new Error("bytes are given"))),
		});
	}

	/** Work, one piece at a time, behind every other write (one writer, in order). */
	private locked<T>(fn: () => Promise<T>): Promise<T> {
		const next = this.chain.then(fn, fn);
		this.chain = next.catch(() => undefined);
		return next;
	}

	/** A turn for the event loop when the current stretch of work is over budget. */
	private async pace(): Promise<void> {
		if (this.d.now() - this.sliceStart < this.d.budgetMs) return;
		await this.d.yieldNow();
		this.sliceStart = this.d.now();
	}

	open(): Promise<void> {
		return (this.opened ??= this.locked(() => this.load()));
	}

	private async load(): Promise<void> {
		const o = await this.d.store.open();
		// Segment ids go on from every id stored: a postings file removed may still be open in another window.
		let nextSegment = o.manifest?.nextSegment ?? 1;
		for (const k of [...o.segments.keys(), ...o.orphans]) nextSegment = Math.max(nextSegment, k + 1);
		if (o.manifest && (o.manifest.version !== DOC_INDEX_VERSION || o.manifest.upgrading)) {
			// Rewritten in this layout from its own bytes (or on from where a closed window left that), nothing
			// read again. Another layout, or one that cannot be rewritten (a segment cut short, no room to store
			// it): start again, the files read again.
			const upgradable =
				UPGRADABLE_VERSIONS.includes(o.manifest.version) || o.manifest.version === DOC_INDEX_VERSION;
			const kept =
				upgradable &&
				(await this.upgrade(o).then(
					() => true,
					() => false,
				));
			if (!kept) return this.startAgain(o, nextSegment);
		}
		let nextFile = o.manifest?.nextFile ?? 1;
		for (const r of o.files) nextFile = Math.max(nextFile, r.id + 1);
		this.manifest = { ...(o.manifest ?? this.manifest), nextFile, nextSegment };
		this.updatedAt = o.manifest?.updatedAt ?? null;
		const segments: DocEngineState["segments"] = [];
		const dead: number[][] = [];
		const ids: number[] = [];
		(o.manifest?.segments ?? []).forEach((id, i) => {
			const stored = o.segments.get(id);
			if (!stored) return;
			// Postings missing (or not this segment's): it is left out, as one whose buffer is missing, and
			// its files read again.
			if (!stored.postings) {
				o.orphans.push(id);
				return;
			}
			segments.push({ head: stored.buffer, postings: stored.postings });
			dead.push(o.manifest?.dead[i] ?? []);
			ids.push(id);
		});
		try {
			this.engine.load({ segments, dead });
		} catch {
			// A segment that cannot be read (cut short, or not a files segment): start again, the files read again.
			return this.startAgain(o, nextSegment);
		}
		this.commits++;
		this.engine.segments.forEach((s, i) => this.segIds.set(s, ids[i] as number));
		this.storedSegments = new Set(ids);
		for (const r of o.files) {
			this.rows.set(r.id, r);
			this.byPath.set(r.path, r);
		}
		if (!this.d.writer) return;
		// Recovery. A row still in flight was being read when everything died: it is a suspect, read
		// again alone; a second death leaves it out. A row read but not committed is simply queued.
		const fixed: FileRow[] = [];
		for (const r of o.files) {
			if (r.state !== "reading") continue;
			if (r.inflight) {
				delete r.inflight;
				if (r.attempts >= MAX_ATTEMPTS) {
					this.leaveOut(r, "crashed");
				} else {
					r.state = "queued";
					r.solo = true;
				}
			} else {
				r.state = "queued";
				r.attempts = Math.max(0, r.attempts - 1);
			}
			fixed.push(r);
		}
		// A reader of a new version (or a reader for a kind that had none, or the older formats turned on or
		// off since): its files are read again.
		fixed.push(...this.requeueStale(o.files));
		// A row marked indexed whose entry is not in the index (or the reverse) is read again or dropped.
		for (const r of o.files)
			if (r.state === "indexed" && !this.engine.has(r.id)) {
				r.state = "queued";
				fixed.push(r);
			}
		for (const id of this.liveIds()) if (!this.rows.has(id)) this.engine.delete(id);
		// Names searchable for every file not indexed yet (a crash may have lost the commit that had them).
		for (const r of o.files)
			if (!this.engine.has(r.id) && r.state !== "indexed") this.names.set(r.id, docInput(statOf(r), null));
		await this.d.store.putFiles(fixed);
		await this.d.store.deleteSegments(o.orphans);
	}

	/**
	 * The index opened as `o` dropped, to be read again from the files; segment ids go on from `nextSegment`.
	 * Only the writer clears what is stored: a window that only reads searches nothing until its worker
	 * starts again and opens what the writer has stored since.
	 */
	private async startAgain(o: Opened, nextSegment: number): Promise<void> {
		for (const s of o.segments.values()) s.postings?.close();
		this.engine.load({ segments: [], dead: [] });
		if (this.d.writer) await this.d.store.clear();
		this.manifest = { version: DOC_INDEX_VERSION, segments: [], dead: [], nextFile: 1, nextSegment };
		this.updatedAt = null;
	}

	/**
	 * An index of an earlier version: its segments rewritten in this layout, in steps. Each is stored as
	 * soon as it is rewritten, marked as an upgrade under way (`upgrading`, with this version, so an older
	 * plugin starts it again), so a window closed halfway carries on from there; the mark goes last. Each
	 * old segment's bytes are let go as its rewrite replaces them (the store opened them all), its postings
	 * then read from where they are stored. Its files, text and OCR results stay as they are. Throws when
	 * a segment is in no layout it knows or cannot be read or stored (the index is then started again).
	 */
	private async upgrade(o: Opened): Promise<void> {
		const manifest = o.manifest as Manifest;
		const live = manifest.segments.filter((id) => o.segments.has(id));
		const bufferOf = (id: number): ArrayBuffer => (o.segments.get(id) as StoredSegment).buffer;
		const old = live.filter((id) => !current(bufferOf(id)));
		if (!old.every((id) => upgradable(bufferOf(id)))) throw new Error("a files index segment of another layout");
		manifest.version = DOC_INDEX_VERSION;
		manifest.upgrading = true;
		for (const id of old) {
			const g = upgradeSteps(bufferOf(id), this.d.chunk);
			let step = g.next();
			while (!step.done) {
				await this.pace();
				step = g.next();
			}
			const record = { head: step.value.head, postings: memoryPostings(step.value.postings) };
			// A window that is not the writer searches the rewritten index and leaves storing it to the writer.
			const moved = this.d.writer
				? await this.d.store.commit({ manifest, putSegments: [[id, record]] }, () => this.pace())
				: null;
			o.segments.set(id, { buffer: record.head, postings: moved?.get(id) ?? record.postings });
		}
		delete manifest.upgrading;
		if (this.d.writer) await this.d.store.commit({ manifest });
	}

	private liveIds(): number[] {
		const out: number[] = [];
		for (const s of this.engine.segments) for (let f = 0; f < s.fileCount; f++) out.push(s.fileId[f] as number);
		return out.filter((id) => this.engine.has(id));
	}

	/** What stands for a file's reader in its signature: id and version (and the older formats), or "none". */
	private signatureOf(ext: string): string {
		const r = this.d.registry.forFile(ext);
		return r ? readerSig(r, this.d.legacy) : "none";
	}

	/**
	 * Rows read by another reader than the one that would read them now (a new version, or the older
	 * formats turned on or off for a file that embeds them), queued to be read again; their old entries
	 * answer until then. Returns them (to be stored).
	 */
	private requeueStale(rows: Iterable<FileRow>): FileRow[] {
		const out: FileRow[] = [];
		for (const r of rows) {
			if (r.state === "queued" || r.state === "reading" || !r.signature || r.reason === "never") continue;
			if (readerPart(r.signature) === this.signatureOf(extOf(r.path))) continue;
			r.state = "queued";
			r.attempts = 0;
			delete r.solo;
			out.push(r);
		}
		return out;
	}

	/** A file left out for a reason, until it changes (its name stays searchable). */
	private leaveOut(row: FileRow, reason: SkipReason): void {
		const state = stateOfReason(reason);
		row.state = state === "indexed" ? "failed" : state;
		row.reason = reason;
		row.signature = `${row.size}:${row.mtime}:${this.signatureOf(extOf(row.path))}`;
		delete row.inflight;
		delete row.solo;
		delete row.retry;
	}

	private newRow(item: DocItem): FileRow {
		const ext = extOf(item.path);
		const reader = this.d.registry.forFile(ext);
		return {
			id: this.manifest.nextFile++,
			path: item.path,
			size: item.size,
			mtime: item.mtime,
			...(item.ctime === undefined ? {} : { ctime: item.ctime }),
			state: "queued",
			attempts: 0,
			signature: "",
			kind: reader ? kindCode(reader.id) : 0,
		};
	}

	/** New or changed files are queued (new ones are searchable by name at once); unchanged ones stay. */
	private upsert(items: readonly DocItem[], put: FileRow[]): void {
		for (const it of items) {
			if (it.url) this.urls.set(it.path, it.url);
			this.seen?.add(it.path);
			const row = this.byPath.get(it.path);
			if (!row) {
				const r = this.newRow(it);
				this.rows.set(r.id, r);
				this.byPath.set(r.path, r);
				this.names.set(r.id, docInput(statOf(r), null));
				this.namesFirst = true;
				put.push(r);
				continue;
			}
			// A new creation time alone (a file copied back, an index from before it was kept) is not a change to read.
			const born = it.ctime !== undefined && row.ctime !== it.ctime;
			if (born) row.ctime = it.ctime;
			if (row.size === it.size && row.mtime === it.mtime) {
				// Unchanged; one that was waiting for its address can go now.
				if (row.state === "queued") this.queue = null;
				if (born) put.push(row);
				continue;
			}
			row.size = it.size;
			row.mtime = it.mtime;
			row.state = "queued";
			row.attempts = 0;
			delete row.reason;
			delete row.solo;
			put.push(row);
		}
		this.queue = null;
	}

	/**
	 * `upsert` and the rows written, in steps with a turn between them for the queries waiting. Rows written are
	 * news to the window: a list it asked for may find other files now, or order them otherwise, even when nothing
	 * is read again (a creation time alone).
	 */
	private async record(items: readonly DocItem[]): Promise<void> {
		let moved = false;
		for (let i = 0; i < items.length; i += UPSERT_STEP) {
			if (i) await this.pace();
			const put: FileRow[] = [];
			this.upsert(items.slice(i, i + UPSERT_STEP), put);
			if (!put.length) continue;
			await this.d.store.putFiles(put);
			moved ||= this.unread(put);
		}
		if (moved) this.listedMoved();
	}

	/**
	 * Whether rows written change what a list finds with no read to follow: a file queued is news when its read
	 * commits (or when the build it starts begins), one that is not (a creation time alone, a rename of a file
	 * found by its name only) is news now.
	 */
	private unread(rows: readonly FileRow[]): boolean {
		return rows.some((r) => r.state !== "queued");
	}

	/** The files a list finds, or their times, changed: `stats().listed` moves on, and the window hears of it. */
	private listedMoved(): void {
		this.listed++;
		this.d.onProgress?.();
	}

	/** A slice of the catch-up: the vault's files (enabled kinds) in batches; `done` ends it, and files not seen are gone. */
	diff(items: readonly DocItem[], done: boolean): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					this.seen ??= new Set();
					await this.record(items);
					if (!done) return;
					const seen = this.seen;
					this.seen = null;
					const gone = [...this.byPath.keys()].filter((p) => !seen.has(p));
					await this.drop(gone);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	changed(items: readonly DocItem[]): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					await this.record(items);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	deleted(paths: readonly string[]): Promise<void> {
		return this.open().then(() =>
			this.locked(async () => {
				if (this.d.writer) await this.drop(paths);
			}),
		);
	}

	/** A rename: the row keeps its id; the file is read again for its new name (its text is kept until then). */
	renamed(from: string, to: DocItem): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					const row = this.byPath.get(from);
					const put: FileRow[] = [];
					if (!row) {
						this.upsert([to], put);
						if (!put.length) return;
						await this.d.store.putFiles(put);
						if (this.unread(put)) this.listedMoved();
						return;
					}
					const other = this.byPath.get(to.path);
					if (other && other !== row) await this.drop([to.path]);
					this.byPath.delete(from);
					this.urls.delete(from);
					row.path = to.path;
					this.byPath.set(to.path, row);
					if (to.url) this.urls.set(to.path, to.url);
					row.size = to.size;
					row.mtime = to.mtime;
					if (to.ctime !== undefined) row.ctime = to.ctime;
					if (row.state === "failed" || row.state === "skipped")
						this.names.set(row.id, docInput(statOf(row), null));
					else row.state = "queued";
					row.attempts = 0;
					this.queue = null;
					await this.d.store.putFiles([row]);
					if (this.unread([row])) this.listedMoved();
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	/** Files gone from the vault: out of the index, the table and the text store, in one commit. */
	private async drop(paths: readonly string[]): Promise<void> {
		const ids: number[] = [];
		for (const p of paths) {
			const row = this.byPath.get(p);
			if (!row) continue;
			this.byPath.delete(p);
			this.rows.delete(row.id);
			this.urls.delete(p);
			this.names.delete(row.id);
			this.engine.delete(row.id);
			ids.push(row.id);
		}
		if (!ids.length) return;
		this.queue = null;
		await this.commit({ deleteFiles: ids, dropText: ids });
	}

	/** The manifest for the engine as it is (only segments already stored, or stored by this commit, are named). */
	private manifestFor(stored: ReadonlySet<number>): Manifest {
		const state = this.engine.save();
		const segments: number[] = [];
		const dead: number[][] = [];
		this.engine.segments.forEach((s, i) => {
			const id = this.segIds.get(s);
			if (id === undefined || !stored.has(id)) return;
			segments.push(id);
			dead.push(state.dead[i] ?? []);
		});
		return { ...this.manifest, version: DOC_INDEX_VERSION, segments, dead };
	}

	private storedSegments = new Set<number>();

	/**
	 * Commit `c` with the manifest for the engine as it is; its new segments then read their postings from
	 * where they are stored. Nothing is committed once the window let go of its index (stopped): the
	 * engine is empty then, and its manifest would name no segment. The work stops as a killed window's
	 * does, and the next open recovers it.
	 */
	private async commit(c: Omit<Commit, "manifest">): Promise<void> {
		if (this.stopped) return;
		const stored = new Set(this.storedSegments);
		for (const [id] of c.putSegments ?? []) stored.add(id);
		for (const id of c.deleteSegments ?? []) stored.delete(id);
		const updatedAt = Date.now();
		const manifest = { ...this.manifestFor(stored), updatedAt };
		const moved = new Map(await this.d.store.commit({ ...c, manifest }, () => this.pace()));
		for (const [seg, id] of this.segIds) {
			const source = moved.get(id);
			if (!source) continue;
			seg.usePostings(source);
			moved.delete(id);
		}
		// Sources no segment here takes (the index let go of while it was written): their files closed.
		for (const source of moved.values()) source.close();
		this.storedSegments = stored;
		this.manifest = manifest;
		this.updatedAt = updatedAt;
		this.commits++;
		this.d.onProgress?.();
	}

	/** Start the job loop if it is not running; resolves when the queue is empty. */
	kick(): Promise<void> {
		if (!this.d.writer || this.stopped) return Promise.resolve();
		return (this.working ??= this.work().finally(() => {
			this.working = null;
			// The work stopped (done, paused or stopped): the window draws the final state.
			this.d.onProgress?.();
			// Words first; then the vectors of files whose words are searchable.
			void this.meaning.kick();
		}));
	}

	/**
	 * Stop working (the worker goes to sleep, or a test kills it); a later kick does not restart it. The
	 * index it holds is let go, its postings files closed, and nothing more is committed.
	 */
	stop(): void {
		this.stopped = true;
		this.letGo();
	}

	/** Lets go of the index this window holds, its postings files closed (so they can be removed). */
	private letGo(): void {
		for (const s of this.engine.segments) s.postings.close();
		this.engine.load({ segments: [], dead: [] });
		this.segIds.clear();
	}

	/** Resolves when no job is left. */
	idle(): Promise<void> {
		return this.kick();
	}

	/** The next file to read whose cost `fits` (any by default), with its cost; files that do not fit keep their place. */
	private next(fits: (cost: number) => boolean = () => true): { row: FileRow; cost: number } | null {
		if (!this.queue) {
			const q = [...this.rows.values()].filter((r) => r.state === "queued" && this.urls.has(r.path));
			// Newest and smallest first: small files in one band, then by time.
			q.sort((a, b) => (a.size > 1e6 ? 1 : 0) - (b.size > 1e6 ? 1 : 0) || b.mtime - a.mtime || a.size - b.size);
			this.queue = new ReadQueue(
				q.map((r) => {
					const ext = extOf(r.path);
					// Once ranges failed here, a file is priced as read whole, unless too large to be read whole at all.
					const whole = !this.rangesWork && r.size <= FALLBACK_MAX_BYTES;
					const cost = readCost(ext, r.size, readsByRanges(ext, r.size) && !whole);
					return { id: r.id, cost, ...(r.solo ? { solo: true } : {}) };
				}),
				// Files that fit beside any others: a worker's share of the budget.
				this.pool.budget / this.pool.size,
				this.passes,
			);
		}
		const live = (id: number): boolean => {
			const row = this.rows.get(id);
			return !!row && row.state === "queued" && this.urls.has(row.path);
		};
		const e = this.queue.take(fits, live);
		return e ? { row: this.rows.get(e.id) as FileRow, cost: e.cost } : null;
	}

	private async work(): Promise<void> {
		await this.open();
		this.sliceStart = this.d.now();
		while (!this.stopped) {
			// New files' names first: searchable before any text is read.
			if (this.namesFirst && !this.batch.length) await this.locked(() => this.flush());
			if (this.paused) {
				// Pause: what is being read finishes and is kept; nothing new starts until Resume.
				if (this.inflight.size) {
					await Promise.race(this.inflight);
					continue;
				}
				if (this.batch.length || this.names.size) await this.locked(() => this.flush());
				break;
			}
			this.fill(this.holdUntil > this.d.now() ? 1 : this.pool.size);
			if (!this.inflight.size) {
				if (this.batch.length || this.names.size) await this.locked(() => this.flush());
				if (this.engine.wantsMerge) await this.locked(() => this.mergeNow());
				// Work that arrived while the last batch was written.
				if (!this.next()) break;
				this.queue = null;
				continue;
			}
			await Promise.race(this.inflight);
			if (this.batch.length >= this.d.batchFiles || this.batchTerms >= this.d.batchTerms)
				await this.locked(() => this.flush());
			await this.pace();
		}
	}

	/**
	 * Hand files to the pool, up to `most` at once and within its memory budget (one file alone always goes);
	 * a crash suspect only alone. A file that does not fit what is left is passed for the next that does: in
	 * the pool it would only wait, taking another's turn.
	 */
	private fill(most: number): void {
		const fits = (cost: number): boolean => !this.inflight.size || this.inflightCost + cost <= this.pool.budget;
		while (!this.stopped && !this.soloRunning && this.inflight.size < most) {
			const next = this.next(fits);
			if (!next) return;
			const { row, cost } = next;
			if (row.solo && this.inflight.size) {
				// After the others finish.
				this.queue?.putBack({ id: row.id, cost, solo: true });
				return;
			}
			const solo = !!row.solo;
			if (solo) this.soloRunning = true;
			this.inflightCost += cost;
			const p: Promise<void> = this.dispatch(row, cost)
				.catch(() => undefined)
				.finally(() => {
					this.inflight.delete(p);
					if (solo) this.soloRunning = false;
					this.inflightCost -= cost;
				});
			this.inflight.add(p);
			if (solo) return;
		}
	}

	/** Read one file through the pool: the in-flight marker first, then the read, then its result. */
	private async dispatch(row: FileRow, cost: number): Promise<void> {
		const ext = extOf(row.path);
		const reader = this.d.registry.forFile(ext);
		// A read would download it: it waits for sync, as a file that changed while it was read.
		if (this.d.onlineOnly && (await this.d.onlineOnly(row.path).catch(() => false))) {
			await this.locked(async () => {
				if (this.stopped || row.state !== "queued" || this.rows.get(row.id) !== row) return;
				row.reason = "changing";
				this.urls.delete(row.path);
				await this.d.store.putFiles([row]);
			});
			return;
		}
		const start = await this.locked(async () => {
			if (this.stopped || row.state !== "queued" || this.rows.get(row.id) !== row) return null;
			const url = this.urls.get(row.path);
			if (!url) return null;
			const put = async (reason: SkipReason): Promise<null> => {
				this.leaveOut(row, reason);
				// The name stays searchable.
				this.names.set(row.id, docInput(statOf(row), null));
				await this.d.store.putFiles([row]);
				return null;
			};
			if (!reader) return put("no-reader");
			if (this.neverPaths.has(row.path)) return put("never");
			if (row.size > sizeLimit({ maxFileBytes: this.d.maxFileBytes, anyway: row.anyway }))
				return put("over-size");
			row.state = "reading";
			row.inflight = true;
			row.attempts++;
			row.startedAt = Date.now();
			// The write-ahead marker, with the markers cleared since the last one.
			await this.d.store.putFiles([row, ...this.cleared.splice(0).filter((r) => r !== row)]);
			return { url, reader, size: row.size, mtime: row.mtime, solo: !!row.solo, legacy: this.d.legacy };
		});
		if (!start) return;
		const job = {
			url: start.url,
			size: start.size,
			ext,
			reader: start.reader.id,
			limits: limitsFor({
				maxFileBytes: this.d.maxFileBytes,
				anyway: row.anyway,
				retry: row.retry,
				limits: this.d.limits,
			}),
			...(start.legacy ? { legacy: true } : {}),
			cost,
		};
		let outcome: ExtractOutcome;
		try {
			outcome = await this.extract(row.path, job, start.solo);
		} catch {
			// The pool stopped (the worker is going away): the marker stays, as after a crash.
			return;
		}
		await this.locked(() => this.finish(row, start, outcome));
	}

	/** The pool's read; without a pool the bytes are fetched here; a failed fetch falls back to the main thread. */
	private async extract(
		path: string,
		job: Parameters<Extractor["extract"]>[0],
		solo: boolean,
	): Promise<ExtractOutcome> {
		const given = async (read: () => Promise<Uint8Array | ArrayBuffer>): Promise<ExtractOutcome | ArrayBuffer> => {
			try {
				const b = await read();
				if (b instanceof ArrayBuffer) return b;
				return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength
					? (b.buffer as ArrayBuffer)
					: b.slice().buffer;
			} catch (e) {
				return {
					ok: false,
					reason: "unreadable",
					message: e instanceof Error ? e.message : "read failed",
					ms: 0,
				};
			}
		};
		if (!this.d.pool && this.d.fetch) {
			const fetch = this.d.fetch;
			const b = await given(() => fetch(job.url));
			if (!(b instanceof ArrayBuffer)) return b;
			return this.pool.extract({ ...job, bytes: b }, { solo });
		}
		const o = await this.pool.extract(job, { solo });
		// The worker read it whole after failed ranges: ranges are refused here.
		if (o.rangesFailed) this.rangesRefused();
		if (o.ok || !o.fetchFailed || !this.d.readBinary || job.size > FALLBACK_MAX_BYTES) return o;
		const readBinary = this.d.readBinary;
		const b = await given(() => readBinary(path));
		if (!(b instanceof ArrayBuffer)) return b;
		// The main thread read a file the worker could fetch neither by ranges nor whole: ranges do not work here.
		if (readsByRanges(job.ext, job.size)) this.rangesRefused();
		return this.pool.extract({ ...job, bytes: b }, { solo });
	}

	/** Ranges do not work here: the files still queued are priced again, as whole reads. */
	private rangesRefused(): void {
		if (!this.rangesWork) return;
		this.rangesWork = false;
		this.queue = null;
	}

	/** What the pool said about a file: into the batch, back to the queue, or left out with its reason. */
	private async finish(
		row: FileRow,
		start: { reader: { id: string; version: number }; size: number; mtime: number; legacy: boolean },
		o: ExtractOutcome,
	): Promise<void> {
		// Deleted, or changed (queued again) while it was read.
		if (this.rows.get(row.id) !== row || row.state !== "reading") return;
		delete row.inflight;
		this.timing.done++;
		if (o.ok) {
			this.timing.measured += o.ms;
			this.timing.predicted += readMs(extOf(row.path), row.size);
			this.timing.files++;
		}
		if (row.size !== start.size || row.mtime !== start.mtime) {
			row.state = "queued";
			await this.d.store.putFiles([row]);
			return;
		}
		if (!o.ok) {
			if (o.reason === "changing") {
				// Read again when its next stat comes.
				row.state = "queued";
				row.reason = "changing";
				row.attempts = Math.max(0, row.attempts - 1);
				delete row.solo;
				this.urls.delete(row.path);
			} else if (o.killed && row.attempts < MAX_ATTEMPTS) {
				// Stopped by the watchdog, or its worker died: once more, alone.
				row.state = "queued";
				row.solo = true;
				this.queue = null;
			} else {
				this.leaveOut(row, o.killed && o.reason !== "timeout" ? "crashed" : o.reason);
			}
			if (row.state !== "queued") this.names.set(row.id, docInput(statOf(row), null));
			await this.d.store.putFiles([row]);
			return;
		}
		const r = o.result;
		row.kind = kindCode(start.reader.id);
		// Tokenized a page at a time: a query waits for one page at most, not a whole long file.
		const g = docInputSteps(statOf(row), r);
		let step = g.next();
		while (!step.done) {
			await this.pace();
			step = g.next();
		}
		const input = step.value;
		// Changed or deleted while it was tokenized.
		if (this.rows.get(row.id) !== row || row.state !== "reading") return;
		let terms = 0;
		for (const u of input.units) terms += u.terms.length;
		this.names.delete(row.id);
		this.cleared.push(row);
		this.batch.push({
			row,
			input,
			units: r.units,
			signature: `${row.size}:${row.mtime}:${readerSig(start.reader, start.legacy)}`,
			textOnly: false,
			reason: partReason(r),
			pages: r.meta.count ?? r.units.filter((u) => u.n > 0).length,
			...(r.ocrPages?.length ? { ocr: [...r.ocrPages], meta: keptMeta(r.meta) } : {}),
		});
		this.batchTerms += terms;
	}

	/** Commits so far (this session): what was worked out from the index is good until the next one. */
	private commits = 0;
	private langsSeen: { at: number; langs: FoundLang[] } | null = null;

	/**
	 * The languages the indexed words are written in (scripts only); worked out again after a commit. Each
	 * segment's terms from the first letter of another script on are walked together, each word once, in
	 * steps: queries are answered between them (2 million terms take about 0.7 s).
	 */
	async langs(): Promise<FoundLang[]> {
		const at = this.commits;
		if (this.langsSeen && this.langsSeen.at === at) return this.langsSeen.langs;
		// Each segment read by a reader of its own: queries between the steps read through the segment's.
		const lists: KeyedList[] = this.engine.segments.map((s) => {
			const table = s.table.fork();
			const from = table.lowerBound(FIRST_SCRIPT_LETTER);
			return { size: s.termCount - from, key: (i) => table.term(from + i) };
		});
		const count = new LanguageCount();
		let n = 0;
		for (const w of keysOf(unionKeys(lists))) {
			count.add(w);
			if (++n % LANGS_STEP === 0) await this.pace();
		}
		const langs = count.languages();
		this.langsSeen = { at, langs };
		return langs;
	}

	/**
	 * Pages OCR still has to read, file by file (indexed files only; a picture is its unit 1). With `sig`
	 * (what reads now), pages done by an older OCR or other languages are listed again.
	 */
	ocrTodo(sig?: string): OcrTodo[] {
		const out: OcrTodo[] = [];
		const image = kindCode("image");
		for (const row of this.rows.values()) {
			if (row.state !== "indexed" || !row.ocr?.length) continue;
			const done = new Set(sig && row.ocrSig !== sig ? [] : (row.ocrDone ?? []));
			const pages = row.ocr.filter((n) => !done.has(n));
			if (pages.length)
				out.push({ path: row.path, size: row.size, mtime: row.mtime, pages, image: row.kind === image });
		}
		return out.sort((a, b) => a.path.localeCompare(b.path));
	}

	/**
	 * OCR's text for some pages of a file: the file is indexed again from its stored units with those pages
	 * replaced (its old entry answers until the new one is committed), and the pages are marked done. A file
	 * changed since its pages were listed is left alone (its new read lists them again).
	 */
	ocrCommit(c: OcrCommit): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					const row = this.byPath.get(c.path);
					if (!this.d.writer || !row || row.state !== "indexed" || !row.ocr?.length) return;
					if (row.size !== c.size || row.mtime !== c.mtime) return;
					const marked = new Set(row.ocr);
					// Read by another OCR (a new version, other languages): its earlier pages count again.
					const again = !!c.sig && row.ocrSig !== c.sig && !!row.ocrDone?.length;
					const before = again ? [] : (row.ocrDone ?? []);
					const ours = c.done.filter((n) => marked.has(n));
					const done = [...new Set([...before, ...ours])];
					const left = row.ocr.some((n) => !done.includes(n));
					const units = c.units.filter((u) => marked.has(u.n) && u.text.trim());
					const sig = c.sig ? { ocrSig: c.sig } : row.ocrSig ? { ocrSig: row.ocrSig } : {};
					if (!units.length && !again) {
						// Nothing found on these pages: they are done, the entry stays as it is.
						row.ocrDone = done;
						if (c.sig) row.ocrSig = c.sig;
						if (!left && row.reason === "ocr-needed") delete row.reason;
						await this.d.store.putFiles([row]);
						this.d.onProgress?.();
						return;
					}
					const by = new Map<number, FileUnit>();
					for (const [n, label, text] of await unpackText(await this.d.store.readText(row.id)))
						by.set(n, { n, label, text });
					// The pages read now replace what an earlier reading found on them, text or not.
					if (again) for (const n of ours) by.delete(n);
					for (const u of units) by.set(u.n, { n: u.n, label: u.label, text: u.text });
					const all = [...by.values()].sort((a, b) => a.n - b.n);
					const r: FileReadResult = {
						kind: kindName(row.kind),
						meta: { ...row.meta, ...(row.pages ? { count: row.pages } : {}) },
						units: all,
						flags: [],
					};
					const g = docInputSteps(statOf(row), r);
					let step = g.next();
					while (!step.done) {
						await this.pace();
						step = g.next();
					}
					if (this.byPath.get(c.path) !== row || row.state !== "indexed") return;
					let terms = 0;
					for (const u of step.value.units) terms += u.terms.length;
					// In the next batch, as a read would be; the old entry answers until it is committed.
					row.state = "reading";
					this.batch.push({
						row,
						input: step.value,
						units: all,
						signature: row.signature,
						textOnly: false,
						...(left
							? { reason: "ocr-needed" as const }
							: row.reason && row.reason !== "ocr-needed"
								? { reason: row.reason as SkipReason }
								: {}),
						pages: row.pages ?? all.filter((u) => u.n > 0).length,
						ocr: row.ocr,
						ocrDone: done,
						...sig,
						meta: row.meta,
					});
					this.batchTerms += terms;
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	/** Build the batch (and the waiting names) into a segment in steps, then commit it with its rows and text. */
	private async flush(): Promise<void> {
		const batch = this.batch;
		this.batch = [];
		this.batchTerms = 0;
		const names = [...this.names.values()].filter((n) => this.rows.has(n.fileId));
		this.names = new Map();
		this.namesFirst = false;
		// One entry per file: a file read in this batch does not also go in by name.
		const read = new Set(batch.map((b) => b.row.id));
		// Their markers are cleared by this commit.
		this.cleared = this.cleared.filter((r) => !read.has(r.id));
		const inputs = [...names.filter((n) => !read.has(n.fileId)), ...batch.map((b) => b.input)];
		if (!inputs.length) return;
		const before = new Set(this.engine.segments);
		const g = this.engine.addSteps(inputs, this.d.chunk);
		while (!g.next().done) await this.pace();
		const seg = this.engine.segments.find((s) => !before.has(s));
		if (!seg) return;
		const segId = this.manifest.nextSegment++;
		this.segIds.set(seg, segId);
		const putFiles: FileRow[] = [];
		const putText: Array<[string, Uint8Array]> = [];
		const dropText: number[] = [];
		for (const b of batch) {
			const { row } = b;
			// Deleted or changed while the batch was built: not indexed from these bytes.
			if (this.rows.get(row.id) !== row || row.state !== "reading") {
				if (this.rows.get(row.id) !== row) this.engine.delete(row.id);
				continue;
			}
			row.state = "indexed";
			row.signature = b.signature;
			row.readTime = Date.now();
			row.attempts = 0;
			if (b.reason) row.reason = b.reason;
			else delete row.reason;
			delete row.solo;
			delete row.retry;
			delete row.inflight;
			row.pages = b.pages;
			row.chunks = chunkStarts(b.units);
			if (b.ocr?.length) {
				row.ocr = b.ocr;
				row.meta = b.meta ?? {};
			} else {
				delete row.ocr;
				delete row.meta;
			}
			if (b.ocrDone?.length) row.ocrDone = b.ocrDone;
			else delete row.ocrDone;
			if (b.ocrDone?.length && b.ocrSig) row.ocrSig = b.ocrSig;
			else delete row.ocrSig;
			putFiles.push(row);
			dropText.push(row.id);
			for (const k of this.chunkCache.keys()) if (k.startsWith(`${row.id}:`)) this.chunkCache.delete(k);
			// One chunk at a time: deflating 5 MB of text at once would hold queries for tens of ms.
			const chunks = textChunks(b.units);
			for (let i = 0; i < chunks.length; i++) {
				putText.push(await packChunk(row.id, i, chunks[i] as StoredUnit[]));
				await this.pace();
			}
		}
		for (const n of names) if (!this.rows.has(n.fileId)) this.engine.delete(n.fileId);
		await this.commit({ putSegments: [[segId, recordOf(seg)]], putFiles, dropText, putText });
		await this.pruneSegments();
		// Read while the older formats were switched: read again with the setting as it is now.
		const stale = this.requeueStale(putFiles);
		if (stale.length) {
			this.queue = null;
			await this.d.store.putFiles(stale);
		}
	}

	/** Segments no longer live (merged away) are deleted with a manifest that no longer names them. */
	private async pruneSegments(): Promise<void> {
		const live = new Set(this.engine.segments.map((s) => this.segIds.get(s)));
		this.forgetSegments();
		const gone = [...this.storedSegments].filter((id) => !live.has(id));
		if (gone.length) await this.commit({ deleteSegments: gone });
	}

	/**
	 * Lets go of the segments merged away: each holds its whole buffer, and a long build makes hundreds; and
	 * of their postings files, which can then be removed.
	 */
	private forgetSegments(): void {
		const live = new Set(this.engine.segments);
		for (const s of this.segIds.keys())
			if (!live.has(s)) {
				s.postings.close();
				this.segIds.delete(s);
			}
	}

	private async mergeNow(): Promise<void> {
		const before = new Set(this.engine.segments);
		const g = this.engine.mergeSteps(false, this.d.chunk);
		while (!g.next().done) await this.pace();
		const fresh = this.engine.segments.filter((s) => !before.has(s));
		const put: Array<[number, SegmentRecord]> = [];
		for (const s of fresh) {
			const id = this.manifest.nextSegment++;
			this.segIds.set(s, id);
			put.push([id, recordOf(s)]);
		}
		const live = new Set(this.engine.segments.map((s) => this.segIds.get(s)));
		this.forgetSegments();
		await this.commit({ putSegments: put, deleteSegments: [...this.storedSegments].filter((id) => !live.has(id)) });
	}

	/**
	 * The search the window runs: `query`, then, when the text asks for words as written (a quoted phrase, a
	 * run of Chinese or Japanese), only the files with a page that holds them, that page first.
	 */
	async search(
		text: string,
		opts: {
			limit?: number;
			kinds?: readonly string[];
			seq?: number;
			meaning?: boolean;
			either?: ReadonlyArray<readonly string[]>;
			normal?: readonly string[];
			plain?: true;
		} = {},
	): Promise<DocQueryReply> {
		// A file name typed with its extension ("CITATION.bib"): the name's words, in the files with that extension.
		const named = /^(.*[^\s."])\.([a-z0-9]{1,6})\s*$/iu.exec(text);
		if (named && !/["“”«»]/u.test(text)) {
			const ext = `.${(named[2] as string).toLowerCase()}`;
			const r = this.query(named[1] as string, { ...opts, limit: Math.max(opts.limit ?? 50, PHRASE_FILES) });
			const hits = r.hits.filter((h) => h.path.toLowerCase().endsWith(ext)).slice(0, opts.limit ?? 50);
			if (hits.length) return { ...r, hits };
		}
		const phrases = phrasesOf(text);
		if (!phrases.length) return this.query(text, opts);
		await this.open();
		const limit = opts.limit ?? 50;
		const r = this.query(text, { ...opts, limit: Math.max(limit, PHRASE_FILES) });
		if (r.meaning) return r;
		const holds = (t: string): boolean => phrases.every((p) => hasPhrase(t, p));
		const hits: DocHitOut[] = [];
		let budget = PHRASE_TEXT;
		for (const h of r.hits.slice(0, PHRASE_FILES)) {
			const row = this.byPath.get(h.path);
			if (!row) continue;
			let at: number | null = holds(h.path.slice(h.path.lastIndexOf("/") + 1)) ? 0 : null;
			for (const u of h.units) {
				if (at !== null || u.n === 0) break;
				const units = await this.unitsNear(row, u.n);
				if (holds(units.find((x) => x[0] === u.n)?.[2] ?? "")) at = u.n;
			}
			if (at === null && budget > 0) {
				// The phrase may be on a page the words' scores did not put first: the file's text, read once.
				for (const [n, , t] of await unpackText(await this.d.store.readText(row.id))) {
					if ((budget -= t.length) < 0) break;
					if (n > 0 && holds(t)) {
						at = n;
						break;
					}
				}
			}
			if (at === null) continue;
			const page = at;
			const first = h.units.find((u) => u.n === page) ?? { n: page, score: h.units[0]?.score ?? 0 };
			hits.push({ ...h, units: [first, ...h.units.filter((u) => u.n !== page)] });
			if (hits.length >= limit) break;
		}
		return { ...r, hits };
	}

	/**
	 * A search with no word (filters alone): of the files a search could find, its name searchable or its text
	 * read, the first `limit` the window's filters keep, in its order, the pinned first and the lowered last
	 * as a query ranks them (`normal`, `plain`), and how many it keeps (`listFiles`).
	 */
	list(opts: { keep: FileKeep; order: Sort; limit: number; normal?: readonly string[]; plain?: true }): DocListReply {
		const t = this.d.now();
		const ranks = opts.plain ? null : (this.ranks?.without(opts.normal ?? []) ?? null);
		const { engine, rows } = this;
		const listable = function* (): Generator<Listable> {
			for (const id of engine.fileIds()) {
				const row = rows.get(id);
				if (row) yield { path: row.path, mtime: row.mtime, ctime: row.ctime, pages: engine.pagesOf(id) };
			}
		};
		const r = listFiles(listable(), {
			keep: opts.keep,
			order: opts.order,
			limit: opts.limit,
			...(ranks ? { group: (p: string) => ranks.group(p) } : {}),
		});
		return { ...r, ms: this.d.now() - t, listed: this.listed };
	}

	/** When the last query came, and whether a check for rest is due. */
	private lastQuery = 0;
	private restDue = false;

	/** Let the engine rest once no query has come for `REST_MS`. */
	private restLater(): void {
		this.lastQuery = this.d.now();
		if (this.restDue) return;
		this.restDue = true;
		const check = (): void => {
			const quiet = this.d.now() - this.lastQuery;
			if (quiet < REST_MS) {
				this.d.later(check, REST_MS - quiet);
				return;
			}
			this.restDue = false;
			this.engine.rest();
		};
		this.d.later(check, REST_MS);
	}

	query(
		text: string,
		opts: {
			limit?: number;
			kinds?: readonly string[];
			seq?: number;
			meaning?: boolean;
			/** Either-or chips: each one's words (a file has no tags or properties for a chip's filters). */
			either?: ReadonlyArray<readonly string[]>;
			/** The lowered folders the search lies wholly inside: ranked normally for it. */
			normal?: readonly string[];
			/** Rank as if nothing were pinned or lowered (In Best match only, while the window sorts otherwise). */
			plain?: true;
		} = {},
	): DocQueryReply {
		const t = this.d.now();
		this.restLater();
		// A question's words route leaves its stop words out.
		const words = wordsFor(text);
		const q = opts.either?.length
			? withEither(
					parseQuery(words),
					opts.either.map((chip) => chip.map((w) => ({ text: w }))),
				)
			: parseQuery(words);
		const ranks = opts.plain ? null : (this.ranks?.without(opts.normal ?? []) ?? null);
		const rows = this.rows;
		const rank = ranks ? (id: number) => ranks.group(rows.get(id)?.path ?? "") : undefined;
		const mq = {
			text,
			words,
			limit: opts.limit ?? 50,
			kinds: opts.kinds,
			meaning: opts.meaning,
			seq: opts.seq,
			...(rank ? { rank } : {}),
		};
		const m = this.meaning.on
			? this.meaning.query(mq, this.engine, q, (id) => this.rows.get(id), this.d.now)
			: null;
		if (m && !("info" in m)) return m;
		const kinds = opts.kinds?.length ? new Set(opts.kinds.map(kindCode)) : undefined;
		// A question goes by any of its words: the file that answers it rarely holds them all.
		const r = this.engine.query(q, {
			limit: opts.limit ?? 50,
			...(kinds ? { kinds } : {}),
			...(isQuestion(text) ? { anyWord: true } : {}),
			...(rank ? { rank } : {}),
		});
		const hits: DocHitOut[] = [];
		for (const h of r.hits) {
			const row = this.rows.get(h.fileId);
			if (!row) continue;
			hits.push({
				path: row.path,
				kind: kindName(h.kind),
				score: h.score,
				matched: h.matched,
				exact: h.exact,
				...(h.edits ? { edits: h.edits } : {}),
				pages: h.pages,
				units: h.units.map((u) => ({
					n: u.n,
					score: u.score,
					...(u.kind === UnitKind.props ? { props: true as const } : {}),
				})),
			});
		}
		return {
			seq: opts.seq ?? 0,
			hits,
			terms: r.terms,
			ms: this.d.now() - t,
			...(m && "info" in m ? { meaning: m.info } : {}),
		};
	}

	/**
	 * One line of text around the query's words in a unit of each file, from the text store, with the
	 * unit's label and number and the file's page count ("page 37 of 214"). `terms` are the query reply's
	 * (they save running the query again). Only the chunk that holds the unit is read and inflated. `width`:
	 * about how many characters (a line by default; the preview asks for a page's worth). With a width, a PDF's
	 * page gives a line for each line of it that holds the words, as many as the width has lines of 160.
	 */
	async excerpts(
		text: string,
		items: ReadonlyArray<{ path: string; n: number }>,
		terms?: readonly string[],
		width?: number,
	): Promise<DocExcerpt[]> {
		await this.open();
		const words = terms ?? this.query(text, { limit: 1 }).terms;
		// The terms are whole words; the last word as typed may still be growing.
		const typing = typingWord(text);
		const out: DocExcerpt[] = [];
		for (const it of items) {
			const row = this.byPath.get(it.path);
			if (!row) continue;
			const units = await this.unitsNear(row, it.n);
			const u = units.find((x) => x[0] === it.n) ?? units.find((x) => x[0] > 0) ?? units[0];
			if (!u) continue;
			const o = { whole: true, ...(typing ? { typing } : {}), ...(width ? { width } : {}) };
			// A PDF's page for the preview, drawn with every place marked: the lines that hold them.
			const x = width && row.kind === PDF ? cutHitLines(u[2], words, o) : cutExcerpt(u[2], words, o);
			out.push({
				path: it.path,
				n: u[0],
				label: u[1],
				of: row.pages ?? 1,
				text: x?.text ?? u[2].slice(0, width ?? 160),
				marks: x?.marks ?? [],
			});
		}
		return out;
	}

	/** The stored units around unit `n` of a file: its chunk alone when the chunk map says where it is. */
	private async unitsNear(row: FileRow, n: number): Promise<StoredUnit[]> {
		const read = this.d.store.readTextChunk?.bind(this.d.store);
		if (row.chunks?.length && read) {
			const key = `${row.id}:${chunkOf(row.chunks, n)}`;
			let units = this.chunkCache.get(key);
			if (units) this.chunkCache.delete(key);
			else {
				const c = await read(row.id, chunkOf(row.chunks, n));
				units = c ? await unpackText([c]) : [];
			}
			this.chunkCache.set(key, units);
			while (this.chunkCache.size > CHUNK_CACHE)
				this.chunkCache.delete(this.chunkCache.keys().next().value as string);
			if (units.some((u) => u[0] === n)) return units;
		}
		return unpackText(await this.d.store.readText(row.id));
	}

	stats(): DocStats {
		const s: DocStats = {
			files: this.rows.size,
			indexed: 0,
			queued: 0,
			reading: 0,
			failed: 0,
			skipped: 0,
			segments: this.engine.segments.length,
			bytes: this.engine.segments.reduce((a, x) => a + x.buffer.byteLength + x.postings.byteLength, 0),
			writer: this.d.writer,
			pool: this.pool.stats(),
			paused: this.paused,
			updatedAt: this.updatedAt,
			listed: this.listed,
			...(this.meaning.on ? { meaning: this.meaning.stats() } : {}),
		};
		const ocr = { pages: 0, images: 0, done: 0 };
		const image = kindCode("image");
		let syncing = 0;
		for (const r of this.rows.values()) {
			s[r.state]++;
			if (r.reason === "changing" && r.state === "queued") syncing++;
			if (!r.ocr?.length || (r.state !== "indexed" && r.state !== "reading")) continue;
			if (r.kind === image) ocr.images += r.ocr.length;
			else ocr.pages += r.ocr.length;
			ocr.done += r.ocrDone?.length ?? 0;
		}
		if (ocr.pages || ocr.images) s.ocr = ocr;
		if (syncing) s.syncing = syncing;
		if (this.rebuilding && !s.queued && !s.reading) this.rebuilding = false;
		s.rebuilding = this.rebuilding;
		return s;
	}

	/** The rows, for tests and the skipped-files list. */
	get files(): readonly FileRow[] {
		return [...this.rows.values()];
	}

	/**
	 * The work left: files waiting or being read, with the time range at each speed (narrowed by the
	 * part done this session, calibrated by this session's reads) and the disk they will take.
	 */
	estimate(): Estimate {
		const items: Array<{ path: string; size: number }> = [];
		for (const r of this.rows.values()) if (r.state === "queued" || r.state === "reading") items.push(r);
		const t = this.timing;
		return estimateWork(items, {
			maxFileBytes: this.d.maxFileBytes,
			calibration: calibrate(t.measured, t.predicted, t.files),
			done: t.done ? t.done / (t.done + items.length) : 0,
		});
	}

	/** A query came: one file at a time for a moment (slower while typing). Cheap: two numbers. */
	hold(ms = HOLD_MS): void {
		this.holdUntil = Math.max(this.holdUntil, this.d.now() + ms);
		this.pool.hold(ms);
	}

	/**
	 * Every file that is not fully searchable, with its reason: left out (failed, skipped) and read in
	 * part (over-text, no-text, ocr-needed). The Skipped files list.
	 */
	skipped(): SkippedFile[] {
		const out: SkippedFile[] = [];
		for (const r of this.rows.values()) {
			// Waiting for sync: listed (Jet checks again), though it is queued rather than left out.
			if (r.reason === "changing" && r.state === "queued") {
				out.push({
					path: r.path,
					size: r.size,
					mtime: r.mtime,
					kind: kindName(r.kind),
					state: r.state,
					reason: "changing",
				});
				continue;
			}
			if (
				!r.reason ||
				r.reason === "changing" ||
				r.reason === "never" ||
				(r.state !== "failed" && r.state !== "skipped" && r.state !== "indexed")
			)
				continue;
			out.push({
				path: r.path,
				size: r.size,
				mtime: r.mtime,
				kind: kindName(r.kind),
				state: r.state,
				reason: r.reason as SkipReason,
			});
		}
		return out.sort((a, b) => a.path.localeCompare(b.path));
	}

	/**
	 * Retry from the Skipped files list: the files are queued again, with the longer time budget; with
	 * `anyway`, the size limit is lifted for them (Index anyway).
	 */
	retry(paths: readonly string[], anyway = false): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					const put: FileRow[] = [];
					for (const p of paths) {
						const r = this.byPath.get(p);
						if (!r || (r.state !== "failed" && r.state !== "skipped" && !r.reason)) continue;
						r.state = "queued";
						r.attempts = 0;
						r.retry = true;
						if (anyway) r.anyway = true;
						delete r.reason;
						delete r.solo;
						put.push(r);
					}
					this.queue = null;
					await this.d.store.putFiles(put);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	/** One file's row (Explain: "A file I expected"), or null when the index does not know it. */
	fileState(path: string): DocFileState | null {
		const r = this.byPath.get(path);
		if (!r) return null;
		return {
			state: r.state,
			size: r.size,
			...(r.reason ? { reason: r.reason as SkipReason } : {}),
			...(r.pages !== undefined ? { pages: r.pages } : {}),
			...(r.readTime !== undefined ? { readAt: r.readTime } : {}),
		};
	}

	/** Each file read (or left out) and the modified time it was read at: the files changed since are the others. */
	readAt(): Array<[string, number]> {
		const out: Array<[string, number]> = [];
		for (const r of this.rows.values())
			if (r.state !== "queued" && r.state !== "reading") out.push([r.path, r.mtime]);
		return out;
	}

	/** The pins and lower ranks the window keeps: the next search ranks by them. */
	setRanks(lists: RankLists): void {
		this.ranks = Ranks.of(lists);
	}

	/**
	 * Never index: files newly in the rule lose their text and keep their name (searchable, as unit 0); files
	 * taken out of it are read again. The rule follows the path the window keeps.
	 */
	setNever(paths: readonly string[]): Promise<void> {
		const next = new Set(paths);
		return this.open()
			.then(() =>
				this.locked(async () => {
					const before = this.neverPaths;
					this.neverPaths = next;
					if (!this.d.writer) return;
					const put: FileRow[] = [];
					for (const p of next) {
						const r = this.byPath.get(p);
						// A file being read is left out when its read lands (its next read checks the rule).
						if (!r || r.reason === "never" || r.state === "reading") continue;
						this.leaveOut(r, "never");
						this.names.set(r.id, docInput(statOf(r), null));
						put.push(r);
					}
					for (const p of before) {
						if (next.has(p)) continue;
						const r = this.byPath.get(p);
						if (!r || r.reason !== "never") continue;
						r.state = "queued";
						r.attempts = 0;
						delete r.reason;
						put.push(r);
					}
					this.queue = null;
					await this.d.store.putFiles(put);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	/**
	 * Rebuild. "all": every file is read again; its old entry answers queries until its new one is committed
	 * (no gap in the results while it rebuilds). "changed": only files whose size, mtime or reader changed,
	 * which a catch-up already queues, so this only starts the work.
	 */
	rebuild(mode: "all" | "changed"): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer || mode !== "all") return;
					const put: FileRow[] = [];
					for (const r of this.rows.values()) {
						if (r.reason === "never" || r.state === "reading") continue;
						r.state = "queued";
						r.attempts = 0;
						r.signature = "";
						delete r.reason;
						delete r.solo;
						put.push(r);
					}
					this.rebuilding = put.length > 0;
					this.queue = null;
					await this.d.store.putFiles(put);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	/** Pause: the files being read finish; no new one starts until Resume. */
	pause(on: boolean): void {
		this.paused = on;
		this.d.onProgress?.();
		if (!on) void this.kick();
	}

	/**
	 * The older formats on or off. Discovery sends or drops the legacy files themselves; Word, Excel and
	 * PowerPoint files are read again (the legacy documents embedded in them come or go), their old
	 * entries answering meanwhile.
	 */
	setLegacy(on: boolean): Promise<void> {
		if (this.d.legacy === on) return Promise.resolve();
		this.d.legacy = on;
		return this.open()
			.then(() =>
				this.locked(async () => {
					if (!this.d.writer) return;
					const put = this.requeueStale(this.rows.values());
					if (!put.length) return;
					this.queue = null;
					await this.d.store.putFiles(put);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	/** A new "Skip files larger than": files over the old limit and under the new one are read now. */
	setMaxFileBytes(bytes: number): Promise<void> {
		return this.open()
			.then(() =>
				this.locked(async () => {
					this.d.maxFileBytes = bytes;
					if (!this.d.writer) return;
					const put: FileRow[] = [];
					for (const r of this.rows.values())
						if (r.reason === "over-size" && r.size <= sizeLimit({ maxFileBytes: bytes })) {
							r.state = "queued";
							r.attempts = 0;
							delete r.reason;
							put.push(r);
						}
					this.queue = null;
					await this.d.store.putFiles(put);
				}),
			)
			.then(() => {
				void this.kick();
			});
	}

	clear(): Promise<void> {
		return this.locked(async () => {
			const { nextSegment } = this.manifest;
			this.letGo();
			await this.d.store.clear();
			this.rows.clear();
			this.byPath.clear();
			this.names.clear();
			this.batch = [];
			this.queue = null;
			// File numbers start again: no count may stay with one.
			this.passes.clear();
			this.commits++;
			this.storedSegments.clear();
			// Segment ids go on: a postings file removed may still be open in another window.
			this.manifest = { version: DOC_INDEX_VERSION, segments: [], dead: [], nextFile: 1, nextSegment };
			await this.meaning.cleared();
		});
	}
}

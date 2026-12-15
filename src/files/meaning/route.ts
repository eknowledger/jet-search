/**
 * Find files by meaning, as the doc worker's router uses it: the model and the vector stage while it
 * is on (nothing at all while it is off), and the fused answer for a question or a long search. The
 * router calls in at five places: turning it on or off, after its own word work (the stage runs then),
 * a query, the stats, and a clear.
 */
import type { Query } from "../../engine/query";
import { LOWER } from "../../pins/ranks";
import { type MeaningModel, unpackModel } from "../../meaning/model";
import type { DocEngine, DocHit, DocQueryOptions } from "../engine/engine";
import { kindCode, kindName } from "../readers/kinds";
import type { DocHitOut, DocQueryReply } from "../worker/protocol";
import { fuse } from "./fuse";
import { meaningWanted } from "./question";
import { MeaningStage, type StageDeps } from "./stage";
import type { DocMeaningInfo, DocMeaningSkip, DocMeaningStats } from "./types";

export type RouteDeps = Omit<StageDeps, "store"> & {
	store: Partial<StageDeps["store"]>;
};

export type MeaningQuery = {
	/** The search as typed (embedded as it is) and the words route's text (a question without stop words). */
	text: string;
	words: string;
	limit: number;
	kinds?: readonly string[];
	/** false: words only. */
	meaning?: boolean;
	seq?: number;
	/** Pins and lower ranks: a file's group (2: ranked lower, kept after every other file before the cut). */
	rank?: (fileId: number) => number;
};

export class MeaningRoute {
	private stage: MeaningStage | null = null;
	private long = false;

	constructor(private readonly d: RouteDeps) {}

	get on(): boolean {
		return !!this.stage;
	}

	/** Turn it on with the packed model (vectors loaded, the stage started), or off (vectors dropped). */
	async set(model: { buf: ArrayBuffer; id: string; long: boolean } | null): Promise<DocMeaningStats> {
		const s = this.d.store;
		if (!model) {
			const old = this.stage;
			this.stage = null;
			if (old) await old.clear();
			else await s.clearVectors?.();
			return this.stats();
		}
		this.long = model.long;
		if (this.stage?.model.id === model.id) return this.stats();
		this.stage?.stop();
		await this.start(unpackModel(model.buf, model.id));
		return this.stats();
	}

	private async start(m: MeaningModel): Promise<void> {
		const s = this.d.store;
		if (!s.readVectors || !s.writeVectors || !s.clearVectors) throw new Error("this store keeps no vectors");
		const { readVectors, writeVectors, clearVectors } = s;
		const store = {
			readVectors: () => readVectors(),
			writeVectors: (put: Parameters<typeof writeVectors>[0], drop: number[]) => writeVectors(put, drop),
			clearVectors: () => clearVectors(),
		};
		const stage = new MeaningStage({ ...this.d, store }, m);
		this.stage = stage;
		await stage.open();
		void this.kick();
	}

	/** Build vectors for files that wait (the router calls this when its word work is done). */
	kick(): Promise<void> {
		return this.stage?.kick() ?? Promise.resolve();
	}

	/** Resolves when the stage has nothing left (tests). */
	async idle(): Promise<void> {
		await this.kick();
	}

	/** The index was cleared: the vectors went with it; the stage starts again from nothing. */
	async cleared(): Promise<void> {
		const old = this.stage;
		if (!old) return;
		old.stop();
		await this.start(old.model);
	}

	stats(): DocMeaningStats {
		const st = this.stage?.status();
		return st
			? {
					on: true,
					model: st.model,
					files: st.files,
					waiting: st.waiting,
					pages: st.pages,
					allPages: st.allPages,
					blocks: st.blocks,
					bytes: st.bytes,
					building: st.building,
				}
			: {
					on: false,
					model: "",
					files: 0,
					waiting: 0,
					pages: 0,
					allPages: 0,
					blocks: 0,
					bytes: 0,
					building: false,
				};
	}

	/** Why this search does not go by meaning, or null when it does. */
	skip(q: MeaningQuery): DocMeaningSkip | null {
		if (!this.stage) return "off";
		if (q.meaning === false) return "words-only";
		if (!meaningWanted(q.text, this.long)) return "not-question";
		return null;
	}

	/**
	 * The fused answer: words (every file they reach, scored) and meaning (every file's closest block),
	 * each as z-scores over all files, added. When the search does not go by meaning, `{ info }` says
	 * why (the router answers by words and passes it on).
	 */
	query(
		q: MeaningQuery,
		engine: DocEngine,
		parsed: Query,
		row: (fileId: number) => { path: string; kind: number } | undefined,
		now: () => number,
	): DocQueryReply | { info: DocMeaningInfo } {
		const t0 = now();
		const stage = this.stage;
		const why = this.skip(q);
		if (why || !stage) return { info: { used: false, reason: why ?? "off" } };
		const kinds = q.kinds?.length ? new Set(q.kinds.map(kindCode)) : undefined;
		const allow = (id: number): boolean => {
			const r = row(id);
			return !!r && (!kinds || kinds.has(r.kind));
		};
		const scan = stage.search(q.text, q.limit, allow);
		if (!scan) return { info: { used: false, reason: "unknown-words" } };
		if (!scan.n) return { info: { used: false, reason: "no-vectors" } };
		const scores = new Map<number, number>();
		const matched = new Map<number, number>();
		const opts: DocQueryOptions = {
			limit: Math.max(q.limit, 100),
			...(kinds ? { kinds } : {}),
			each: (id, s, m) => {
				scores.set(id, s);
				matched.set(id, m);
			},
		};
		const words = parsed.words.length
			? engine.query(parsed, opts)
			: { hits: [] as DocHit[], terms: [] as string[] };
		const byId = new Map(words.hits.map((h) => [h.fileId, h] as const));
		const rank = q.rank;
		const fused = fuse({ files: engine.size, scores }, scan, q.limit, {
			allow,
			...(rank ? { lower: (id: number) => rank(id) === LOWER } : {}),
		});
		const hits: DocHitOut[] = [];
		let last: number | null = null;
		for (const f of fused) {
			const r = row(f.fileId);
			if (!r) continue;
			const h = byId.get(f.fileId);
			const units = h
				? h.units.map((u) => ({ n: u.n, score: u.score }))
				: f.meaning
					? [{ n: f.meaning.page, score: f.meaning.score }]
					: [];
			hits.push({
				path: r.path,
				kind: kindName(h?.kind ?? r.kind),
				score: f.score,
				matched: h?.matched ?? matched.get(f.fileId) ?? 0,
				pages: h?.pages ?? engine.pagesOf(f.fileId),
				units,
				meaning: {
					by: f.by,
					closeness: f.meaning?.score ?? null,
					page: f.meaning?.page ?? null,
					block: f.meaning?.block ?? null,
					ofBlocks: f.meaning?.ofBlocks ?? null,
					meaningZ: f.meaning?.z ?? 0,
					wordsZ: f.wordsZ,
					fused: f.score,
				},
			});
			if (f.meaning) last = f.meaning.score;
		}
		const st = stage.status();
		return {
			seq: q.seq ?? 0,
			hits,
			terms: words.terms,
			ms: now() - t0,
			meaning: {
				used: true,
				model: st.model,
				dims: st.dims,
				files: st.files,
				waiting: st.waiting,
				pages: st.pages,
				allPages: st.allPages,
				blocks: scan.blocks,
				scanMs: scan.ms,
				lastCloseness: last,
				words: q.words,
			},
		};
	}
}

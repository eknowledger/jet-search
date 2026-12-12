/**
 * The vector stage of the files index, in the doc worker: after a file's words are searchable, its
 * stored page text is read back and cut into block vectors, in short steps (a query never waits more
 * than a step), only while no word work is waiting. Files embedded together are one record in the
 * `vectors` store; a record holds each file's signature, so a file changed since is embedded again and
 * a stage killed half way starts the files it had not stored. Off (the default): none of this exists.
 */
import type { MeaningModel } from "../../meaning/model";
import { BLOCK_PIECES, dimsOf, MAX_BLOCKS, pageBlocks, pieceSlices, queryVector } from "./blocks";
import { type FileVectors, makeRecord, type Scan, VectorPlane, type VectorRecord } from "./plane";

/** What the stage needs of the `vectors` store. */
export type VectorStoreOps = {
	readVectors(): Promise<VectorRecord[]>;
	/** Records added and records removed, in one transaction. */
	writeVectors(put: VectorRecord[], drop: number[]): Promise<void>;
	clearVectors(): Promise<void>;
};

/** A stored unit: its number, label and text. */
export type UnitText = readonly [n: number, label: string, text: string];

export type StageDeps = {
	store: VectorStoreOps;
	/** A file's stored units. */
	text(fileId: number): Promise<readonly UnitText[]>;
	/** Files whose words are searchable, with what they were read from and their pages. */
	indexed(): Iterable<{ id: number; signature: string; pages?: number }>;
	/** The signature of a file whose words are searchable, or undefined (gone, not indexed). */
	signature(fileId: number): string | undefined;
	/** Word work is waiting: the stage stops until it is kicked again. */
	busy(): boolean;
	yieldNow(): Promise<void>;
	now(): number;
	/** Longest stretch of work between turns, in ms. */
	budgetMs?: number;
	/** Files per record, at most, and how long a record collects files before it is stored. */
	groupFiles?: number;
	groupMs?: number;
	/** False in a window that only reads the index: it searches the vectors and builds none. */
	writer?: boolean;
	/** A record was stored (the settings' "Meaning of pages" moves on). */
	onProgress?: () => void;
};

export type StageStatus = {
	model: string;
	dims: number;
	/** Files with vectors (or embedded and holding no known word), files waiting, blocks, bytes. */
	files: number;
	waiting: number;
	/** Pages with a vector, and the pages of the files whose words are searchable. */
	pages: number;
	allPages: number;
	blocks: number;
	bytes: number;
	building: boolean;
};

export class MeaningStage {
	readonly plane: VectorPlane;
	private opened: Promise<void> | null = null;
	private working: Promise<void> | null = null;
	private stopped = false;
	private sliceStart = 0;
	private nextId = 1;
	private pending: FileVectors[] = [];
	private groupStart = 0;
	/** Files whose text could not be read this session (not tried again until they change). */
	private readonly failed = new Map<number, string>();
	private readonly d: Required<Omit<StageDeps, "onProgress">> & Pick<StageDeps, "onProgress">;

	constructor(
		deps: StageDeps,
		readonly model: MeaningModel,
	) {
		this.d = { budgetMs: 2, groupFiles: 64, groupMs: 2000, writer: true, ...deps };
		this.plane = new VectorPlane(model.id, dimsOf(model), BLOCK_PIECES);
	}

	/** Load the stored records (those of another model or shape are dropped). */
	open(): Promise<void> {
		return (this.opened ??= (async () => {
			const recs = await this.d.store.readVectors();
			const drop: number[] = [];
			for (const r of recs.sort((a, b) => a.id - b.id)) {
				this.nextId = Math.max(this.nextId, r.id + 1);
				if (this.plane.fits(r)) this.plane.add(r);
				else drop.push(r.id);
			}
			if (drop.length && this.d.writer) await this.d.store.writeVectors([], drop);
			this.sweep();
		})());
	}

	/** Files whose words are gone or changed lose their vectors (tombstones until compaction). */
	private sweep(): void {
		for (const id of this.plane.fileIds()) if (this.d.signature(id) !== this.plane.sigOf(id)) this.plane.delete(id);
	}

	/** Work, if there is any and no word work waits; resolves when it stops. */
	kick(): Promise<void> {
		if (this.stopped || !this.d.writer) return Promise.resolve();
		return (this.working ??= this.work().finally(() => {
			this.working = null;
		}));
	}

	/** Stop for good (turned off, the worker ends). */
	stop(): void {
		this.stopped = true;
	}

	get building(): boolean {
		return !!this.working;
	}

	private async pace(): Promise<void> {
		if (this.d.now() - this.sliceStart < this.d.budgetMs) return;
		await this.d.yieldNow();
		this.sliceStart = this.d.now();
	}

	private todo(): number[] {
		const out: number[] = [];
		const pend = new Set(this.pending.map((p) => p.fileId));
		for (const r of this.d.indexed())
			if (this.plane.sigOf(r.id) !== r.signature && !pend.has(r.id) && this.failed.get(r.id) !== r.signature)
				out.push(r.id);
		return out;
	}

	private async work(): Promise<void> {
		await this.open();
		this.sweep();
		this.sliceStart = this.d.now();
		let queue = this.todo();
		while (!this.stopped) {
			if (this.d.busy()) break;
			const id = queue.pop();
			if (id === undefined) {
				await this.flush();
				queue = this.todo();
				if (!queue.length) break;
				continue;
			}
			const sig = this.d.signature(id);
			if (sig === undefined || this.plane.sigOf(id) === sig) continue;
			const f = await this.embedFile(id, sig);
			if (!f) continue;
			if (!this.pending.length) this.groupStart = this.d.now();
			this.pending.push(f);
			if (this.pending.length >= this.d.groupFiles || this.d.now() - this.groupStart >= this.d.groupMs)
				await this.flush();
			await this.pace();
		}
		await this.flush();
		if (!this.stopped && !this.d.busy()) await this.compact();
	}

	/** One file's vectors, in steps; null when it changed or went meanwhile. */
	private async embedFile(id: number, sig: string): Promise<FileVectors | null> {
		let units: readonly UnitText[];
		try {
			units = await this.d.text(id);
		} catch {
			this.failed.set(id, sig);
			return null;
		}
		const pages: number[] = [];
		const blocks: number[] = [];
		const parts: Int8Array[] = [];
		for (const [n, , text] of units) {
			const ids: number[] = [];
			for (const s of pieceSlices(this.model, text)) {
				for (const x of s) ids.push(x);
				await this.pace();
			}
			if (!ids.length) continue;
			const v = pageBlocks(this.model, ids);
			const count = v.length / this.plane.dim;
			for (let k = 0; k < Math.min(count, MAX_BLOCKS); k++) {
				pages.push(n);
				blocks.push(k);
			}
			parts.push(v);
			await this.pace();
		}
		if (this.d.signature(id) !== sig) return null;
		const data = new Int8Array(pages.length * this.plane.dim);
		let at = 0;
		for (const p of parts) {
			data.set(p, at);
			at += p.length;
		}
		return { fileId: id, sig, pages, blocks, data };
	}

	/** The files collected so far, as one record (files changed meanwhile are left for the next round). */
	private async flush(): Promise<void> {
		const files = this.pending.filter((f) => this.d.signature(f.fileId) === f.sig);
		this.pending = [];
		if (!files.length) return;
		const r = makeRecord(this.nextId++, this.plane.model, this.plane.dim, this.plane.unit, files);
		await this.d.store.writeVectors([r], []);
		if (this.stopped) return;
		this.plane.add(r);
		// A file that changed while its record was written loses it again.
		for (const f of files) if (this.d.signature(f.fileId) !== f.sig) this.plane.delete(f.fileId);
		this.d.onProgress?.();
	}

	/** Records half dead, or many small ones, rewritten as one. */
	private async compact(): Promise<void> {
		const c = this.plane.compaction(this.nextId);
		if (!c) return;
		this.nextId++;
		await this.d.store.writeVectors([c.put], c.drop);
		if (!this.stopped) this.plane.replace(c.put, c.drop);
	}

	/**
	 * The closest files to a search, the best `k` that `allow` keeps, with the population; null when no
	 * word piece of the search is known. Vectors of a file changed since they were made are not used.
	 */
	search(text: string, k: number, allow?: (fileId: number) => boolean): Scan | null {
		const q = queryVector(this.model, text);
		if (!q) return null;
		const ok = (id: number): boolean => this.d.signature(id) === this.plane.sigOf(id) && (!allow || allow(id));
		const s = this.plane.scan(q, k, ok, this.d.now);
		return {
			...s,
			of: (id) => (ok(id) ? s.of(id) : undefined),
			scoreOf: (id) => (ok(id) ? s.scoreOf?.(id) : undefined),
		};
	}

	status(): StageStatus {
		let waiting = 0;
		let allPages = 0;
		for (const r of this.d.indexed()) {
			if (this.plane.sigOf(r.id) !== r.signature) waiting++;
			allPages += r.pages ?? 1;
		}
		return {
			model: this.model.id,
			dims: this.plane.dim,
			files: this.plane.files,
			waiting,
			pages: this.plane.pages,
			allPages,
			blocks: this.plane.blocks,
			bytes: this.plane.bytes,
			building: this.building,
		};
	}

	/** Forget the vectors (the setting turned off, or the index cleared): memory and store. */
	async clear(): Promise<void> {
		this.stop();
		await this.working;
		this.pending = [];
		await this.d.store.clearVectors();
	}
}

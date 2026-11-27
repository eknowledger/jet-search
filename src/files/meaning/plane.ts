/**
 * The files' block vectors in memory, as the `vectors` store keeps them: immutable records, each a
 * group of files embedded together (the int8 plane, and per vector its page and block), with each
 * file's signature (what its vectors were made from). A file deleted or changed since is a tombstone
 * until its record is compacted. A flat scan finds every live file's closest block; the scan also
 * gives the population's mean and spread, which the fusion with words needs. Pure.
 */

/** Whether this machine keeps the low byte first (every platform Obsidian runs on does). */
const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** One stored record: a group of files and their vectors. */
export type VectorRecord = {
	id: number;
	model: string;
	dim: number;
	/** Word pieces per block, at most. */
	unit: number;
	/** Files in the record, in order, and the signature each was embedded from. */
	files: number[];
	sigs: string[];
	/** Per file, the index of its first vector; one more entry at the end (a file may have none). */
	first: Uint32Array;
	/** Per vector: its page (unit number) and its block in the page. */
	pages: Uint16Array;
	blocks: Uint8Array;
	/** The vectors, `dim` int8 each (unit length × 127). */
	data: Int8Array;
};

/** One file's vectors, before they go in a record. */
export type FileVectors = { fileId: number; sig: string; pages: number[]; blocks: number[]; data: Int8Array };

/** A file's closest block to a search: its page, the block in it and how many blocks the page has. */
export type Closest = { fileId: number; score: number; page: number; block: number; ofBlocks: number };

/** A scan: the closest files, best first, every scored file's closeness, and the population. */
export type Scan = {
	top: Closest[];
	/** Closeness of a live file with vectors (undefined: it has none). */
	of: (fileId: number) => Closest | undefined;
	/** The same closeness as a number only (no object made: fusion asks it for every file). */
	scoreOf?: (fileId: number) => number | undefined;
	/** Files scored, their mean closeness and its spread. */
	n: number;
	mean: number;
	sd: number;
	/** Vectors scored. */
	blocks: number;
	ms: number;
};

/** Make a record from files embedded together. */
export const makeRecord = (
	id: number,
	model: string,
	dim: number,
	unit: number,
	files: readonly FileVectors[],
): VectorRecord => {
	let count = 0;
	for (const f of files) count += f.pages.length;
	const first = new Uint32Array(files.length + 1);
	const pages = new Uint16Array(count);
	const blocks = new Uint8Array(count);
	const data = new Int8Array(count * dim);
	let at = 0;
	files.forEach((f, i) => {
		first[i] = at;
		for (let k = 0; k < f.pages.length; k++) {
			pages[at + k] = Math.min(65535, f.pages[k] as number);
			blocks[at + k] = Math.min(255, f.blocks[k] as number);
		}
		data.set(f.data.subarray(0, f.pages.length * dim), at * dim);
		at += f.pages.length;
	});
	first[files.length] = at;
	return {
		id,
		model,
		dim,
		unit,
		files: files.map((f) => f.fileId),
		sigs: files.map((f) => f.sig),
		first,
		pages,
		blocks,
		data,
	};
};

/** The live part of a record's file `i`, as a file's vectors again (compaction). */
const fileOf = (r: VectorRecord, i: number): FileVectors => {
	const a = r.first[i] as number;
	const b = r.first[i + 1] as number;
	return {
		fileId: r.files[i] as number,
		sig: r.sigs[i] as string,
		pages: [...r.pages.subarray(a, b)],
		blocks: [...r.blocks.subarray(a, b)],
		data: r.data.slice(a * r.dim, b * r.dim),
	};
};

/** A bounded list of the best, worst first in a heap. */
class Best {
	private readonly s: number[] = [];
	private readonly v: number[] = [];
	constructor(private readonly k: number) {}
	get floor(): number {
		return this.s.length < this.k ? -Infinity : (this.s[0] as number);
	}
	push(score: number, val: number): void {
		const s = this.s;
		const v = this.v;
		if (s.length < this.k) {
			s.push(score);
			v.push(val);
			let i = s.length - 1;
			while (i > 0) {
				const p = (i - 1) >> 1;
				if ((s[p] as number) <= score) break;
				s[i] = s[p] as number;
				v[i] = v[p] as number;
				i = p;
			}
			s[i] = score;
			v[i] = val;
			return;
		}
		if (score <= (s[0] as number)) return;
		let i = 0;
		for (;;) {
			const l = 2 * i + 1;
			if (l >= s.length) break;
			const r = l + 1;
			const c = r < s.length && (s[r] as number) < (s[l] as number) ? r : l;
			if ((s[c] as number) >= score) break;
			s[i] = s[c] as number;
			v[i] = v[c] as number;
			i = c;
		}
		s[i] = score;
		v[i] = val;
	}
	sorted(): number[] {
		return this.v
			.map((x, i) => [this.s[i] as number, x] as const)
			.sort((a, b) => b[0] - a[0])
			.map((x) => x[1]);
	}
}

export class VectorPlane {
	private records: VectorRecord[] = [];
	/** Live files: their record and index in it. */
	private readonly live = new Map<number, { r: VectorRecord; i: number }>();
	/** Per record, its tombstoned vectors and files. */
	private readonly dead = new Map<VectorRecord, { files: Set<number>; vectors: number }>();
	/** Per query: the best of each live file (by a dense slot), rebuilt when files change. */
	private slots: { fileId: Uint32Array; slotOf: Int32Array[]; bySlot: Map<number, number> } | null = null;
	/** Pages with a vector, counted again when files change. */
	private pageCount: number | null = null;

	constructor(
		readonly model: string,
		readonly dim: number,
		readonly unit: number,
	) {
		// The scan adds four numbers at a time.
		if (dim <= 0 || dim % 4) throw new Error("a vector plane needs a multiple of 4 numbers");
	}

	/** Files with a vector record (some may have no vector: no piece of them is known). */
	get files(): number {
		return this.live.size;
	}

	/** Live vectors. */
	get blocks(): number {
		let n = 0;
		for (const { r, i } of this.live.values()) n += (r.first[i + 1] as number) - (r.first[i] as number);
		return n;
	}

	/** Pages of live files with at least one vector (each such page has a block 0). */
	get pages(): number {
		if (this.pageCount !== null) return this.pageCount;
		let n = 0;
		for (const { r, i } of this.live.values())
			for (let v = r.first[i] as number; v < (r.first[i + 1] as number); v++) if (r.blocks[v] === 0) n++;
		return (this.pageCount = n);
	}

	/** Bytes the live vectors and their tables take. */
	get bytes(): number {
		let n = 0;
		for (const r of this.records)
			n += r.data.byteLength + r.pages.byteLength + r.blocks.byteLength + r.first.byteLength;
		return n;
	}

	get recordCount(): number {
		return this.records.length;
	}

	/** The signature a file's vectors were made from, or undefined (none yet). */
	sigOf(fileId: number): string | undefined {
		const at = this.live.get(fileId);
		return at ? at.r.sigs[at.i] : undefined;
	}

	/** Whether a record was made for this plane (model, numbers, block size). */
	fits(r: VectorRecord): boolean {
		return r.model === this.model && r.dim === this.dim && r.unit === this.unit;
	}

	/** Add a record; files in it replace their older vectors. */
	add(r: VectorRecord): void {
		this.records.push(r);
		this.dead.set(r, { files: new Set(), vectors: 0 });
		r.files.forEach((id, i) => {
			this.delete(id);
			this.live.set(id, { r, i });
		});
		this.slots = null;
		this.pageCount = null;
	}

	/** A file gone or changed: its vectors are a tombstone. */
	delete(fileId: number): void {
		const at = this.live.get(fileId);
		if (!at) return;
		this.live.delete(fileId);
		const d = this.dead.get(at.r);
		if (d) {
			d.files.add(at.i);
			d.vectors += (at.r.first[at.i + 1] as number) - (at.r.first[at.i] as number);
		}
		this.slots = null;
		this.pageCount = null;
	}

	/** Live file ids. */
	fileIds(): number[] {
		return [...this.live.keys()];
	}

	/**
	 * Records to rewrite: those at least half dead, and the small ones when there are many. Returns the
	 * record that replaces them (its live files) and the ids it replaces, or null when nothing is due.
	 */
	compaction(newId: number, smallFiles = 64, maxRecords = 32): { put: VectorRecord; drop: number[] } | null {
		const half = this.records.filter((r) => {
			const d = this.dead.get(r);
			const total = r.files.length;
			return d && total > 0 && d.files.size * 2 >= total;
		});
		const small = this.records.length > maxRecords ? this.records.filter((r) => r.files.length < smallFiles) : [];
		const chosen = [...new Set([...half, ...small])];
		if (!chosen.length || (chosen.length === 1 && !this.dead.get(chosen[0] as VectorRecord)?.files.size))
			return null;
		const files: FileVectors[] = [];
		for (const r of chosen) r.files.forEach((id, i) => this.live.get(id)?.r === r && files.push(fileOf(r, i)));
		return { put: makeRecord(newId, this.model, this.dim, this.unit, files), drop: chosen.map((r) => r.id) };
	}

	/** Swap in a compaction once it is stored. */
	replace(put: VectorRecord, drop: readonly number[]): void {
		const gone = new Set(drop);
		for (const r of this.records) if (gone.has(r.id)) this.dead.delete(r);
		this.records = this.records.filter((r) => !gone.has(r.id));
		this.records.push(put);
		const d = { files: new Set<number>(), vectors: 0 };
		this.dead.set(put, d);
		put.files.forEach((id, i) => {
			const at = this.live.get(id);
			// Files still live in a record it replaces move; one deleted or embedded again meanwhile stays out.
			if (at && gone.has(at.r.id)) this.live.set(id, { r: put, i });
			else {
				d.files.add(i);
				d.vectors += (put.first[i + 1] as number) - (put.first[i] as number);
			}
		});
		this.slots = null;
		this.pageCount = null;
	}

	/**
	 * Every live file's closest block to a unit query vector (its first `dim` numbers), the best `k`
	 * of them (only those `allow` keeps), and the population of all scored files.
	 */
	scan(q: Float32Array, k: number, allow?: (fileId: number) => boolean, now: () => number = () => 0): Scan {
		const t0 = now();
		const dim = this.dim;
		const { fileId, slotOf } = this.liveSlots();
		const nFiles = fileId.length;
		const best = new Float32Array(nFiles);
		const bestAt = new Int32Array(nFiles).fill(-1);
		const bestRec = new Int32Array(nFiles);
		const qq = new Float32Array(dim);
		for (let j = 0; j < dim; j++) qq[j] = (q[j] ?? 0) / 127;
		let blocks = 0;
		let n = 0;
		let sum = 0;
		let sum2 = 0;
		this.records.forEach((r, ri) => {
			const map = slotOf[ri] as Int32Array;
			const data = r.data;
			// Four numbers per read where the plane is aligned (little-endian bytes); one at a time otherwise.
			const words =
				LITTLE && data.byteOffset % 4 === 0
					? new Int32Array(data.buffer, data.byteOffset, data.length >> 2)
					: null;
			const step = dim >> 2;
			for (let i = 0; i < r.files.length; i++) {
				const s = map[i] as number;
				if (s < 0) continue;
				const a = r.first[i] as number;
				const b = r.first[i + 1] as number;
				if (a === b) continue;
				let top = -Infinity;
				let at = -1;
				for (let v = a; v < b; v++) {
					let x0 = 0;
					let x1 = 0;
					let x2 = 0;
					let x3 = 0;
					if (words) {
						let o = v * step;
						for (let j = 0; j < dim; j += 4, o++) {
							const w = words[o] as number;
							x0 += (qq[j] as number) * ((w << 24) >> 24);
							x1 += (qq[j + 1] as number) * ((w << 16) >> 24);
							x2 += (qq[j + 2] as number) * ((w << 8) >> 24);
							x3 += (qq[j + 3] as number) * (w >> 24);
						}
					} else {
						let o = v * dim;
						for (let j = 0; j < dim; j += 4, o += 4) {
							x0 += (qq[j] as number) * (data[o] as number);
							x1 += (qq[j + 1] as number) * (data[o + 1] as number);
							x2 += (qq[j + 2] as number) * (data[o + 2] as number);
							x3 += (qq[j + 3] as number) * (data[o + 3] as number);
						}
					}
					const x = x0 + x1 + x2 + x3;
					if (x > top) {
						top = x;
						at = v;
					}
				}
				blocks += b - a;
				best[s] = top;
				bestAt[s] = at;
				bestRec[s] = ri;
				n++;
				sum += top;
				sum2 += top * top;
			}
		});
		const heap = new Best(k);
		for (let s = 0; s < nFiles; s++) {
			if ((bestAt[s] as number) < 0) continue;
			const sc = best[s] as number;
			if (sc <= heap.floor) continue;
			if (allow && !allow(fileId[s] as number)) continue;
			heap.push(sc, s);
		}
		const records = this.records;
		const closest = (s: number): Closest => {
			const r = records[bestRec[s] as number] as VectorRecord;
			const v = bestAt[s] as number;
			const page = r.pages[v] as number;
			const block = r.blocks[v] as number;
			// A page's blocks are stored one after another, numbered from 0.
			let last = v;
			while (
				last + 1 < r.pages.length &&
				r.pages[last + 1] === page &&
				r.blocks[last + 1] === block + (last + 1 - v)
			)
				last++;
			return {
				fileId: fileId[s] as number,
				score: best[s] as number,
				page,
				block,
				ofBlocks: block + 1 + last - v,
			};
		};
		const bySlot = this.bySlot();
		const mean = n ? sum / n : 0;
		const sd = n ? Math.sqrt(Math.max(0, sum2 / n - mean * mean)) : 0;
		return {
			top: heap.sorted().map(closest),
			of: (id) => {
				const s = bySlot.get(id);
				return s === undefined || (bestAt[s] as number) < 0 ? undefined : closest(s);
			},
			scoreOf: (id) => {
				const s = bySlot.get(id);
				return s === undefined || (bestAt[s] as number) < 0 ? undefined : best[s];
			},
			n,
			mean,
			sd,
			blocks,
			ms: now() - t0,
		};
	}

	/** Per record, each file's dense slot (-1: not live), and each slot's file id; kept until files change. */
	private liveSlots(): { fileId: Uint32Array; slotOf: Int32Array[]; bySlot: Map<number, number> } {
		if (this.slots) return this.slots;
		const index = new Map(this.records.map((r, i) => [r, i] as const));
		const slotOf = this.records.map((r) => new Int32Array(r.files.length).fill(-1));
		const fileId = new Uint32Array(this.live.size);
		const bySlot = new Map<number, number>();
		let s = 0;
		for (const [id, { r, i }] of this.live) {
			const ri = index.get(r);
			if (ri === undefined) continue;
			(slotOf[ri] as Int32Array)[i] = s;
			fileId[s] = id;
			bySlot.set(id, s);
			s++;
		}
		return (this.slots = { fileId: fileId.subarray(0, s), slotOf, bySlot });
	}

	private bySlot(): Map<number, number> {
		return this.liveSlots().bySlot;
	}

	/** The records as stored (tests). */
	get all(): readonly VectorRecord[] {
		return this.records;
	}
}

import {
	type EngineConfig,
	type Expansion,
	exactTerm,
	expand,
	markTerms,
	weightIn,
	wordLimits,
} from "../../engine/expand";
import { type Either, type Query, slotCount } from "../../engine/query";
import { K1 } from "../../engine/segment";
import {
	buildSteps,
	type DocFileInput,
	type DocMergePart,
	DocSegment,
	isMetaKind,
	mergeSteps,
	UnitKind,
} from "./segment";
import type { PostingSource } from "./source";

/**
 * The files engine: segments of units (pages and meta units) with tombstones by file, searched with
 * the notes engine's word expansion and a score fused from two levels. A file's score is its BM25 over
 * the counts summed from its pages, plus its best page's BM25, each divided by the most it could reach
 * for the query, so a long book with the words on one page and a file with them spread over pages
 * both rank. Pure: runs in the doc worker and in tests.
 */

/** Length normalization: pages and whole files as BM25's usual 0.75, the short meta unit 0.5. */
const B_UNIT = 0.75;
const B_FILE = 0.75;
const B_META = 0.5;
/** A word in the file's name, folders or title counts this much more than in a page. */
export const META_WEIGHT = 5;
/**
 * A word in its author, subject or keywords counts half as much as in a page: a name there says who made
 * the file, not what it is about (عبيد الله as the author of a book that never says الله; a publisher
 * named for التعليم). The field is short, so even half ranks it beside a page that has the word once.
 */
export const PROPS_WEIGHT = 0.5;
/** The best page's share of the fused score. */
const MU = 1;
/** Typos only rescue a word held by fewer units than this. */
const TYPOS_BELOW = 3;
/** Typo candidates must be held by this many units. */
const TYPO_MIN_DF = 2;
/** Prefix expansions of a one- or two-letter word, at most (64 otherwise, as notes). */
const SHORT_PREFIX_LIMIT = 8;
/** An expansion this strong is the word as typed: the exact term, or the bare Arabic form of it. */
const EXACT_MIN = 0.95;
/** An excluded word's expansions this strong go with it: the word, its bare form, its word forms. */
const EXCLUDE_MIN = 0.8;
/** Matching pages listed per file. */
const PAGES = 3;
/**
 * A file with every word but on no one page, while other files have them on one page: its words are
 * spread over it (a long book has most words somewhere), so it counts this much and comes after those.
 */
const SPREAD = 0.3;
/** Small segments past which they are merged together (one big segment plus a few small ones). */
const MAX_SMALL = 3;

/** A page of a hit: its number (0: the meta unit), kind and score. */
export type DocHitUnit = { n: number; kind: UnitKind; score: number };
export type DocHit = {
	fileId: number;
	/** The file's kind code. */
	kind: number;
	score: number;
	/** Query words the file has, anywhere. */
	matched: number;
	/** Typo edits of the best expansions, summed over the words. */
	edits: number;
	/** Query words the file holds as typed (or, typed with the article, the bare Arabic word). */
	exact: number;
	/** Its best units, best first (up to 3). */
	units: DocHitUnit[];
	/** Pages (slides, sheets…) in the file. */
	pages: number;
	/** With either-or chips only: how the chips' choices rank the file (more choices first). */
	choices?: number;
};
export type DocQueryResult = { hits: DocHit[]; terms: string[] };
export type DocQueryOptions = {
	limit?: number;
	allow?: (fileId: number) => boolean;
	/**
	 * Pins and lower ranks: a file's group (0 pinned, 1 the rest, 2 ranked lower), ranked first and before
	 * the top are kept. Absent: nothing is pinned or lowered, and the order is as it always was.
	 */
	rank?: (fileId: number) => number;
	/** Only files of these kind codes. */
	kinds?: ReadonlySet<number>;
	/** Matching units listed per file (3). */
	pages?: number;
	/**
	 * Called for every file the words reach (filters applied), with its score from the words it has
	 * (no every-word-first rule, no cut for a missing word) and how many it has: meaning's fusion
	 * scores the whole population this way, as plain BM25 does.
	 */
	each?: (fileId: number, score: number, matched: number) => void;
	/**
	 * Any word, for questions: a file or page with some of the words scaled by the share it has (not its
	 * square), ranked by score alone, never after every file that has all of them.
	 */
	anyWord?: boolean;
};
/** Word forms are off for files by default: a long file holds every form of a common word. */
export type DocEngineConfig = EngineConfig;

/** Per segment scratch arrays, reused across queries; stamps mark which entries are current. */
class Scratch {
	readonly uBest: Float32Array;
	readonly uW: Uint32Array;
	readonly uTotal: Float32Array;
	readonly uMatched: Uint16Array;
	readonly uQ: Uint32Array;
	readonly fTf: Float64Array;
	readonly fE: Uint32Array;
	readonly fBest: Float32Array;
	readonly fBestEdits: Uint8Array;
	readonly fW: Uint32Array;
	readonly fTotal: Float32Array;
	readonly fMatched: Uint16Array;
	readonly fEdits: Uint16Array;
	/** Query words held as typed: `fExactW` stamps the word, `fExactQ` the query. */
	readonly fExact: Uint16Array;
	readonly fExactW: Uint32Array;
	readonly fExactQ: Uint32Array;
	readonly fQ: Uint32Array;
	readonly fX: Uint32Array;
	/** Per file: its best units (PAGES slots each) and their scores. */
	readonly topU: Int32Array;
	readonly topS: Float32Array;
	readonly topQ: Uint32Array;
	/** Stamped when the file has a unit with every word. */
	readonly fullQ: Uint32Array;
	readonly touchedU: number[] = [];
	readonly touchedF: number[] = [];
	readonly touchedX: number[] = [];
	readonly qUnits: number[] = [];
	readonly qFiles: number[] = [];
	/** Either-or chips: per unit and per file, the chips' words it has. Made on first need. */
	bits: { u: Uint32Array; f: Uint32Array } | null = null;

	/**
	 * Per unit, BM25's length part and its weight times (K1 + 1); per file, its length part: computed
	 * once for the averages they were made with, so a posting costs one division.
	 */
	readonly uNorm: Float32Array;
	readonly uK: Float32Array;
	readonly fNorm: Float32Array;
	private normsFor = "";

	norms(seg: DocSegment, avgBody: number, avgMeta: number, avgFile: number): void {
		const key = `${avgBody} ${avgMeta} ${avgFile}`;
		if (key === this.normsFor) return;
		this.normsFor = key;
		for (let u = 0; u < seg.unitCount; u++) {
			const len = seg.unitLen[u] as number;
			const kind = seg.unitKind[u] as number;
			const meta = isMetaKind(kind);
			const b = meta ? B_META : B_UNIT;
			this.uNorm[u] = K1 * (1 - b + (b * len) / Math.max(1, meta ? avgMeta : avgBody));
			this.uK[u] = (kind === UnitKind.props ? PROPS_WEIGHT : meta ? META_WEIGHT : 1) * (K1 + 1);
		}
		for (let f = 0; f < seg.fileCount; f++)
			this.fNorm[f] = K1 * (1 - B_FILE + (B_FILE * (seg.fileLen[f] as number)) / Math.max(1, avgFile));
	}

	/** Bytes the arrays take. */
	get byteLength(): number {
		let n = 0;
		for (const v of Object.values(this)) if (ArrayBuffer.isView(v)) n += v.byteLength;
		if (this.bits) n += this.bits.u.byteLength + this.bits.f.byteLength;
		return n;
	}

	constructor(units: number, files: number) {
		this.uNorm = new Float32Array(units);
		this.uK = new Float32Array(units);
		this.fNorm = new Float32Array(files);
		this.uBest = new Float32Array(units);
		this.uW = new Uint32Array(units);
		this.uTotal = new Float32Array(units);
		this.uMatched = new Uint16Array(units);
		this.uQ = new Uint32Array(units);
		this.fTf = new Float64Array(files);
		this.fE = new Uint32Array(files);
		this.fBest = new Float32Array(files);
		this.fBestEdits = new Uint8Array(files);
		this.fW = new Uint32Array(files);
		this.fTotal = new Float32Array(files);
		this.fMatched = new Uint16Array(files);
		this.fEdits = new Uint16Array(files);
		this.fExact = new Uint16Array(files);
		this.fExactW = new Uint32Array(files);
		this.fExactQ = new Uint32Array(files);
		this.fQ = new Uint32Array(files);
		this.fX = new Uint32Array(files);
		this.topU = new Int32Array(files * PAGES);
		this.topS = new Float32Array(files * PAGES);
		this.topQ = new Uint32Array(files);
		this.fullQ = new Uint32Array(files);
	}
}

/**
 * A term a word expands to, across segments: what it counts (the best of its expansions, as `Expansion`:
 * a language's word form, gate `m`, counts `w` in files of that language, `w0` elsewhere), the units
 * holding it in all of them, where it is in each, and its spelling.
 */
type TermGroup = {
	w: number;
	e: number;
	m: number;
	w0: number;
	df: number;
	at: Array<[number, number]>;
	term: string;
};

/** Each segment's expansions of a word (`own[p]`) as terms by spelling, in the order first met. */
const bySpelling = (own: readonly Expansion[][], parts: readonly Part[]): Map<string, TermGroup> => {
	const byTerm = new Map<string, TermGroup>();
	own.forEach((exps, p) => {
		const terms = (parts[p] as Part).seg.table;
		for (const x of exps) {
			const term = x.term ?? terms.term(x.t);
			const df = terms.df(x.t);
			const cur = byTerm.get(term);
			if (!cur) byTerm.set(term, { w: x.w, e: x.e, m: x.m, w0: x.w0, df, at: [[p, x.t]], term });
			else {
				cur.at.push([p, x.t]);
				cur.df += df;
				if (x.w0 > cur.w0) cur.w0 = x.w0;
				if (x.w > cur.w) {
					cur.w = x.w;
					cur.e = x.e;
					cur.m = x.m;
				} else if (x.w === cur.w && cur.m) cur.m = x.m ? cur.m | x.m : 0;
				if (cur.m && cur.w0 >= cur.w) cur.m = 0;
			}
		}
	});
	return byTerm;
};

const chipBits = (units: number, files: number): NonNullable<Scratch["bits"]> => ({
	u: new Uint32Array(units),
	f: new Uint32Array(files),
});

/** A segment with its tombstones (files deleted or replaced since it was built). */
type Part = { seg: DocSegment; dead: Uint8Array; deadFiles: number; deadUnits: number; scratch: Scratch | null };

const markDead = (part: Part, f: number): void => {
	if (part.dead[f]) return;
	part.dead[f] = 1;
	part.deadFiles++;
	part.deadUnits += (part.seg.fileFirst[f + 1] as number) - (part.seg.fileFirst[f] as number);
};

type Candidate = {
	p: number;
	f: number;
	matched: number;
	edits: number;
	exact: number;
	score: number;
	choices: number;
	/** Its group by the pins and lower ranks, when there are some. */
	group?: number;
};
const better = (a: Candidate, b: Candidate): boolean =>
	a.matched !== b.matched ? a.matched > b.matched : a.score > b.score;
/** With either-or chips: more words and chips, then more choices, then score. */
const betterChoices = (a: Candidate, b: Candidate): boolean =>
	a.matched !== b.matched
		? a.matched > b.matched
		: a.choices !== b.choices
			? a.choices > b.choices
			: a.score > b.score;

/** The chips' words as bits, and each choice's words as a mask: a file's chips are read from its word bits. */
type Plan = { wordBit: Int32Array; chips: number[][]; leadMask: number };

const planOf = (either: Either, n: number): Plan => {
	const wordBit = new Int32Array(n);
	let next = 0;
	const chips = either.chips.map((chip) =>
		chip.map((c) => {
			// A filter's notes: files have none, so it never holds.
			if (!("words" in c)) return ~0;
			let mask = 0;
			for (const i of c.words) {
				if (!wordBit[i] && next < 32) wordBit[i] = 1 << next++;
				const b = wordBit[i] ?? 0;
				mask = b ? mask | b : ~0;
			}
			return mask;
		}),
	);
	let leadMask = 0;
	for (let i = 0; i < either.lead && i < n; i++) leadMask |= wordBit[i] as number;
	return { wordBit, chips, leadMask };
};

const ones = (x: number): number => {
	let v = x >>> 0;
	let c = 0;
	while (v) {
		v &= v - 1;
		c++;
	}
	return c;
};

/** What a page or file matches with chips: its words to find, plus each chip it holds once. */
const slotsOf = (plan: Plan, matched: number, bits: number): number => {
	let held = 0;
	for (const chip of plan.chips) if (chip.some((m) => m !== ~0 && (bits & m) === m)) held++;
	return matched - ones(bits & plan.leadMask) + held;
};

/** How many of the chips' choices a file holds. */
const choicesOf = (plan: Plan, bits: number): number => {
	let k = 0;
	for (const chip of plan.chips) for (const m of chip) if (m !== ~0 && (bits & m) === m) k++;
	return k;
};
const scoreOnly = (a: Candidate, b: Candidate): boolean => a.score > b.score;
/** Pins and lower ranks: the group first, then the key the search ranks by. */
const byGroup =
	(key: (a: Candidate, b: Candidate) => boolean) =>
	(a: Candidate, b: Candidate): boolean =>
		a.group !== b.group ? (a.group as number) < (b.group as number) : key(a, b);

/** The state to save: each segment's buffer and postings, and the ids of its dead files. */
export type DocEngineState = { segments: Array<{ head: ArrayBuffer; postings: PostingSource }>; dead: number[][] };

export class DocEngine {
	private config: DocEngineConfig = { stemming: [] };
	private parts: Part[] = [];
	private ids = new Map<number, { part: Part; f: number }>();
	/** Query, word and expansion stamps (shared by every segment's scratch). */
	private q = 0;
	private w = 0;
	private e = 0;

	configure(config: DocEngineConfig): void {
		this.config = { stemming: [...config.stemming] };
	}

	/** Live files. */
	get size(): number {
		return this.ids.size;
	}

	/** Segments, and whether the small ones should be merged. */
	get shape(): { segments: number; dead: number } {
		let dead = 0;
		for (const p of this.parts) dead += p.deadFiles;
		return { segments: this.parts.length, dead };
	}

	has(fileId: number): boolean {
		return this.ids.has(fileId);
	}

	/** The live files' ids, in no order: what a search with no word lists (each once, whichever segment holds it). */
	fileIds(): IterableIterator<number> {
		return this.ids.keys();
	}

	/** Pages (slides, sheets…) of a live file, 0 when it is not in the index. */
	pagesOf(fileId: number): number {
		const at = this.ids.get(fileId);
		return at ? (at.part.seg.pages[at.f] as number) : 0;
	}

	/** Add files as one new segment (files already indexed are replaced). */
	add(files: readonly DocFileInput[]): void {
		const g = this.addSteps(files);
		while (!g.next().done);
	}

	/** `add` in steps: queries may run between them and see the files once it returns. */
	*addSteps(files: readonly DocFileInput[], chunk?: number): Generator<void, void> {
		if (!files.length) return;
		const bytes = yield* buildSteps(files, chunk);
		for (const f of files) this.delete(f.fileId);
		this.addPart(DocSegment.of(bytes));
	}

	delete(fileId: number): void {
		const at = this.ids.get(fileId);
		if (!at) return;
		this.ids.delete(fileId);
		markDead(at.part, at.f);
	}

	/** Whether a merge is due: more small segments than allowed, or a segment over a quarter dead. */
	get wantsMerge(): boolean {
		if (this.parts.length > 1 + MAX_SMALL) return true;
		return this.parts.some((p) => p.deadFiles > 0 && p.deadFiles * 4 >= p.seg.fileCount);
	}

	/**
	 * Merge, in steps. `all`: every segment into one; otherwise all but the biggest (the small ones),
	 * or, when the biggest is over a quarter dead, everything. Files deleted while it runs stay deleted.
	 */
	*mergeSteps(all = false, chunk?: number): Generator<void, void> {
		if (!this.parts.length) return;
		let chosen = [...this.parts];
		if (!all) {
			const big = this.parts.reduce((a, b) => (b.seg.unitCount > a.seg.unitCount ? b : a));
			const bigDirty = big.deadFiles * 4 >= big.seg.fileCount && big.deadFiles > 0;
			chosen = bigDirty ? this.parts : this.parts.filter((p) => p !== big);
		}
		if (chosen.length === 1 && !(chosen[0] as Part).deadFiles) return;
		if (!chosen.length) return;
		const inputs: DocMergePart[] = chosen.map((p) => ({ seg: p.seg, dead: p.dead.slice() }));
		const seg = DocSegment.of(yield* mergeSteps(inputs, chunk));
		// Swap in: files of the merged parts move to the new segment; any that died meanwhile stay dead.
		const keep = this.parts.filter((p) => !chosen.includes(p));
		const order = this.parts.filter((p) => keep.includes(p) || p === chosen[0]);
		const part = this.newPart(seg);
		this.parts = order.map((p) => (p === chosen[0] ? part : p));
		for (let f = 0; f < seg.fileCount; f++) {
			const id = seg.fileId[f] as number;
			const at = this.ids.get(id);
			if (at && chosen.includes(at.part)) this.ids.set(id, { part, f });
			// Deleted (or replaced by a newer segment) while the merge ran.
			else markDead(part, f);
		}
	}

	merge(all = false): void {
		const g = this.mergeSteps(all);
		while (!g.next().done);
	}

	save(): DocEngineState {
		return {
			segments: this.parts.map((p) => ({ head: p.seg.buffer, postings: p.seg.postings })),
			dead: this.parts.map((p) => {
				const out: number[] = [];
				for (let f = 0; f < p.seg.fileCount; f++) if (p.dead[f]) out.push(p.seg.fileId[f] as number);
				return out;
			}),
		};
	}

	load(state: DocEngineState): void {
		this.parts = [];
		this.ids.clear();
		// The saved dead lists say which copy of a file is live, whatever the order: a merge puts its new
		// segment in its first part's place, which can be before an older segment holding the file's dead copy.
		state.segments.forEach(({ head, postings }, i) => {
			const part = this.newPart(new DocSegment(head, postings));
			this.parts.push(part);
			const dead = new Set(state.dead[i] ?? []);
			for (let f = 0; f < part.seg.fileCount; f++) {
				const id = part.seg.fileId[f] as number;
				if (dead.has(id)) markDead(part, f);
				else {
					// Two live copies cannot be saved; were they, the later one answers, as `add` would have it.
					const old = this.ids.get(id);
					if (old) markDead(old.part, old.f);
					this.ids.set(id, { part, f });
				}
			}
		});
	}

	/**
	 * Let go of each segment's query scratch (about 26 bytes a unit, 80 a file) and what reading its postings
	 * holds until the next query, which makes them again: for an index left alone a while.
	 */
	rest(): void {
		for (const p of this.parts) {
			p.scratch = null;
			p.seg.postings.rest();
		}
	}

	/** Bytes of query scratch held now. */
	get scratchBytes(): number {
		let n = 0;
		for (const p of this.parts) n += p.scratch?.byteLength ?? 0;
		return n;
	}

	/** The segments as they are (for the store and tests). */
	get segments(): readonly DocSegment[] {
		return this.parts.map((p) => p.seg);
	}

	private newPart(seg: DocSegment): Part {
		return { seg, dead: new Uint8Array(seg.fileCount), deadFiles: 0, deadUnits: 0, scratch: null };
	}

	private addPart(seg: DocSegment): Part {
		const part = this.newPart(seg);
		this.parts.push(part);
		for (let f = 0; f < seg.fileCount; f++) {
			const id = seg.fileId[f] as number;
			const old = this.ids.get(id);
			if (old && old.part !== part) this.delete(id);
			this.ids.set(id, { part, f });
		}
		return part;
	}

	query(q: Query, opts: DocQueryOptions = {}): DocQueryResult {
		const limit = opts.limit ?? 50;
		const slots = Math.max(1, Math.min(PAGES, opts.pages ?? PAGES));
		const parts = this.parts;
		const n = q.words.length;
		if (!n || !parts.length) return { hits: [], terms: [] };
		// Collection statistics across segments.
		let units = 0;
		let files = 0;
		let bodySum = 0;
		let bodyN = 0;
		let metaSum = 0;
		let metaN = 0;
		let fileSum = 0;
		let fileN = 0;
		for (const p of parts) {
			const st = p.seg.stats;
			units += p.seg.unitCount - p.deadUnits;
			files += p.seg.fileCount - p.deadFiles;
			bodySum += st[0] as number;
			bodyN += st[1] as number;
			metaSum += st[2] as number;
			metaN += st[3] as number;
			fileSum += st[4] as number;
			fileN += st[5] as number;
			p.scratch ??= new Scratch(p.seg.unitCount, p.seg.fileCount);
		}
		const NU = Math.max(1, units);
		const NF = Math.max(1, files);
		const avgBody = bodyN ? bodySum / bodyN : 1;
		const avgMeta = metaN ? metaSum / metaN : 1;
		const avgFile = fileN ? fileSum / fileN : 1;
		for (const p of parts) (p.scratch as Scratch).norms(p.seg, avgBody, avgMeta, avgFile);
		const limits = { prefixLimit: (len: number) => (len <= 2 ? SHORT_PREFIX_LIMIT : 64) };
		const isLast = (i: number): boolean => q.lastIsPrefix && i === n - 1;
		const plan = q.either ? planOf(q.either, n) : null;
		if (plan) for (const p of parts) (p.scratch as Scratch).bits ??= chipBits(p.seg.unitCount, p.seg.fileCount);
		const Q = ++this.q;
		const matchedTerms = new Set<string>();
		let ceilPage = 0;
		let ceilFile = 0;
		for (let i = 0; i < n; i++) {
			const word = q.words[i] as string;
			const lim = wordLimits(q, word, limits);
			let own = parts.map((p) => expand(p.seg.table, word, isLast(i), this.config, false, lim));
			let byTerm = bySpelling(own, parts);
			let held = 0;
			for (const x of byTerm.values()) held += x.df;
			// Near spellings only for a word the index does not hold as typed: "γάτα" does not bring in "γάλα".
			const asTyped = own.some((exps) => exps.some((x) => x.w >= EXACT_MIN && x.e === 0));
			if (held < TYPOS_BELOW && !asTyped) {
				own = parts.map((p) => expand(p.seg.table, word, isLast(i), this.config, true, lim));
				byTerm = bySpelling(own, parts);
			}
			// A typo candidate held by one unit in the whole index is noise (OCR makes such words), not a word,
			// unless it is all there is: a rare word typed one letter off ("Railcrad") still finds its file.
			let lone: [string, TermGroup] | null = null;
			for (const [term, x] of byTerm) {
				if (x.e === 0) continue;
				if (x.df >= TYPO_MIN_DF) continue;
				byTerm.delete(term);
				if (!lone || x.e < lone[1].e || (x.e === lone[1].e && x.w > lone[1].w)) lone = [term, x];
			}
			if (!byTerm.size && lone) byTerm.set(lone[0], lone[1]);
			const W = ++this.w;
			const single = byTerm.size === 1;
			const bit = plan ? (plan.wordBit[i] as number) : 0;
			let pageMax = 0;
			let fileMax = 0;
			for (const x of byTerm.values()) {
				const dfU = x.df;
				const idfU = Math.log(1 + (NU - dfU + 0.5) / (dfU + 0.5));
				const E = ++this.e;
				const wIdf = x.w * idfU;
				const gate = x.m;
				const outIdf = x.w0 * idfU;
				let filesWith = 0;
				for (const [p, t] of x.at) {
					const { seg, dead } = parts[p] as Part;
					const s = (parts[p] as Part).scratch as Scratch;
					const from = seg.table.postingStart(t);
					const to = seg.table.postingEnd(t);
					let pos = seg.postings.read(from, to);
					const post = seg.postings.bytes;
					const end = pos + to - from;
					let u = -1;
					while (pos < end) {
						// A posting as `readPosting` reads it (see `postings.ts`), with locals: this loop runs for every
						// posting a query reads, and a reader's state in an object costs it 10 to 15 %.
						let b = post[pos++] as number;
						let v = b & 0x7f;
						for (let sh = 7; b & 0x80; sh += 7) v |= ((b = post[pos++] as number) & 0x7f) << sh;
						v >>>= 0;
						let tf = 1;
						if (v & 1) {
							b = post[pos++] as number;
							tf = b & 0x7f;
							for (let sh = 7; b & 0x80; sh += 7) tf |= ((b = post[pos++] as number) & 0x7f) << sh;
							tf += 2;
						}
						u += (v >>> 1) + 1;
						const f = seg.unitFile[u] as number;
						if (dead[f]) continue;
						const inside = !gate || ((seg.fileLangs[f] as number) & gate) !== 0;
						if (!inside && !outIdf) continue;
						const c = ((inside ? wIdf : outIdf) * (s.uK[u] as number) * tf) / (tf + (s.uNorm[u] as number));
						if (single) {
							// The word's only term: straight into the query's totals.
							if (s.uQ[u] !== Q) {
								s.uQ[u] = Q;
								s.uTotal[u] = c;
								s.uMatched[u] = 1;
								if (plan && s.bits) s.bits.u[u] = bit;
								s.qUnits.push(u);
							} else {
								s.uTotal[u] = (s.uTotal[u] as number) + c;
								s.uMatched[u] = (s.uMatched[u] as number) + 1;
								if (bit && s.bits) s.bits.u[u] = (s.bits.u[u] as number) | bit;
							}
						} else if (s.uW[u] !== W) {
							s.uW[u] = W;
							s.uBest[u] = c;
							s.touchedU.push(u);
						} else if (c > (s.uBest[u] as number)) s.uBest[u] = c;
						if (s.fE[f] !== E) {
							s.fE[f] = E;
							s.fTf[f] = 0;
							s.touchedX.push(f);
							filesWith++;
						}
						s.fTf[f] = (s.fTf[f] as number) + tf;
					}
				}
				if (!filesWith) continue;
				matchedTerms.add(x.term);
				const idfF = Math.log(1 + (NF - filesWith + 0.5) / (filesWith + 0.5));
				pageMax = Math.max(pageMax, x.w * idfU);
				fileMax = Math.max(fileMax, x.w * idfF);
				const asTyped = x.w >= EXACT_MIN && x.e === 0;
				for (const p of parts) {
					const s = p.scratch as Scratch;
					const langs = p.seg.fileLangs;
					for (const f of s.touchedX) {
						if (asTyped && s.fExactW[f] !== W) {
							s.fExactW[f] = W;
							if (s.fExactQ[f] !== Q) {
								s.fExactQ[f] = Q;
								s.fExact[f] = 0;
							}
							s.fExact[f] = (s.fExact[f] as number) + 1;
						}
						const tf = s.fTf[f] as number;
						const w = gate && !((langs[f] as number) & gate) ? x.w0 : x.w;
						const c = (w * idfF * (K1 + 1) * tf) / (tf + (s.fNorm[f] as number));
						if (single) {
							if (s.fQ[f] !== Q) {
								s.fQ[f] = Q;
								s.fTotal[f] = c;
								s.fMatched[f] = 1;
								s.fEdits[f] = x.e;
								if (plan && s.bits) s.bits.f[f] = bit;
								s.qFiles.push(f);
							} else {
								s.fTotal[f] = (s.fTotal[f] as number) + c;
								s.fMatched[f] = (s.fMatched[f] as number) + 1;
								s.fEdits[f] = (s.fEdits[f] as number) + x.e;
								if (bit && s.bits) s.bits.f[f] = (s.bits.f[f] as number) | bit;
							}
						} else if (s.fW[f] !== W) {
							s.fW[f] = W;
							s.fBest[f] = c;
							s.fBestEdits[f] = x.e;
							s.touchedF.push(f);
						} else if (c > (s.fBest[f] as number)) {
							s.fBest[f] = c;
							s.fBestEdits[f] = x.e;
						}
					}
					s.touchedX.length = 0;
				}
			}
			ceilPage += pageMax * (K1 + 1);
			ceilFile += fileMax * (K1 + 1);
			for (const p of parts) {
				const s = p.scratch as Scratch;
				for (const u of s.touchedU) {
					if (s.uQ[u] !== Q) {
						s.uQ[u] = Q;
						s.uTotal[u] = 0;
						s.uMatched[u] = 0;
						if (plan && s.bits) s.bits.u[u] = 0;
						s.qUnits.push(u);
					}
					s.uTotal[u] = (s.uTotal[u] as number) + (s.uBest[u] as number);
					s.uMatched[u] = (s.uMatched[u] as number) + 1;
					if (bit && s.bits) s.bits.u[u] = (s.bits.u[u] as number) | bit;
				}
				for (const f of s.touchedF) {
					if (s.fQ[f] !== Q) {
						s.fQ[f] = Q;
						s.fTotal[f] = 0;
						s.fMatched[f] = 0;
						s.fEdits[f] = 0;
						if (plan && s.bits) s.bits.f[f] = 0;
						s.qFiles.push(f);
					}
					s.fTotal[f] = (s.fTotal[f] as number) + (s.fBest[f] as number);
					s.fMatched[f] = (s.fMatched[f] as number) + 1;
					s.fEdits[f] = (s.fEdits[f] as number) + (s.fBestEdits[f] as number);
					if (bit && s.bits) s.bits.f[f] = (s.bits.f[f] as number) | bit;
				}
				s.touchedU.length = 0;
				s.touchedF.length = 0;
			}
		}
		// Files left out: an excluded word, a group with all its words, the filters.
		for (const p of parts) {
			const s = p.scratch as Scratch;
			const { seg } = p;
			// An excluded word goes with its forms (-backup leaves out "backups" too).
			for (const word of q.excluded)
				for (const x of expand(seg.table, word, false, this.config, false, wordLimits(q, word)))
					if (x.w >= EXCLUDE_MIN)
						seg.forPostings(x.t, (u) => {
							const f = seg.unitFile[u] as number;
							if (weightIn(x, seg.fileLangs[f] as number) >= EXCLUDE_MIN) s.fX[f] = Q;
						});
			for (const g of q.groups ?? []) {
				let has = null as Set<number> | null;
				for (const word of g) {
					const t = exactTerm(seg.table, word);
					const these = new Set<number>();
					if (t >= 0) seg.forPostings(t, (u) => these.add(seg.unitFile[u] as number));
					has = has ? new Set([...has].filter((f: number) => these.has(f))) : these;
					if (!has.size) break;
				}
				for (const f of has ?? []) s.fX[f] = Q;
			}
		}
		const ok = (p: Part, f: number): boolean => {
			const s = p.scratch as Scratch;
			if (s.fX[f] === Q) return false;
			if (opts.kinds && !opts.kinds.has(p.seg.fileKind[f] as number)) return false;
			return !opts.allow || opts.allow(p.seg.fileId[f] as number);
		};
		// Page level: units with every word, else units with some, scaled by the share; each file keeps its best.
		// A file with no unit holding every word keeps its best partial ones, so its row shows where its words are.
		const any = !!opts.anyWord;
		// What a file or page can match: each word, and each chip once.
		const N = slotCount(q);
		// The share of the words a file or page has: squared, unless any word will do.
		const cut = (m: number): number => (m === N ? 1 : any ? m / N : (m / N) ** 2);
		// A page's or a file's words and chips matched.
		const unitSlots = (s: Scratch, u: number): number =>
			plan && s.bits ? slotsOf(plan, s.uMatched[u] as number, s.bits.u[u] as number) : (s.uMatched[u] as number);
		const fileSlots = (s: Scratch, f: number): number =>
			plan && s.bits ? slotsOf(plan, s.fMatched[f] as number, s.bits.f[f] as number) : (s.fMatched[f] as number);
		let allUnits = false;
		for (const p of any ? [] : parts) {
			const s = p.scratch as Scratch;
			for (const u of s.qUnits)
				if (unitSlots(s, u) === N && ok(p, p.seg.unitFile[u] as number)) {
					allUnits = true;
					break;
				}
			if (allUnits) break;
		}
		for (const p of parts) {
			const s = p.scratch as Scratch;
			for (const u of s.qUnits) if (unitSlots(s, u) === N) s.fullQ[p.seg.unitFile[u] as number] = Q;
			for (const u of s.qUnits) {
				const m = unitSlots(s, u);
				// Some words of a phrase choice only: nothing of the search.
				if (!m) continue;
				const f = p.seg.unitFile[u] as number;
				if (m !== N && s.fullQ[f] === Q) continue;
				const sc = (s.uTotal[u] as number) * cut(m);
				const base = f * PAGES;
				if (s.topQ[f] !== Q) {
					s.topQ[f] = Q;
					s.topU.fill(-1, base, base + PAGES);
					s.topS.fill(0, base, base + PAGES);
				}
				// Insert into the file's few best, best first.
				for (let k = 0; k < slots; k++) {
					if ((s.topU[base + k] as number) >= 0 && sc <= (s.topS[base + k] as number)) continue;
					for (let j = slots - 1; j > k; j--) {
						s.topU[base + j] = s.topU[base + j - 1] as number;
						s.topS[base + j] = s.topS[base + j - 1] as number;
					}
					s.topU[base + k] = u;
					s.topS[base + k] = sc;
					break;
				}
			}
			s.qUnits.length = 0;
		}
		// File level: files with every word, else with some; fused with their best page.
		let allFiles = false;
		for (const p of any ? [] : parts) {
			const s = p.scratch as Scratch;
			for (const f of s.qFiles)
				if (fileSlots(s, f) === N && ok(p, f)) {
					allFiles = true;
					break;
				}
			if (allFiles) break;
		}
		const cf = ceilFile || 1;
		const cp = ceilPage || 1;
		const key = any ? scoreOnly : plan ? betterChoices : better;
		const rank = opts.rank;
		const top = new TopK(limit, rank ? byGroup(key) : key);
		parts.forEach((p, pi) => {
			const s = p.scratch as Scratch;
			for (const f of s.qFiles) {
				const m = fileSlots(s, f);
				if (!m) continue;
				if (allFiles && m !== N && !opts.each) continue;
				if (!ok(p, f)) continue;
				const best = s.topQ[f] === Q && (s.topU[f * PAGES] as number) >= 0 ? (s.topS[f * PAGES] as number) : 0;
				const fused = (s.fTotal[f] as number) / cf + (MU * best) / cp;
				if (opts.each) {
					opts.each(p.seg.fileId[f] as number, fused, m);
					if (allFiles && m !== N) continue;
				}
				const spread = allUnits && m === N && s.fullQ[f] !== Q ? SPREAD : 1;
				const score = (allFiles ? fused : fused * cut(m)) * spread;
				const exact = s.fExactQ[f] === Q ? (s.fExact[f] as number) : 0;
				// The choices rank only files that hold every word and chip.
				const choices = plan && s.bits && allFiles ? choicesOf(plan, s.bits.f[f] as number) : 0;
				const c: Candidate = { p: pi, f, matched: m, edits: s.fEdits[f] as number, exact, score, choices };
				if (rank) c.group = rank(p.seg.fileId[f] as number);
				top.push(c);
			}
			s.qFiles.length = 0;
		});
		const hits = top.sorted().map((c): DocHit => {
			const p = parts[c.p] as Part;
			const s = p.scratch as Scratch;
			const { seg } = p;
			const list: DocHitUnit[] = [];
			if (s.topQ[c.f] === Q)
				for (let k = 0; k < slots; k++) {
					const u = s.topU[c.f * PAGES + k] as number;
					if (u < 0) break;
					// Name and properties are both unit 0: the better one only.
					if (list.some((x) => x.n === (seg.unitNo[u] as number))) continue;
					list.push({
						n: seg.unitNo[u] as number,
						kind: seg.unitKind[u] as UnitKind,
						score: s.topS[c.f * PAGES + k] as number,
					});
				}
			return {
				fileId: seg.fileId[c.f] as number,
				kind: seg.fileKind[c.f] as number,
				score: c.score,
				matched: c.matched,
				edits: c.edits,
				exact: c.exact,
				units: list,
				pages: seg.pages[c.f] as number,
				...(plan ? { choices: c.choices } : {}),
			};
		});
		return { hits, terms: markTerms(q, [...matchedTerms]) };
	}
}

/** Keeps the best `k` candidates: a binary heap with the worst on top. */
class TopK {
	private readonly heap: Candidate[] = [];
	constructor(
		private readonly k: number,
		private readonly better: (a: Candidate, b: Candidate) => boolean,
	) {}

	push(c: Candidate): void {
		const h = this.heap;
		if (h.length < this.k) {
			h.push(c);
			let i = h.length - 1;
			while (i > 0) {
				const p = (i - 1) >> 1;
				if (!this.better(h[p] as Candidate, h[i] as Candidate)) break;
				[h[p], h[i]] = [h[i] as Candidate, h[p] as Candidate];
				i = p;
			}
		} else if (h[0] && this.better(c, h[0])) {
			h[0] = c;
			let i = 0;
			for (;;) {
				const l = 2 * i + 1;
				const r = l + 1;
				let w = i;
				if (l < h.length && this.better(h[w] as Candidate, h[l] as Candidate)) w = l;
				if (r < h.length && this.better(h[w] as Candidate, h[r] as Candidate)) w = r;
				if (w === i) return;
				[h[w], h[i]] = [h[i] as Candidate, h[w] as Candidate];
				i = w;
			}
		}
	}

	sorted(): Candidate[] {
		return [...this.heap].sort((a, b) => (this.better(a, b) ? -1 : this.better(b, a) ? 1 : 0));
	}
}

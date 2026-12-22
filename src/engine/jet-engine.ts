import { noTypos } from "./analyzer";
import {
	COMPOUND_LANGS,
	type EngineConfig,
	type Expansion,
	exactTerm,
	expand,
	expandFirstLetter,
	markTerms,
	rootGroup,
	weightIn,
	wordLimits,
} from "./expand";
import { type ExplainOptions, explainWords, type WordsExplanation } from "./explain";
import type { NoteInput } from "./fields";
import { FIELDS } from "./fields";
import { type Either, type Query, slotCount } from "./query";
import { B_BODY, buildSegment, K1, type MergePart, mergeSegments, Segment } from "./segment";
import { STEMMERS, stemmable } from "./stem";
import { firstLetterTypos, typoMatches } from "./typos";

/** One result: the note, its score, how many query words it matched, and its typo edits in total. */
/** `exact`: the query words the note holds as typed (or, typed with the article, the bare Arabic word). */
export type Hit = {
	path: string;
	score: number;
	matched: number;
	edits: number;
	exact: number;
	/**
	 * With either-or chips only: the choices the note has, a bit each in the order of the chips (`picked`), and
	 * how they rank it (`choices`: more chips held by a word first, then more choices).
	 */
	picked?: number;
	choices?: number;
	/** The corrections the note holds, one for each word searched with another first letter that it has. */
	fixes?: string[];
};
export type QueryResult = {
	hits: Hit[];
	terms: string[];
	/** Notes left out for an excluded word (`-word`), at most a few thousand: a title row goes with them. */
	left?: string[];
	/** Every word of the query is spelled exactly in only one or two notes (those notes come first). */
	rare?: boolean;
	/**
	 * The words that found nothing and were searched with another first letter instead, in the query's order:
	 * what each was searched as (the corrected word, or the corrected start of the word being typed), the one
	 * in the most notes first. Only corrections that found a note.
	 */
	fixes?: Fix[];
};
/** A word searched as other words: `bitchen` as kitchen. */
export type Fix = { word: string; to: string[] };
export type QueryOptions = {
	limit?: number;
	now?: number;
	allow?: (path: string) => boolean;
	/** Rank fewer typo edits before score; by default the typo weights decide. */
	editsFirst?: boolean;
	/**
	 * Notes with some of the words too, scaled by the share matched, even when some note has them all
	 * (the answers re-rank's pool: a question's words are rarely all in the note that answers it).
	 */
	any?: boolean;
	/**
	 * Any word, ranked by score alone: a note with some of the words is scaled by the share it has (not its
	 * square) and never put after every note that has them all. For questions, whose words are rarely
	 * all in the note that answers them.
	 */
	anyWord?: boolean;
	/** The notes of each filter an either-or chip has as a choice (`{ set }` in the query's chips). */
	sets?: ReadonlyArray<Iterable<string>>;
	/**
	 * Pins and lower ranks: a note's group (0 pinned, 1 the rest, 2 ranked lower), ranked before everything
	 * else and before the top are kept, so a pinned note far down is still listed and a big lowered folder
	 * pushes nothing out. Absent: nothing is pinned or lowered, and the order is as it always was.
	 */
	rank?: (path: string) => number;
};

/** What the rest of Jet sees of an engine, so the engine can be swapped. */
export type SearchEngine = {
	build(notes: readonly NoteInput[]): void;
	upsert(note: NoteInput): void;
	upsertMany(notes: readonly NoteInput[]): void;
	delete(path: string): void;
	rename(from: string, to: string): void;
	query(q: Query, opts?: QueryOptions): QueryResult;
	save(): { base: ArrayBuffer; sidecar: Uint8Array };
	load(base: ArrayBuffer, sidecar?: Uint8Array): void;
	readonly size: number;
};

/**
 * Typos and fuzzy prefixes only rescue a word the vault barely has: when its own matches (exactly, as
 * a prefix, as a word form) are in fewer notes than this. "world" never brings "would" and "words".
 */
const TYPOS_BELOW = 3;
/** An excluded word's expansions this strong go with it: the word, its bare form, its word forms. */
const EXCLUDE_MIN = 0.8;
/** Notes left out by an excluded word, at most, reported for the title rows. */
const LEFT_MAX = 5000;
/**
 * A word spelled exactly in at least one note but in fewer than TYPOS_BELOW (it is rare here) puts those
 * notes first: wherever it sits, it counts at least as much as in a heading (RARE_FLOOR), and the word's
 * other forms, prefixes and compounds count for a quarter (RARE_OTHERS); a spelling a letter off keeps
 * its own weight. "trips", held
 * once in a body, is not buried by every note named "Trip".
 */
const RARE_FLOOR = 6;
const RARE_OTHERS = 0.25;
/** Pending notes past which the delta is frozen into a segment, and segments past which they are merged at once. */
const FREEZE = 256;
const MAX_SEGMENTS = 24;
const DAY = 86_400_000;
/** An expansion this strong is the word as typed: the exact term, or the bare Arabic form of it. */
const EXACT_MIN = 0.95;

export type { EngineConfig } from "./expand";

/** Per-segment scratch arrays, reused across queries; "stamps" mark which entries are current. */
class Scratch {
	readonly total: Float32Array;
	readonly matched: Uint32Array;
	/** Bit per query word: the word (or one of its expansions) is in the note's name. */
	readonly inName: Uint32Array;
	readonly wInName: Uint8Array;
	readonly edits: Uint16Array;
	/** Query words held as typed; `wExact` stamps the word being scored. */
	readonly exact: Uint16Array;
	readonly wExact: Uint32Array;
	readonly qStamp: Uint32Array;
	readonly best: Float32Array;
	readonly bestEdits: Uint8Array;
	readonly wStamp: Uint32Array;
	readonly exp: Float32Array;
	readonly eStamp: Uint32Array;
	readonly xStamp: Uint32Array;
	/** Either-or chips: per note, the chips' words it has (in any field, and in its name) and the filter choices it passes. Made on first need. */
	bits: { words: Uint32Array; name: Uint32Array; sets: Uint32Array } | null = null;
	q = 0;
	w = 0;
	e = 0;

	constructor(n: number) {
		this.total = new Float32Array(n);
		this.matched = new Uint32Array(n);
		this.inName = new Uint32Array(n);
		this.wInName = new Uint8Array(n);
		this.edits = new Uint16Array(n);
		this.exact = new Uint16Array(n);
		this.wExact = new Uint32Array(n);
		this.qStamp = new Uint32Array(n);
		this.best = new Float32Array(n);
		this.bestEdits = new Uint8Array(n);
		this.wStamp = new Uint32Array(n);
		this.exp = new Float32Array(n);
		this.eStamp = new Uint32Array(n);
		this.xStamp = new Uint32Array(n);
	}
}

type Part = { seg: Segment; dead: Uint8Array | null; scratch: Scratch; path: (d: number) => string };
type Candidate = {
	part: Part;
	d: number;
	matched: number;
	edits: number;
	exact: number;
	score: number;
	allInName: boolean;
	/** Either-or chips: how the choices rank the note, and which it has (0 without chips). */
	choices: number;
	picked: number;
	/** Its group (pinned, the rest, ranked lower), when there are pins or lower ranks. */
	group?: number;
};

/** The edits-first key: more words matched, then fewer typo edits, then higher score. */
const byKey = (a: Candidate, b: Candidate): boolean =>
	a.matched !== b.matched ? a.matched > b.matched : a.edits !== b.edits ? a.edits < b.edits : a.score > b.score;
/** Ranking key: more words matched, then score; typos weigh in through their weights. */
const byScore = (a: Candidate, b: Candidate): boolean =>
	a.matched !== b.matched ? a.matched > b.matched : a.score > b.score;
/** With either-or chips: more words and chips matched, then the choices' rank, then score, then the newest. */
const byChoices = (a: Candidate, b: Candidate): boolean =>
	a.matched !== b.matched
		? a.matched > b.matched
		: a.choices !== b.choices
			? a.choices > b.choices
			: a.score !== b.score
				? a.score > b.score
				: (a.part.seg.mtime[a.d] as number) > (b.part.seg.mtime[b.d] as number);
/** Any word: score alone. */
const byScoreOnly = (a: Candidate, b: Candidate): boolean => a.score > b.score;
/** Pins and lower ranks: the group first, then the key the search ranks by. */
const byGroup =
	(key: (a: Candidate, b: Candidate) => boolean) =>
	(a: Candidate, b: Candidate): boolean =>
		a.group !== b.group ? (a.group as number) < (b.group as number) : key(a, b);

/** A frozen segment with its tombstones (notes replaced or deleted since it was built). */
type SegPart = { seg: Segment; dead: Uint8Array; deadCount: number; renamed: Map<number, string>; scratch: Scratch };

/**
 * Jet's engine: frozen segments (one after a load or a merge; several while a
 * first build adds batches), a small delta segment rebuilt from the notes changed since, and
 * tombstones over the frozen ones. Queries read them all and skip tombstoned notes; `merge()` folds
 * everything into one segment (when idle, or before saving). Pure: runs in the worker and in tests.
 */
export class JetEngine implements SearchEngine {
	private config: EngineConfig = { stemming: ["en"] };
	private segs: SegPart[] = [];
	private ids = new Map<string, { s: SegPart; d: number }>();
	private pending = new Map<string, NoteInput>();
	private delta: Segment | null = null;
	private deltaScratch: Scratch | null = null;
	private inboundByName: Map<string, number> | null = null;

	/** Set the stemming languages (settings); root groups are built on first use per segment. */
	configure(config: EngineConfig): void {
		this.config = { stemming: [...config.stemming] };
	}

	/** Build what queries will need ahead of them (the reversed terms for compounds), e.g. when idle after a load. */
	warm(): void {
		if (!this.config.stemming.some((l) => COMPOUND_LANGS.has(l))) return;
		for (const s of this.segs) s.seg.table.endings();
	}

	get size(): number {
		let n = this.pending.size;
		for (const s of this.segs) n += s.seg.docCount - s.deadCount;
		return n;
	}

	/** Frozen segments and pending changes: what a merge would fold together. */
	get shape(): { segments: number; pending: number } {
		return { segments: this.segs.length, pending: this.pending.size };
	}

	/** Whether a merge is worth it now: several segments, or changes over 5% of the notes. */
	get wantsMerge(): boolean {
		return this.segs.length > 1 || this.pending.size > Math.max(20, 0.05 * this.size);
	}

	build(notes: readonly NoteInput[]): void {
		this.reset();
		const inbound = countInbound(notes);
		this.addPart(new Segment(buildSegment(notes, (n) => inbound.get(n) ?? 0)));
	}

	/**
	 * Add a batch of notes as a new frozen segment (a first build, newest notes first, searchable as it
	 * goes). Notes already indexed are replaced. Field lengths are scored against the first batch's
	 * averages so batches compare fairly.
	 */
	addBatch(notes: readonly NoteInput[]): void {
		if (!notes.length) return;
		let had = false;
		for (const n of notes) {
			this.kill(n.path);
			had = this.pending.delete(n.path) || had;
		}
		if (had) this.rebuildDelta();
		const inbound = this.inbound();
		this.addPart(new Segment(buildSegment(notes, inbound, this.segs[0]?.seg.averages)));
	}

	upsert(note: NoteInput): void {
		this.upsertMany([note]);
	}

	/**
	 * Notes changed together: the delta is built once for all of them, not once per note (it holds every
	 * pending note, so per note was quadratic: a fresh vault's metadata arriving after the first build
	 * sent 15,000 at once and the worker answered nothing for minutes). Past FREEZE pending notes the
	 * delta becomes a frozen segment, so each change costs its own notes only; the idle merge folds
	 * the segments together, or now when there are many.
	 */
	upsertMany(notes: readonly NoteInput[]): void {
		if (!notes.length) return;
		for (const n of notes) {
			this.kill(n.path);
			this.pending.set(n.path, n);
		}
		if (this.pending.size < FREEZE) {
			this.rebuildDelta();
			return;
		}
		const frozen = [...this.pending.values()];
		this.pending.clear();
		this.delta = null;
		this.deltaScratch = null;
		this.addPart(new Segment(buildSegment(frozen, this.inbound(), this.segs[0]?.seg.averages)));
		if (this.segs.length > MAX_SEGMENTS) this.merge();
	}

	delete(path: string): void {
		this.kill(path);
		if (this.pending.delete(path)) this.rebuildDelta();
	}

	/** Move a note's path. Its name terms change too, so the caller also sends the renamed note (upsert). */
	rename(from: string, to: string): void {
		// A note already at `to` (deleted, then another renamed there, as a sync applies them) goes first:
		// it must not stay live and unknown to `ids`.
		if (to !== from) {
			this.kill(to);
			if (this.pending.delete(to)) this.rebuildDelta();
		}
		const p = this.pending.get(from);
		if (p) {
			this.pending.delete(from);
			this.pending.set(to, { ...p, path: to });
			this.rebuildDelta();
			return;
		}
		const at = this.ids.get(from);
		if (!at) return;
		this.ids.delete(from);
		this.ids.set(to, at);
		at.s.renamed.set(at.d, to);
	}

	/** Fold every segment and the pending changes into one segment. */
	merge(): void {
		if (this.segs.length <= 1 && !this.pending.size && !(this.segs[0]?.deadCount ?? 0)) return;
		const parts: MergePart[] = this.segs.map((s) => ({
			seg: s.seg,
			dead: s.dead,
			path: (d) => s.renamed.get(d) ?? (s.seg.paths[d] as string),
		}));
		const delta = this.delta;
		if (delta) parts.push({ seg: delta, dead: null, path: (d) => delta.paths[d] as string });
		const merged = new Segment(mergeSegments(parts));
		this.reset();
		this.addPart(merged);
	}

	/**
	 * In how many live notes word `i`'s own expansions occur, counted up to TYPOS_BELOW: notes, not
	 * postings, so a dead copy or three word forms in one note count once.
	 */
	private liveNotes(parts: Part[], own: Array<Array<Array<{ t: number }>>>, i: number): number {
		let sum = 0;
		for (const [p, exps] of own.entries())
			for (const x of exps[i] ?? []) sum += (parts[p] as Part).seg.df[x.t] as number;
		if (sum < TYPOS_BELOW) return sum;
		const seen = new Set<number>();
		for (const [p, exps] of own.entries()) {
			const { seg, dead } = parts[p] as Part;
			const add = (d: number): boolean => {
				if (!dead?.[d]) seen.add(p * 0x1000000 + d);
				return seen.size >= TYPOS_BELOW;
			};
			for (const x of exps[i] ?? []) {
				for (let k = seg.metaOff[x.t] as number, end = seg.metaOff[x.t + 1] as number; k < end; k++)
					if (add(seg.metaDocs[k] as number)) return seen.size;
				if (seg.someBody(x.t, add)) return seen.size;
			}
		}
		return seen.size;
	}

	query(q: Query, opts: QueryOptions = {}): QueryResult {
		const limit = opts.limit ?? 50;
		const now = opts.now ?? Date.now();
		const parts = this.parts();
		const n = q.words.length;
		if (!n || !parts.length) return { hits: [], terms: [] };
		const N = Math.max(1, this.size);
		const terms = new Set<string>();
		const candidates: Candidate[] = [];
		const left: string[] = [];
		const { all: words, fixed } = this.searched(parts, q);
		const rare = q.words.map((w) => {
			let notes = 0;
			for (const { seg } of parts) {
				const t = exactTerm(seg.table, w);
				if (t >= 0) notes += seg.df[t] as number;
			}
			return notes > 0 && notes < TYPOS_BELOW;
		});
		const plan = q.either ? this.eitherPlan(q.either, n, parts.length, opts.sets ?? []) : null;
		// Per word searched with another first letter, per part: the correction each note holds best.
		const fixAt: Array<Map<Part, Map<number, string>> | undefined> = [];
		for (const [p, part] of parts.entries()) {
			const { seg, dead, scratch: s } = part;
			s.q++;
			const touchedQ: number[] = [];
			const bits = plan ? (s.bits ??= chipBits(seg.docCount)) : null;
			const avgBody = seg.averages[FIELDS.length] as number;
			for (let i = 0; i < n; i++) {
				const bit = plan ? (plan.wordBit[i] as number) : 0;
				s.w++;
				const touchedW: number[] = [];
				const exps = words[p]?.[i] ?? [];
				let fixes: Map<number, string> | null = null;
				if (fixed[i]) (fixAt[i] ??= new Map()).set(part, (fixes = new Map()));
				for (const x of exps) {
					const term = seg.terms[x.t] as string;
					const df = (seg.df[x.t] as number) + this.otherDf(seg, term);
					const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
					// The exact spelling (or the bare Arabic form) counts in full; anything else less for a rare word.
					const weight = rare[i] && x.w < 0.9 && x.e === 0 ? x.w * RARE_OTHERS : x.w;
					// A language's word form: elsewhere only as what else found it (a prefix), or not at all.
					const gate = x.m;
					const outside = gate === 0 ? 0 : rare[i] && x.w0 < 0.9 && x.e === 0 ? x.w0 * RARE_OTHERS : x.w0;
					const langs = seg.langs;
					const asTyped = x.w >= EXACT_MIN && x.e === 0;
					s.e++;
					const touchedE: number[] = [];
					for (let k = seg.metaOff[x.t] as number, end = seg.metaOff[x.t + 1] as number; k < end; k++) {
						const d = seg.metaDocs[k] as number;
						if (dead?.[d] || (gate && !((langs[d] as number) & gate) && !outside)) continue;
						s.eStamp[d] = s.e;
						s.exp[d] = seg.metaScore[k] as number;
						touchedE.push(d);
						if (seg.metaInName[k]) {
							// Name hits are noted per word, for the title boost: any expansion counts.
							if (s.wStamp[d] !== s.w) {
								s.wStamp[d] = s.w;
								s.best[d] = 0;
								s.bestEdits[d] = x.e;
								touchedW.push(d);
							}
							s.wInName[d] = 1;
							if (asTyped) s.wExact[d] = s.w;
						}
					}
					// Body postings, decoded inline: (doc gap, count) varint pairs.
					const body = seg.body;
					let pos = seg.bodyOff[x.t] as number;
					const end = seg.bodyOff[x.t + 1] as number;
					let d = -1;
					while (pos < end) {
						let b = body[pos++] as number;
						let gap = b & 0x7f;
						for (let sh = 7; b & 0x80; sh += 7) gap |= ((b = body[pos++] as number) & 0x7f) << sh;
						b = body[pos++] as number;
						let tf = b & 0x7f;
						for (let sh = 7; b & 0x80; sh += 7) tf |= ((b = body[pos++] as number) & 0x7f) << sh;
						d += gap + 1;
						if (dead?.[d] || (gate && !((langs[d] as number) & gate) && !outside)) continue;
						const len = seg.bodyLen[d] as number;
						const sb = (tf * (K1 + 1)) / (tf + K1 * (1 - B_BODY + (B_BODY * len) / avgBody));
						if (s.eStamp[d] === s.e) s.exp[d] = (s.exp[d] as number) + sb;
						else {
							s.eStamp[d] = s.e;
							s.exp[d] = sb;
							touchedE.push(d);
						}
					}
					if (touchedE.length) terms.add(term);
					if (asTyped) for (const doc of touchedE) s.wExact[doc] = s.w;
					// Max over a word's expansions: forty "exp…" words do not add up.
					for (const doc of touchedE) {
						const c =
							(gate && !((langs[doc] as number) & gate) ? outside : weight) *
							idf *
							(rare[i] && x.w >= 0.9
								? Math.max(s.exp[doc] as number, RARE_FLOOR)
								: (s.exp[doc] as number));
						if (s.wStamp[doc] !== s.w) {
							s.wStamp[doc] = s.w;
							s.best[doc] = c;
							s.bestEdits[doc] = x.e;
							s.wInName[doc] = 0;
							touchedW.push(doc);
							if (fixes && x.fix !== undefined) fixes.set(doc, x.fix);
						} else if (c > (s.best[doc] as number)) {
							s.best[doc] = c;
							s.bestEdits[doc] = x.e;
							if (fixes && x.fix !== undefined) fixes.set(doc, x.fix);
						}
					}
				}
				// Counted, not a bit per word: a pasted paragraph of 33 words keeps AND.
				for (const doc of touchedW) {
					if (s.qStamp[doc] !== s.q) {
						s.qStamp[doc] = s.q;
						s.total[doc] = 0;
						s.matched[doc] = 0;
						s.inName[doc] = 0;
						s.edits[doc] = 0;
						s.exact[doc] = 0;
						if (bits) clearBits(bits, doc);
						touchedQ.push(doc);
					}
					if (bit && bits) {
						bits.words[doc] = (bits.words[doc] as number) | bit;
						if (s.wInName[doc]) bits.name[doc] = (bits.name[doc] as number) | bit;
					}
					if (s.wExact[doc] === s.w) s.exact[doc] = (s.exact[doc] as number) + 1;
					if (s.wInName[doc]) s.inName[doc] = (s.inName[doc] as number) + 1;
					s.total[doc] = (s.total[doc] as number) + (s.best[doc] as number);
					s.matched[doc] = (s.matched[doc] as number) + 1;
					s.edits[doc] = (s.edits[doc] as number) + (s.bestEdits[doc] as number);
				}
			}
			// A filter's notes, for the chips that have it as a choice: a note may pass by it alone.
			if (plan && bits)
				for (const [j, d] of plan.setDocs[p] ?? []) {
					if (s.qStamp[d] !== s.q) {
						s.qStamp[d] = s.q;
						s.total[d] = 0;
						s.matched[d] = 0;
						s.inName[d] = 0;
						s.edits[d] = 0;
						s.exact[d] = 0;
						clearBits(bits, d);
						touchedQ.push(d);
					}
					bits.sets[d] = (bits.sets[d] as number) | (1 << j);
				}
			// The notes of a choice with words: only the notes its words may already hold.
			if (plan?.withDocs && bits)
				for (const [j, d] of plan.withDocs[p] ?? [])
					if (s.qStamp[d] === s.q) bits.sets[d] = (bits.sets[d] as number) | (1 << j);
			// Exclusions: notes with an excluded word are dropped.
			// A group goes only when the note has all of its terms.
			for (const g of q.groups ?? []) {
				let docs: Set<number> | null = null;
				for (const word of g) {
					const t = exactTerm(seg.table, word);
					const has = new Set<number>();
					if (t >= 0) {
						for (let k = seg.metaOff[t] as number, end = seg.metaOff[t + 1] as number; k < end; k++)
							has.add(seg.metaDocs[k] as number);
						seg.forBody(t, (doc) => has.add(doc));
					}
					const prev: Set<number> | null = docs;
					docs = prev ? new Set([...prev].filter((d: number) => has.has(d))) : has;
					if (!docs.size) break;
				}
				for (const d of docs ?? []) s.xStamp[d] = s.q;
			}
			// An excluded word goes with its forms (-backup leaves out "backups" too), not its prefixes or near spellings.
			for (const word of q.excluded)
				for (const x of expand(seg.table, word, false, this.config, false, wordLimits(q, word))) {
					if (x.w < EXCLUDE_MIN) continue;
					const t = x.t;
					const out = (doc: number): void => {
						if (weightIn(x, seg.langs[doc] as number) >= EXCLUDE_MIN) s.xStamp[doc] = s.q;
					};
					for (let k = seg.metaOff[t] as number, end = seg.metaOff[t + 1] as number; k < end; k++)
						out(seg.metaDocs[k] as number);
					seg.forBody(t, out);
				}
			if (q.excluded.length || q.groups?.length)
				for (let d = 0; d < s.xStamp.length && left.length < LEFT_MAX; d++)
					if (s.xStamp[d] === s.q && !dead?.[d]) left.push(part.path(d));
			for (const d of touchedQ) {
				if (s.xStamp[d] === s.q) continue;
				if (opts.allow && !opts.allow(part.path(d))) continue;
				const c: Candidate = {
					part,
					d,
					matched: s.matched[d] as number,
					edits: s.edits[d] as number,
					exact: s.exact[d] as number,
					score: s.total[d] as number,
					allInName: s.inName[d] === n,
					choices: 0,
					picked: 0,
				};
				if (plan && bits && !rankChoices(c, plan, s.inName[d] as number, bits, d)) continue;
				candidates.push(c);
			}
		}
		// AND first; if no note has every word, notes with some, scaled by the share matched. A chip counts once.
		const slots = slotCount(q);
		const all = opts.any || opts.anyWord ? [] : candidates.filter((c) => c.matched === slots);
		const pool = all.length ? all : candidates;
		// The name is compared with what was typed: with chips there is no one text, only "has every word".
		const typed = plan ? null : q.words.join(" ");
		const key = opts.anyWord ? byScoreOnly : plan ? byChoices : opts.editsFirst ? byKey : byScore;
		const rank = opts.rank;
		const top = new TopK(limit, rank ? byGroup(key) : key);
		for (const c of pool) {
			const { seg } = c.part;
			let score = c.score;
			// The choices rank only notes that hold every word and chip; with none, score alone, as without chips.
			if (plan && !all.length) c.choices = 0;
			// Any word: scaled by the share of the words the note has; else only when no note has them all.
			if (opts.anyWord) score *= c.matched / slots;
			else if (!all.length) score *= (c.matched / slots) ** 2;
			const name = seg.names[c.d] as string;
			if (typed !== null && name === typed) score *= 2;
			else if (typed !== null && name.startsWith(q.lastIsPrefix ? typed : `${typed} `)) score *= 1.5;
			else if (c.allInName) score *= 1.4;
			const days = Math.max(0, (now - (seg.mtime[c.d] as number)) / DAY);
			score *= 1 + 0.2 * Math.exp(-days / 45);
			score *= 1 + 0.08 * Math.log2(1 + (seg.inLinks[c.d] as number));
			c.score = score;
			if (rank) c.group = rank(c.part.path(c.d));
			top.push(c);
		}
		const fixes = fixList(q.words, fixAt, pool);
		return {
			hits: top.sorted().map((c) => ({
				path: c.part.path(c.d),
				score: c.score,
				matched: c.matched,
				edits: c.edits,
				exact: c.exact,
				...(plan ? { picked: c.picked >>> 0, choices: c.choices } : {}),
				...(fixAt.length ? heldFixes(fixAt, c) : {}),
			})),
			terms: markTerms(q, [...terms]),
			rare: rare.every(Boolean),
			...(left.length ? { left } : {}),
			...(fixes.length ? { fixes } : {}),
		};
	}

	/**
	 * What each word is searched as, per part: its own expansions (exact, prefixes, word forms, compounds),
	 * with typos when it is in fewer than TYPOS_BELOW notes, and, when even those find no note, its typos with
	 * another first letter (`fixed`). The query and the explanation read words through here alike.
	 */
	private searched(parts: Part[], q: Query): { all: Expansion[][][]; typos: boolean[]; fixed: boolean[] } {
		const n = q.words.length;
		const isLast = (i: number): boolean => q.lastIsPrefix && i === n - 1;
		// Each word's own expansions in every part, and in how many notes they occur (for TYPOS_BELOW).
		const all = parts.map((part) =>
			q.words.map((w, i) => expand(part.seg.table, w, isLast(i), this.config, false, wordLimits(q, w))),
		);
		const typos = q.words.map((_, i) => this.liveNotes(parts, all, i) < TYPOS_BELOW);
		const fixed = q.words.map(() => false);
		for (const [i, w] of q.words.entries()) {
			if (!typos[i]) continue;
			for (const [p, part] of parts.entries())
				(all[p] as Expansion[][])[i] = expand(
					part.seg.table,
					w,
					isLast(i),
					this.config,
					true,
					wordLimits(q, w),
				);
			// Found nothing in any of those ways: its first letter may be the typo.
			if (!firstLetterTypos(w) || this.finds(parts, all, i)) continue;
			fixed[i] = true;
			for (const [p, part] of parts.entries())
				(all[p] as Expansion[][])[i] = expandFirstLetter(part.seg.table, w, isLast(i));
		}
		return { all, typos, fixed };
	}

	/** Whether word `i`'s expansions reach a live note where they count (a word form only in its languages). */
	private finds(parts: Part[], all: Expansion[][][], i: number): boolean {
		for (const [p, { seg, dead }] of parts.entries())
			for (const x of all[p]?.[i] ?? []) {
				const counts = (d: number): boolean => !dead?.[d] && weightIn(x, seg.langs[d] as number) > 0;
				for (let k = seg.metaOff[x.t] as number, end = seg.metaOff[x.t + 1] as number; k < end; k++)
					if (counts(seg.metaDocs[k] as number)) return true;
				if (seg.someBody(x.t, counts)) return true;
			}
		return false;
	}

	/**
	 * What the chips ask, laid out for the scoring loop: each chip word's bit, each choice's words as a mask
	 * (or its filter), and, per part, the notes of each filter choice that part holds.
	 */
	private eitherPlan(either: Either, n: number, nParts: number, sets: ReadonlyArray<Iterable<string>>): Plan {
		const wordBit = new Int32Array(n);
		let next = 0;
		const bitOf = (i: number): number => {
			if (!wordBit[i] && next < 32) wordBit[i] = 1 << next++;
			return wordBit[i] as number;
		};
		let j = 0;
		const chips: PlanChoice[][] = either.chips.map((chip) =>
			chip.map((c): PlanChoice => {
				const bit = j++;
				let mask = 0;
				// A word past the last bit: the choice can never hold.
				let never = false;
				for (const i of c.words) {
					const b = bitOf(i);
					if (b) mask |= b;
					else never = true;
				}
				return { bit, mask, set: c.set ?? -1, never, words: c.words.length > 0 };
			}),
		);
		let leadMask = 0;
		for (let i = 0; i < either.lead && i < n; i++) leadMask |= wordBit[i] as number;
		const setDocs: Array<Array<[number, number]>> = Array.from({ length: nParts }, () => []);
		const withDocs: Array<Array<[number, number]>> | null = chips.some((chip) =>
			chip.some((c) => c.words && c.set >= 0),
		)
			? Array.from({ length: nParts }, () => [])
			: null;
		const segAt = new Map(this.segs.map((sp, i) => [sp, i] as const));
		const delta = this.delta;
		let deltaAt: Map<string, number> | null = null;
		for (const chip of chips)
			for (const c of chip) {
				if (c.set < 0) continue;
				// A choice with words: its notes only mark what the words found.
				const to = c.words && withDocs ? withDocs : setDocs;
				for (const path of sets[c.set] ?? []) {
					const at = this.ids.get(path);
					if (at) {
						to[segAt.get(at.s) ?? -1]?.push([c.bit, at.d]);
						continue;
					}
					if (!delta || !this.pending.has(path)) continue;
					deltaAt ??= new Map(delta.paths.map((x, d) => [x, d] as const));
					const d = deltaAt.get(path);
					if (d !== undefined) to[this.segs.length]?.push([c.bit, d]);
				}
			}
		return { wordBit, chips, leadMask, free: n - either.lead, setDocs, withDocs };
	}

	/**
	 * Why a search lists what it does, and (with a path) why that note is where it is or not there. Runs
	 * only when asked, in its own code (`explain.ts`): `query` does not know it exists.
	 */
	explain(q: Query, path: string | null, opts: ExplainOptions): WordsExplanation {
		const parts = this.parts();
		const kit = {
			parts,
			size: this.size,
			typosBelow: TYPOS_BELOW,
			searched: this.searched(parts, q),
			exactTerm: (seg: Segment, word: string) => exactTerm(seg.table, word),
			locate: (p: string) => {
				const at = this.ids.get(p);
				if (at) return { p: this.segs.indexOf(at.s), d: at.d };
				const d = this.delta?.paths.indexOf(p) ?? -1;
				return d >= 0 ? { p: this.segs.length, d } : null;
			},
			query: (qq: Query, o: QueryOptions) => this.query(qq, o),
		};
		return explainWords(kit, q, path, opts);
	}

	/** The index as a base (one segment: merged first if needed) and a sidecar of nothing pending. */
	save(): { base: ArrayBuffer; sidecar: Uint8Array } {
		if (this.segs.length !== 1) this.merge();
		const base = this.segs[0];
		if (!base) throw new Error("nothing to save");
		const side = {
			dead: [...base.dead.keys()].filter((i) => base.dead[i]),
			renamed: [...base.renamed],
			pending: [...this.pending.values()],
		};
		return { base: base.seg.buffer, sidecar: new TextEncoder().encode(JSON.stringify(side)) };
	}

	load(base: ArrayBuffer, sidecar?: Uint8Array): void {
		this.reset();
		const part = this.addPart(new Segment(base));
		if (!sidecar?.byteLength) return;
		const side = JSON.parse(new TextDecoder().decode(sidecar)) as {
			dead: number[];
			renamed: Array<[number, string]>;
			pending: NoteInput[];
		};
		// A dead note is not indexed any more: out of `ids` too, or catch-up would skip it.
		for (const id of side.dead) {
			this.markDead(part, id);
			const p = part.seg.paths[id];
			if (p !== undefined && this.ids.get(p)?.d === id) this.ids.delete(p);
		}
		for (const [id, path] of side.renamed) {
			if (part.dead[id]) continue;
			const old = part.seg.paths[id];
			if (old !== undefined) this.ids.delete(old);
			this.ids.set(path, { s: part, d: id });
			part.renamed.set(id, path);
		}
		for (const p of side.pending) this.pending.set(p.path, p);
		this.rebuildDelta();
	}

	/**
	 * For a query that found nothing: each word not in the index replaced by the closest
	 * spelling the index has (up to two edits, the most used one), and how many notes that finds.
	 */
	suggest(q: Query): { text: string | null; notes: number } {
		// Every part, not the first segment alone: a word only a new note has is suggested too.
		const segs = this.parts().map((p) => p.seg);
		if (!segs.length || !q.words.length) return { text: null, notes: 0 };
		let changed = false;
		const words = q.words.map((w) => {
			if (segs.some((seg) => exactTerm(seg.table, w) >= 0) || noTypos(w) || w.length < 3) return w;
			let best: { t: string; df: number; e: number } | null = null;
			for (const seg of segs)
				for (const m of typoMatches(seg.table, w, 2, { limit: 200 })) {
					if (m.prefix) continue;
					const df = seg.df[m.index] as number;
					if (!best || m.edits < best.e || (m.edits === best.e && df > best.df))
						best = { t: seg.terms[m.index] as string, df, e: m.edits };
				}
			if (!best) return w;
			changed = true;
			return best.t;
		});
		if (!changed) return { text: null, notes: 0 };
		const text = words.join(" ");
		const notes = this.query({ words, excluded: q.excluded, phrases: [], lastIsPrefix: false }, { limit: 1000 })
			.hits.length;
		return { text: notes ? text : null, notes };
	}

	/**
	 * In how many live notes each word occurs, its word forms included (the root groups of the stemming
	 * languages): how rare the word is in the vault, for re-ranking answers by their best line. A note
	 * with three forms of a word counts once.
	 */
	docFreq(words: readonly string[]): number[] {
		const parts = this.parts();
		return words.map((w) => {
			const seen = new Set<number>();
			for (const [p, { seg, dead }] of parts.entries()) {
				const add = (d: number): boolean => {
					if (!dead?.[d]) seen.add(p * 0x1000000 + d);
					return false;
				};
				const forms = new Set<number>();
				const exact = exactTerm(seg.table, w);
				if (exact >= 0) forms.add(exact);
				for (const lang of this.config.stemming)
					if (stemmable(lang, w)) for (const t of rootGroup(seg.table, lang, STEMMERS[lang](w))) forms.add(t);
				for (const t of forms) {
					for (let k = seg.metaOff[t] as number, end = seg.metaOff[t + 1] as number; k < end; k++)
						add(seg.metaDocs[k] as number);
					seg.someBody(t, add);
				}
			}
			return seen.size;
		});
	}

	/**
	 * The notes whose text has every word exactly (no prefix, typo or word form), anywhere: body, name,
	 * headings, tags or folder. A scope's name mentioned outside the scope tells how ambiguous it is.
	 */
	mentions(words: readonly string[]): string[] {
		const out: string[] = [];
		if (!words.length) return out;
		for (const part of this.parts()) {
			const { seg, dead } = part;
			let docs: Set<number> | null = null;
			for (const w of words) {
				const t = exactTerm(seg.table, w);
				const has = new Set<number>();
				if (t >= 0) {
					for (let k = seg.metaOff[t] as number, end = seg.metaOff[t + 1] as number; k < end; k++)
						has.add(seg.metaDocs[k] as number);
					const body = seg.body;
					let pos = seg.bodyOff[t] as number;
					const end = seg.bodyOff[t + 1] as number;
					let d = -1;
					while (pos < end) {
						let b = body[pos++] as number;
						let gap = b & 0x7f;
						for (let sh = 7; b & 0x80; sh += 7) gap |= ((b = body[pos++] as number) & 0x7f) << sh;
						// The count that follows is not needed: skip its varint.
						while ((body[pos++] as number) & 0x80);
						d += gap + 1;
						has.add(d);
					}
				}
				const prev: Set<number> | null = docs;
				docs = prev ? new Set<number>([...prev].filter((x: number) => has.has(x))) : has;
				if (!docs.size) break;
			}
			for (const d of docs ?? []) if (!dead?.[d]) out.push(part.path(d));
		}
		return out;
	}

	/** A live note's modified time as indexed, or undefined when the index does not have it. */
	mtimeOf(path: string): number | undefined {
		const p = this.pending.get(path);
		if (p) return p.mtime;
		const at = this.ids.get(path);
		return at ? at.s.seg.mtime[at.d] : undefined;
	}

	/** The paths and modified times of every live note (to catch up with the vault by mtime). */
	mtimes(): Array<[string, number]> {
		const out: Array<[string, number]> = [];
		for (const [path, at] of this.ids) out.push([path, at.s.seg.mtime[at.d] as number]);
		for (const n of this.pending.values()) out.push([n.path, n.mtime]);
		return out;
	}

	private reset(): void {
		this.segs = [];
		this.ids.clear();
		this.pending.clear();
		this.delta = null;
		this.deltaScratch = null;
		this.inboundByName = null;
	}

	private addPart(seg: Segment): SegPart {
		const part: SegPart = {
			seg,
			dead: new Uint8Array(seg.docCount),
			deadCount: 0,
			renamed: new Map(),
			scratch: new Scratch(seg.docCount),
		};
		this.segs.push(part);
		seg.paths.forEach((p, d) => this.ids.set(p, { s: part, d }));
		this.inboundByName = null;
		return part;
	}

	private kill(path: string): void {
		const at = this.ids.get(path);
		if (!at) return;
		this.ids.delete(path);
		this.markDead(at.s, at.d);
	}

	private markDead(part: SegPart, d: number): void {
		if (part.dead[d]) return;
		part.dead[d] = 1;
		part.deadCount++;
	}

	/** Inbound links by note name, from the frozen segments (for notes in the delta). */
	private inbound(): (name: string) => number {
		const byName = (this.inboundByName ??= (() => {
			const m = new Map<string, number>();
			for (const s of this.segs)
				s.seg.paths.forEach((p, d) =>
					m.set((p.split("/").pop() ?? p).replace(/\.md$/i, "").toLowerCase(), s.seg.inLinks[d] as number),
				);
			return m;
		})());
		return (name) => byName.get(name) ?? 0;
	}

	private rebuildDelta(): void {
		const notes = [...this.pending.values()];
		if (!notes.length) {
			this.delta = null;
			this.deltaScratch = null;
			return;
		}
		// The delta scores with the first segment's statistics, so its notes compare fairly.
		this.delta = new Segment(buildSegment(notes, this.inbound(), this.segs[0]?.seg.averages));
		this.deltaScratch = new Scratch(this.delta.docCount);
	}

	private parts(): Part[] {
		const out: Part[] = this.segs.map((s) => ({
			seg: s.seg,
			dead: s.dead,
			scratch: s.scratch,
			path: (d) => s.renamed.get(d) ?? (s.seg.paths[d] as string),
		}));
		const delta = this.delta;
		if (delta && this.deltaScratch)
			out.push({ seg: delta, dead: null, scratch: this.deltaScratch, path: (d) => delta.paths[d] as string });
		return out;
	}

	/** The term's document frequency in the other parts (for one idf across all of them). */
	private otherDf(seg: Segment, term: string): number {
		let n = 0;
		for (const s of this.segs)
			if (s.seg !== seg) {
				const t = exactTerm(s.seg.table, term);
				if (t >= 0) n += s.seg.df[t] as number;
			}
		if (this.delta && this.delta !== seg) {
			const t = exactTerm(this.delta.table, term);
			if (t >= 0) n += this.delta.df[t] as number;
		}
		return n;
	}
}

/**
 * A choice of a chip, for the scoring loop: its bit in `picked`, its words' bits, and its notes (`set` >= 0).
 * `never`: a word of it is past the last bit. `words`: it has words.
 */
type PlanChoice = { bit: number; mask: number; set: number; never: boolean; words: boolean };
type Plan = {
	/** Per query word, its bit among the chips' words (0: no chip has it). */
	wordBit: Int32Array;
	chips: PlanChoice[][];
	/** The bits of the words that are there only as choices. */
	leadMask: number;
	/** How many words are words to find (not only choices). */
	free: number;
	/** Per part, the notes of each choice without words: [the choice's bit, the note]. */
	setDocs: Array<Array<[number, number]>>;
	/** Per part, the notes of each choice with words: [the choice's bit, the note] (null: no such choice). */
	withDocs: Array<Array<[number, number]>> | null;
};

const chipBits = (n: number): NonNullable<Scratch["bits"]> => ({
	words: new Uint32Array(n),
	name: new Uint32Array(n),
	sets: new Uint32Array(n),
});

const clearBits = (b: NonNullable<Scratch["bits"]>, d: number): void => {
	b.words[d] = 0;
	b.name[d] = 0;
	b.sets[d] = 0;
};

/** The corrections note `c` holds, one for each corrected word it has (none: nothing said). */
const heldFixes = (
	fixAt: ReadonlyArray<ReadonlyMap<Part, ReadonlyMap<number, string>> | undefined>,
	c: Candidate,
): { fixes?: string[] } => {
	const out: string[] = [];
	for (const byPart of fixAt) {
		const fix = byPart?.get(c.part)?.get(c.d);
		if (fix !== undefined && !out.includes(fix)) out.push(fix);
	}
	return out.length ? { fixes: out } : {};
};

/**
 * The corrections the listed notes hold, per word in the query's order, the one held by the most notes first
 * (each note counted once, for the correction it holds best). Notes left out (excluded, outside the scope,
 * without every word when some note has them all) do not count.
 */
const fixList = (
	words: readonly string[],
	fixAt: ReadonlyArray<ReadonlyMap<Part, ReadonlyMap<number, string>> | undefined>,
	pool: readonly Candidate[],
): Fix[] => {
	const out: Fix[] = [];
	for (const [i, byPart] of fixAt.entries()) {
		if (!byPart) continue;
		const counts = new Map<string, number>();
		for (const c of pool) {
			const fix = byPart.get(c.part)?.get(c.d);
			if (fix !== undefined) counts.set(fix, (counts.get(fix) ?? 0) + 1);
		}
		if (!counts.size) continue;
		const to = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([t]) => t);
		out.push({ word: words[i] as string, to });
	}
	return out;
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

/**
 * A note's chips: `matched` becomes the words to find it has plus the chips it holds (each once), `choices`
 * ranks it (chips held by a word, so a note that only passes a filter comes after, then how many choices), and
 * `picked` says which choices. False when the note holds nothing of the search (some words of a phrase only).
 */
const rankChoices = (
	c: Candidate,
	plan: Plan,
	inName: number,
	bits: NonNullable<Scratch["bits"]>,
	d: number,
): boolean => {
	const words = bits.words[d] as number;
	const name = bits.name[d] as number;
	const sets = bits.sets[d] as number;
	let held = 0;
	let byWord = 0;
	let count = 0;
	let named = 0;
	let picked = 0;
	for (const chip of plan.chips) {
		let has = false;
		let word = false;
		let inNameToo = false;
		for (const x of chip) {
			const ok = (x.set < 0 || ((sets >>> x.bit) & 1) === 1) && !x.never && (words & x.mask) === x.mask;
			if (!ok) continue;
			has = true;
			count++;
			picked |= 1 << x.bit;
			if (x.words) {
				word = true;
				if ((name & x.mask) === x.mask) inNameToo = true;
			}
		}
		if (has) held++;
		if (word) byWord++;
		if (inNameToo) named++;
	}
	const matched = c.matched - ones(words & plan.leadMask) + held;
	if (!matched) return false;
	c.matched = matched;
	c.choices = byWord * 64 + count;
	c.picked = picked;
	c.allInName = inName - ones(name & plan.leadMask) === plan.free && named === plan.chips.length;
	return true;
};

/** Keeps the best `k` candidates by the ranking key: a small binary heap with the worst on top. */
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
			this.up(h.length - 1);
		} else if (h[0] && this.better(c, h[0])) {
			h[0] = c;
			this.down(0);
		}
	}

	sorted(): Candidate[] {
		return [...this.heap].sort((a, b) => (this.better(a, b) ? -1 : this.better(b, a) ? 1 : 0));
	}

	private up(i: number): void {
		const h = this.heap;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!this.better(h[p] as Candidate, h[i] as Candidate)) break;
			[h[p], h[i]] = [h[i] as Candidate, h[p] as Candidate];
			i = p;
		}
	}

	private down(i: number): void {
		const h = this.heap;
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

/** How many notes link to each note name (lower case). */
export const countInbound = (notes: readonly NoteInput[]): Map<string, number> => {
	const m = new Map<string, number>();
	for (const n of notes)
		for (const t of new Set(n.linkTargets.map((x) => x.toLowerCase()))) m.set(t, (m.get(t) ?? 0) + 1);
	return m;
};

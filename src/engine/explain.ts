import { weightIn } from "./expand";
import type { Hit, QueryOptions, QueryResult } from "./jet-engine";
import { type Query, slotCount } from "./query";
import type { Segment } from "./segment";

/**
 * Why a search listed what it did, and why one note is where it is or not there: the facts only (numbers
 * and flags), computed when asked. The search itself never calls this and is not changed by it: the note's
 * place comes from running the real query once, and the rest from lookups in the index for that one note.
 * The words of the answer are made elsewhere.
 */

/** How a typed word reached an index term (`first`: a typo of its first letter, as it found nothing else). */
export type WordKind = "exact" | "prefix" | "form" | "typo" | "first";

export type WordFact = {
	word: string;
	/** The last word as typed: also read as the start of longer words. */
	prefix: boolean;
	/** Live notes each kind of match reaches (a note counts once for each kind). */
	notes: Record<WordKind, number>;
	/** Typos were tried: the word is in fewer notes than the limit. */
	typos: boolean;
	/** Spelled exactly in at least one note but in few: those notes go first. */
	rare: boolean;
	/** In the asked-about note: how it reached the word, and where. Null: no note asked about, or none of it. */
	inNote: { kinds: WordKind[]; name: boolean; fields: boolean; body: number } | null;
	/** It found nothing, so it was searched with another first letter: as these words, most notes first. */
	fixed?: string[];
};

export type Factors = {
	/** The name is the typed words, starts with them, or has every one of them. */
	name: "exact" | "start" | "all" | null;
	nameFactor: number;
	days: number;
	recency: number;
	inLinks: number;
	links: number;
	/** The share of words matched: squared when no note had them all, as it is for a question. */
	partial: number;
};

export type NoteFact = {
	/** The index holds the note. */
	indexed: boolean;
	/** The allowed set (scope, filters) lets it through. */
	allowed: boolean;
	/** How many of the words it holds, in any form. */
	matched: number;
	/** The excluded words it holds. */
	holdsExcluded: string[];
	/** Its place in the whole list (1 is best), when it is in it. */
	rank: number | null;
	score: number | null;
	factors: Factors | null;
};

export type WordsExplanation = {
	kind: "words";
	words: WordFact[];
	excluded: string[];
	list: {
		/** Notes listed before the cut. */
		total: number;
		/** Notes that hold every word. */
		withAll: number;
		/** No note holds every word: the list is of notes with some. */
		relaxed: boolean;
		/** A question: notes with any of its words, more of them counting more. */
		question: boolean;
		/** What the window shows: the rest is cut. */
		limit: number;
	};
	note: NoteFact | null;
	/** Either-or chips: per chip, the notes each of its choices finds (within the scope and filters). */
	either?: number[][];
};

export type ExplainOptions = {
	limit: number;
	now: number;
	allow?: (path: string) => boolean;
	/** A question: ranked by any of its words (see `QueryOptions.anyWord`). */
	anyWord?: boolean;
	/** The notes of the filters the query's chips have as choices (see `QueryOptions.sets`). */
	sets?: ReadonlyArray<Iterable<string>>;
	/** Pins and lower ranks, as the search ranks by them (see `QueryOptions.rank`). */
	rank?: (path: string) => number;
};

type Expansion = { t: number; w: number; e: number; m: number; w0: number; fix?: string };
type Part = { seg: Segment; dead: Uint8Array | null };

/** What the engine lends: its parts and the lookups the query uses, so the two read the index the same way. */
export type Kit = {
	parts: Part[];
	size: number;
	typosBelow: number;
	/** What each word is searched as, per part, as the query reads it: whether typos were tried, and the first letter. */
	searched: { all: Expansion[][][]; typos: boolean[]; fixed: boolean[] };
	exactTerm: (seg: Segment, word: string) => number;
	/** Where a live note is: its part and its number there. */
	locate: (path: string) => { p: number; d: number } | null;
	query: (q: Query, opts: QueryOptions) => QueryResult;
};

const DAY = 86_400_000;

const kindOf = (seg: Segment, x: Expansion, exact: number, word: string, isLast: boolean): WordKind => {
	if (x.fix !== undefined) return "first";
	if (x.t === exact || (x.e === 0 && x.w >= 0.9)) return "exact";
	if (x.e > 0) return "typo";
	if (isLast && (seg.terms[x.t] as string).startsWith(word)) return "prefix";
	return "form";
};

/** The note's postings for a term: in its name, in other indexed fields, and how many times in the body. */
const holds = (seg: Segment, t: number, d: number): { name: boolean; fields: boolean; body: number } => {
	let name = false;
	let fields = false;
	for (let k = seg.metaOff[t] as number, end = seg.metaOff[t + 1] as number; k < end; k++) {
		if (seg.metaDocs[k] !== d) continue;
		if (seg.metaInName[k]) name = true;
		else fields = true;
	}
	let body = 0;
	seg.forBody(t, (doc, tf) => {
		if (doc === d) body = tf;
	});
	return { name, fields, body };
};

const has = (seg: Segment, word: string, d: number, kit: Kit): boolean => {
	const t = kit.exactTerm(seg, word);
	if (t < 0) return false;
	const h = holds(seg, t, d);
	return h.name || h.fields || h.body > 0;
};

/** The corrections that reached a note, the one in the most notes first (then by spelling). */
const mostFirst = (fixes: ReadonlyMap<string, ReadonlySet<number>>): string[] =>
	[...fixes]
		.filter(([, notes]) => notes.size > 0)
		.sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))
		.map(([w]) => w);

/**
 * `path` null explains the search alone. The real query runs once with no cut, so the note's rank and score
 * are the ones a search gives.
 */
export const explainWords = (kit: Kit, q: Query, path: string | null, o: ExplainOptions): WordsExplanation => {
	const { parts } = kit;
	const n = q.words.length;
	const at = path !== null ? kit.locate(path) : null;
	const isLast = (i: number): boolean => q.lastIsPrefix && i === n - 1;
	const { all, typos: tried, fixed } = kit.searched;
	const words: WordFact[] = q.words.map((word, i) => {
		const typos = tried[i] === true;
		const seen: Record<WordKind, Set<number>> = {
			exact: new Set(),
			prefix: new Set(),
			form: new Set(),
			typo: new Set(),
			first: new Set(),
		};
		// Searched with another first letter: the notes each correction reaches.
		const fixes = new Map<string, Set<number>>();
		let rareNotes = 0;
		const found = new Set<WordKind>();
		let name = false;
		let fields = false;
		let body = 0;
		for (const [p, { seg, dead }] of parts.entries()) {
			const exact = kit.exactTerm(seg, word);
			if (exact >= 0) rareNotes += seg.df[exact] as number;
			for (const x of all[p]?.[i] ?? []) {
				const kind = kindOf(seg, x, exact, word, isLast(i));
				// A language's word form counts only in notes of that language, as in the search.
				const counts = (d: number): boolean => weightIn(x, seg.langs[d] as number) > 0;
				let fix: Set<number> | null = null;
				if (x.fix !== undefined) fixes.set(x.fix, (fix = fixes.get(x.fix) ?? new Set()));
				const add = (d: number): void => {
					if (dead?.[d] || !counts(d)) return;
					seen[kind].add(p * 0x1000000 + d);
					fix?.add(p * 0x1000000 + d);
				};
				for (let k = seg.metaOff[x.t] as number, end = seg.metaOff[x.t + 1] as number; k < end; k++)
					add(seg.metaDocs[k] as number);
				seg.forBody(x.t, add);
				if (at && at.p === p && counts(at.d)) {
					const h = holds(seg, x.t, at.d);
					if (h.name || h.fields || h.body) {
						found.add(kind);
						name ||= h.name;
						fields ||= h.fields;
						body += h.body;
					}
				}
			}
		}
		return {
			word,
			prefix: isLast(i),
			notes: {
				exact: seen.exact.size,
				prefix: seen.prefix.size,
				form: seen.form.size,
				typo: seen.typo.size,
				first: seen.first.size,
			},
			typos,
			rare: rareNotes > 0 && rareNotes < kit.typosBelow,
			inNote: at && found.size ? { kinds: [...found], name, fields, body } : null,
			...(fixed[i] && fixes.size ? { fixed: mostFirst(fixes) } : {}),
		};
	});

	// The real list, uncut: what a search would show, and where the note stands in it.
	const any = !!o.anyWord;
	const sets = o.sets ? { sets: o.sets } : {};
	const hits: Hit[] = n
		? kit.query(q, {
				limit: Math.max(1, kit.size),
				now: o.now,
				allow: o.allow,
				...(any ? { anyWord: true } : {}),
				...sets,
				...(o.rank ? { rank: o.rank } : {}),
			}).hits
		: [];
	// A chip counts once, whichever of its choices a note has.
	const slots = slotCount(q);
	const withAll = hits.filter((h) => h.matched === slots).length;
	// Each choice on its own: the notes with all of its words (any form, as the search reads them) among its notes,
	// or the notes it is kept to that the search may list.
	const either = q.either?.chips.map((chip) =>
		chip.map((c) => {
			const set = c.set === undefined ? null : new Set(o.sets?.[c.set] ?? []);
			if (set && !c.words.length) return [...set].filter((p) => kit.locate(p) && (!o.allow || o.allow(p))).length;
			const words = c.words.map((i) => q.words[i] as string);
			const allow = set ? (p: string) => set.has(p) && (!o.allow || o.allow(p)) : o.allow;
			return kit
				.query(
					{
						words,
						excluded: [...q.excluded],
						phrases: [],
						lastIsPrefix: false,
						...(q.forms ? { forms: q.forms } : {}),
					},
					{ limit: Math.max(1, kit.size), now: o.now, allow },
				)
				.hits.filter((h) => h.matched === words.length).length;
		}),
	);
	const list = {
		total: hits.length,
		withAll,
		relaxed: !any && n > 0 && withAll === 0 && hits.length > 0,
		question: any,
		limit: o.limit,
	};
	const base = { kind: "words" as const, words, excluded: [...q.excluded], list, ...(either ? { either } : {}) };
	if (path === null) return { ...base, note: null };

	const matched = words.filter((w) => w.inNote).length;
	const holdsExcluded: string[] = [];
	if (at) {
		const { seg } = parts[at.p] as Part;
		for (const w of q.excluded) if (has(seg, w, at.d, kit)) holdsExcluded.push(w);
		for (const g of q.groups ?? []) if (g.every((w) => has(seg, w, at.d, kit))) holdsExcluded.push(g.join(" "));
	}
	const place = hits.findIndex((h) => h.path === path);
	const hit = place >= 0 ? (hits[place] as Hit) : null;
	let factors: Factors | null = null;
	if (hit && at) {
		const { seg } = parts[at.p] as Part;
		const typed = q.words.join(" ");
		const name = seg.names[at.d] as string;
		// With chips, as the search has it: every word to find in the name, and a choice of each chip.
		const inName = (i: number): boolean => !!words[i]?.inNote?.name;
		const every = q.either
			? words.every((_, i) => i < (q.either?.lead ?? 0) || inName(i)) &&
				q.either.chips.every((chip) => chip.some((c) => "words" in c && c.words.every(inName)))
			: words.length > 0 && words.every((w) => w.inNote?.name);
		const kind =
			!q.either && name === typed
				? "exact"
				: !q.either && name.startsWith(q.lastIsPrefix ? typed : `${typed} `)
					? "start"
					: every
						? "all"
						: null;
		const days = Math.max(0, (o.now - (seg.mtime[at.d] as number)) / DAY);
		const inLinks = seg.inLinks[at.d] as number;
		factors = {
			name: kind,
			nameFactor: kind === "exact" ? 2 : kind === "start" ? 1.5 : kind === "all" ? 1.4 : 1,
			days,
			recency: 1 + 0.2 * Math.exp(-days / 45),
			inLinks,
			links: 1 + 0.08 * Math.log2(1 + inLinks),
			partial: any ? hit.matched / slots : list.relaxed ? (hit.matched / slots) ** 2 : 1,
		};
	}
	return {
		...base,
		note: {
			indexed: at !== null,
			allowed: o.allow ? o.allow(path) : true,
			matched,
			holdsExcluded,
			rank: place >= 0 ? place + 1 : null,
			score: hit ? hit.score : null,
			factors,
		},
	};
};

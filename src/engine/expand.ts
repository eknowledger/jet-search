import { arabicBare, cjkChar, hashLike, noTypos, segmented, type WordForm } from "./analyzer";
import { languageBit, STEMMERS, sharingLetters, type StemLanguage, stemmable } from "./stem";
import { stemArabic } from "./stem/arabic";
import { englishForm, otherSpellings } from "./stem/english";
import { lowerBound, prefixRange, typoBudget, typoMatches } from "./typos";

/**
 * How a typed word becomes index terms: the exact term, prefixes of the last word, typos, word forms
 * and compound parts, each with how much it counts. Shared by the notes engine and the files engine:
 * it reads only a sorted term list and its counts, so any index with those can use it. Pure.
 */

/** What expansion reads of an index: its sorted terms and how many entries hold each. */
export type TermTable = { readonly terms: string[]; readonly df: Uint32Array };

/**
 * Limits an engine may set for its own index (the notes engine sets none): fewer prefix expansions for a
 * short word. And what the word's spelling says (`wordLimits`): another spelling it stands for in full.
 */
export type ExpandLimits = {
	prefixLimit?: (len: number) => number;
	also?: string | null;
	/** False: no word forms (an Arabic word whose ال is its own, which the stemmer would take for the article). */
	stem?: boolean;
	/** `also` may be another word: it counts this much (else 0.95, nearly the word as typed). */
	alsoWeight?: number;
	/** A kanji standing for a verb (戻る → 戻): only the pairs where kana follows it. */
	kanaAfter?: boolean;
	/** `also` is the word as typed with its tones (mẹ); the folded word (me) counts this much. */
	plainWeight?: number;
	/** Typed in Persian or Urdu letters: their word forms only (ثانیه is not الثاني). */
	persian?: boolean;
	/** The word as typed is a scrap (ال and a letter): its own term is not matched, only words beginning so. */
	noExact?: boolean;
};

/** The limits for one query word, with what its spelling says (the query's `forms`). */
export const wordLimits = (
	q: { forms?: ReadonlyMap<string, WordForm> },
	word: string,
	limits: ExpandLimits = {},
): ExpandLimits => {
	const f = q.forms?.get(word);
	if (!f) return limits;
	return {
		...limits,
		also: f.also,
		...(f.alWord ? { stem: false } : {}),
		...(f.weak ? { alsoWeight: WEAK_ALSO } : {}),
		...(f.kanaAfter ? { kanaAfter: true } : {}),
		...(f.toned ? { alsoWeight: 1, plainWeight: TONELESS } : {}),
		...(f.persian ? { persian: true } : {}),
		...(f.faint ? { alsoWeight: 0.3 } : {}),
		...(f.fragment && f.prefix ? { noExact: true } : {}),
	};
};

// Expansion weights.
const EXACT = 1;
/** A Vietnamese word typed with tones (mẹ, mother) found without them (me): under the word forms. */
const TONELESS = 0.6;
const ARABIC_LETTER = /[\u0600-\u06ff]/u;
/** Particles after a noun, which no verb's kanji is followed by. */
const JA_PARTICLES = new Set(["の", "は", "が", "を", "に", "で", "と", "も", "へ", "や", "ね", "よ"]);
/** Compounds ending with a Thai (Lao, Khmer, Burmese) word, only for a word held alone fewer times than this. */
const COMPOUND_BELOW = 3;
/** A Hebrew word without the letters before it: under its word forms, as it may be another word. */
const WEAK_ALSO = 0.7;
const PREFIX = 0.7;
const PREFIX_LIMIT = 64;
const TYPO1 = 0.55;
const TYPO2 = 0.35;
const FUZZY_PREFIX = 0.4;
/** Longer words that start like a typo of the word being typed, at most. */
const FUZZY_LIMIT = 200;
/** Word forms: a word's root group, below the exact word. */
const STEM = 0.8;
const STEM_LIMIT = 32;
/** Compound parts: compounds that start or end with the word, below word forms. */
const COMPOUND = 0.6;
const COMPOUND_LIMIT = 32;
export const COMPOUND_LANGS: ReadonlySet<StemLanguage> = new Set(["de", "nl", "sv"]);
/** Languages written in Latin letters, whose word forms can join English words to others. */
const LATIN_LANGS: ReadonlySet<StemLanguage> = new Set([
	"fr",
	"de",
	"es",
	"it",
	"pt",
	"nl",
	"sv",
	"nb",
	"da",
	"tr",
	"pl",
	"cs",
]);
/** Linking letters between the parts of a compound (Arbeit-s-zeit, Kirche-n-turm). */
const LINKS = ["", "s", "es", "n", "en", "e"];

/** What the engine expands words with: stemming languages (English by default). */
export type EngineConfig = { stemming: readonly StemLanguage[] };

/**
 * A term a word expands to: its index, how much it counts, and its typo edits. Found only by a language's
 * rules (its word forms, compound parts), `m` holds those languages' bits: the term counts `w` in a note
 * that can be in one of them, elsewhere `w0` (what it counts found otherwise, as a prefix; 0 for nothing).
 * `m` 0: it counts `w` in every note.
 */
export type Expansion = { t: number; w: number; e: number; m: number; w0: number };

/** What expansion `x` counts in a note of languages `langs` (0: it does not match there). */
export const weightIn = (x: Expansion, langs: number): number => (x.m === 0 || (langs & x.m) !== 0 ? x.w : x.w0);

/** `sharingLetters` per settings (a query expands many words with the same ones). */
const gates = new WeakMap<readonly StemLanguage[], number>();
const gatedLanguages = (langs: readonly StemLanguage[]): number => {
	let m = gates.get(langs);
	if (m === undefined) gates.set(langs, (m = sharingLetters(langs)));
	return m;
};

/** Per segment, built on first need: root groups found so far, and its terms sorted by their reverse. */
type Extras = { groups: Map<string, number[]>; reversed: { keys: string[]; ids: Int32Array } | null };
const extras = new WeakMap<TermTable, Extras>();
const extrasOf = (seg: TermTable): Extras => {
	let x = extras.get(seg);
	if (!x) extras.set(seg, (x = { groups: new Map(), reversed: null }));
	return x;
};

/** Arabic prefixes a light stem drops: words in a group may start with any of them. */
const AR_PREFIXES = [
	"",
	"\u0648",
	"\u0627\u0644",
	"\u0628\u0627\u0644",
	"\u0643\u0627\u0644",
	"\u0641\u0627\u0644",
	"\u0644\u0644",
	"\u0648\u0627\u0644",
];

/**
 * The terms of a segment sharing a word's stem in a language (its root group), most frequent
 * first. A stem is (nearly always) a prefix of its words, so only the terms starting with the stem's
 * first letters are stemmed: no table is built ahead, and a group costs a few hundred stems once.
 */
export const rootGroup = (seg: TermTable, lang: StemLanguage, stem: string): number[] => {
	const x = extrasOf(seg);
	const key = `${lang}:${stem}`;
	const known = x.groups.get(key);
	if (known) return known;
	const terms = seg.terms;
	const stemOf = STEMMERS[lang];
	// A short stem's words may change its end (try → trying, use → using, sky → skies): start the scan
	// from two letters then; the 5,000-term cap bounds it.
	const head = stem.length <= 3 ? stem.slice(0, 2) : stem.slice(0, Math.max(3, stem.length - 2));
	const out: number[] = [];
	for (const pre of lang === "ar" ? AR_PREFIXES : [""]) {
		const [from, to] = prefixRange(terms, pre + head);
		for (let t = from; t < to && t < from + 5000; t++) {
			const term = terms[t] as string;
			if (stemmable(lang, term) && stemOf(term) === stem) out.push(t);
		}
	}
	out.sort((a, b) => (seg.df[b] as number) - (seg.df[a] as number));
	if (x.groups.size > 2000) x.groups.clear();
	x.groups.set(key, out);
	return out;
};

const reverse = (s: string): string => [...s].reverse().join("");

/** The segment's terms sorted by their reversed spelling (to find compounds ending with a word). */
export const reversedTerms = (seg: TermTable): { keys: string[]; ids: Int32Array } => {
	const x = extrasOf(seg);
	if (x.reversed) return x.reversed;
	const pairs = seg.terms
		.map((t, i) => [reverse(t), i] as const)
		.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
	x.reversed = { keys: pairs.map((p) => p[0]), ids: Int32Array.from(pairs.map((p) => p[1])) };
	return x.reversed;
};
export const exactTerm = (seg: TermTable, word: string): number => {
	const terms = seg.terms;
	const i = lowerBound(terms, word);
	return terms[i] === word ? i : -1;
};

/**
 * The terms in [from, to) other than `skip`: all of them in order when there are at most `cap`, else
 * the `cap` held by the most entries, most first (ties in index order). One pass with a small heap, so
 * a two-letter prefix over a million terms does not sort tens of thousands of them.
 */
export const commonest = (df: Uint32Array, from: number, to: number, skip: number, cap: number): number[] => {
	const all = to - from - (skip >= from && skip < to ? 1 : 0);
	if (all <= cap) {
		const out: number[] = [];
		for (let t = from; t < to; t++) if (t !== skip) out.push(t);
		return out;
	}
	// A min-heap of the best so far: its top is the worst kept (fewest entries, then the later index).
	const heap: number[] = [];
	const worse = (a: number, b: number): boolean => {
		const x = df[a] as number;
		const y = df[b] as number;
		return x < y || (x === y && a > b);
	};
	const swap = (i: number, j: number): void => {
		const v = heap[i] as number;
		heap[i] = heap[j] as number;
		heap[j] = v;
	};
	for (let t = from; t < to; t++) {
		if (t === skip || cap <= 0) continue;
		if (heap.length < cap) {
			heap.push(t);
			for (let i = heap.length - 1; i > 0;) {
				const p = (i - 1) >> 1;
				if (!worse(heap[i] as number, heap[p] as number)) break;
				swap(i, p);
				i = p;
			}
		} else if (worse(heap[0] as number, t)) {
			heap[0] = t;
			for (let i = 0; ;) {
				const l = 2 * i + 1;
				const r = l + 1;
				let m = i;
				if (l < heap.length && worse(heap[l] as number, heap[m] as number)) m = l;
				if (r < heap.length && worse(heap[r] as number, heap[m] as number)) m = r;
				if (m === i) break;
				swap(i, m);
				i = m;
			}
		}
	}
	return heap.sort((a, b) => (df[b] as number) - (df[a] as number) || a - b);
};

/**
 * The terms to mark for a search: a Chinese or Japanese character typed alone is marked alone, not with
 * the character beside it in each pair it matched (的 in 到的 and 中的).
 */
export const markTerms = (
	q: { words: readonly string[]; forms?: ReadonlyMap<string, WordForm> },
	terms: readonly string[],
): string[] => {
	const words = q.words;
	// Not a verb's kanji (戻る → 戻): its pairs with kana are the verb's forms, marked whole.
	const singles = words.filter((w) => cjkChar(w) && !q.forms?.get(w)?.kanaAfter);
	if (!singles.length) return [...terms];
	const own = new Set(words);
	const out = new Set<string>();
	for (const t of terms) {
		const s = !own.has(t) && [...t].length === 2 ? singles.find((c) => t.includes(c)) : undefined;
		out.add(s ?? t);
	}
	return [...out];
};

/** The index terms a typed word matches, with how much each counts; typos only when asked. */
export const expand = (
	seg: TermTable,
	word: string,
	isLast: boolean,
	config: EngineConfig,
	typos: boolean,
	limits: ExpandLimits = {},
): Expansion[] => {
	const terms = seg.terms;
	const wordy = !/\p{N}/u.test(word);
	const best = new Map<number, Expansion>();
	const put = (t: number, w: number, e: number, m = 0): void => {
		// A checksum or an encoded blob is no word's prefix or near spelling (but a typed hash's: 9f86d0).
		if (wordy && w < EXACT * 0.95 && hashLike(terms[t] as string)) return;
		const cur = best.get(t);
		if (!cur) {
			best.set(t, { t, w, e, m, w0: m ? 0 : w });
			return;
		}
		if (!m && w > cur.w0) cur.w0 = w;
		if (w > cur.w) {
			cur.w = w;
			cur.e = e;
			cur.m = m;
		} else if (w === cur.w && cur.m) cur.m = m ? cur.m | m : 0;
		// Found as well without a language's rules: it counts as much in every note.
		if (cur.m && cur.w0 >= cur.w) cur.m = 0;
	};
	// A language's rules count in every note, as with no language told (and cost nothing more), unless another
	// language of the same letters is on.
	const gated = gatedLanguages(config.stemming);
	const exact = exactTerm(seg, word);
	if (exact >= 0 && !limits.kanaAfter && !limits.noExact) put(exact, EXACT * (limits.plainWeight ?? 1), 0);
	// Typed with the article (المكتبة): also the word without it, which notes index (not for أل, ألم);
	// typed with ä: also with ae.
	const also = limits.also !== undefined ? limits.also : arabicBare(word);
	if (also) {
		const b = exactTerm(seg, also);
		if (b >= 0) put(b, EXACT * (limits.alsoWeight ?? 0.95), 0);
	}
	// English in its other spelling, British or American (colour, color; centre, center): the same word.
	if (config.stemming.includes("en"))
		for (const v of otherSpellings(word)) {
			const b = exactTerm(seg, v);
			if (b >= 0) put(b, EXACT * 0.95, 0);
		}
	const len = word.length;
	// A number typed is a number: no prefixes for a short one ("20" is not 200, 2025), no near spellings at all.
	const number = /^\p{N}+$/u.test(word);
	if (isLast && len >= 2 && !(number && len < 4)) {
		const [from, to] = prefixRange(terms, word);
		const cap = limits.prefixLimit?.(len) ?? PREFIX_LIMIT;
		for (const t of commonest(seg.df, from, to, exact, cap))
			put(t, PREFIX * Math.sqrt(len / (terms[t] as string).length), 0);
		// Typed with the article (التعلي…): the word also begins bare, as والتعليم and للتعليم index it.
		if (also && ARABIC_LETTER.test(also) && also.length >= 3) {
			const [af, at] = prefixRange(terms, also);
			for (const t of commonest(seg.df, af, at, -1, cap))
				put(t, PREFIX * 0.95 * Math.sqrt(also.length / (terms[t] as string).length), 0);
		}
	}
	// One Chinese or Japanese character: the pairs that start or end with it (猫 in 我的猫很可爱).
	if (cjkChar(word) && limits.kanaAfter) {
		// A verb's kanji (戻る → 戻): its pairs with kana after it (戻っ, 戻り, 戻る), not the kanji alone, a
		// word that holds it (一戻, 履行) or a noun with a particle (行の, 行は).
		const [from, to] = prefixRange(terms, word);
		for (let t = from; t < to && t < from + PREFIX_LIMIT * 4; t++) {
			const pair = terms[t] as string;
			if (t !== exact && /^.\p{Script=Hiragana}$/u.test(pair) && !JA_PARTICLES.has(pair.slice(-1)))
				put(t, EXACT, 0);
		}
		if (exact >= 0 && best.size === 0) put(exact, EXACT, 0);
	} else if (cjkChar(word)) {
		const [from, to] = prefixRange(terms, word);
		for (let t = from; t < to && t < from + PREFIX_LIMIT; t++) if (t !== exact) put(t, EXACT, 0);
		const rev = reversedTerms(seg);
		let k = 0;
		for (let lo = lowerBound(rev.keys, word); lo < rev.keys.length && k < PREFIX_LIMIT; lo++, k++) {
			if (!(rev.keys[lo] as string).startsWith(word)) break;
			const t = rev.ids[lo] as number;
			if (t !== exact && (terms[t] as string).length === 2) put(t, EXACT, 0);
		}
	}
	const budget = !typos || noTypos(word) || /\p{N}/u.test(word) ? 0 : typoBudget(word);
	if (budget > 0) {
		const fuzzy = isLast && len >= 4;
		let fuzzyCount = 0;
		let corrected = false;
		const longer: Array<{ index: number; edits: number }> = [];
		for (const m of typoMatches(terms, word, budget, { fuzzyPrefix: fuzzy, prefixBudget: 1, limit: 500 })) {
			if (!m.prefix) {
				put(m.index, m.edits === 1 ? TYPO1 : TYPO2, m.edits);
				if (m.edits > 0) corrected = true;
			} else if (m.edits > 0 && fuzzyCount++ < FUZZY_LIMIT) longer.push(m);
		}
		// A whole word one edit away is a better guess than longer words that start like one.
		if (!corrected) for (const m of longer) put(m.index, FUZZY_PREFIX, m.edits);
	}
	// Word forms: the root group of the word in each stemming language.
	// With English on, another Latin-letter language's forms only for a word of five letters or more: its
	// rules would join short English words to other words (the and their, list and listen, with and within).
	const english = config.stemming.includes("en");
	for (const lang of limits.stem === false ? [] : config.stemming) {
		if (!stemmable(lang, word)) continue;
		if (english && lang !== "en" && LATIN_LANGS.has(lang) && len < 5) continue;
		// An Arabic word the index holds as typed keeps its leading و (وزير is not و and زير).
		const stem = lang === "ar" ? stemArabic(word, exact >= 0, limits.persian === true) : STEMMERS[lang](word);
		const group = rootGroup(seg, lang, stem);
		let k = 0;
		for (const t of group) {
			if (t === exact) continue;
			// English: forms of the word, not other words Porter2 gives the same stem (experience, experiment).
			if (lang === "en" && !englishForm(word, terms[t] as string)) continue;
			put(t, STEM, 0, gated & languageBit(lang));
			if (++k >= STEM_LIMIT) break;
		}
	}
	// Thai, Lao, Khmer, Burmese: the segmenter keeps a compound whole (ประเทศไทย, กรุงเทพมหานคร), so a word
	// also finds the compounds that end with it after two letters or more (ไทย, มหานคร). Its start is found
	// as a prefix. The first part need not be a term of this segment: a file's segment may not hold it.
	// Only to rescue a word the index barely holds alone: ภาพ is not คุณภาพ (quality) or สุขภาพ (health).
	if (len >= 3 && segmented(word) && (exact < 0 || (seg.df[exact] as number) < COMPOUND_BELOW)) {
		const rev = reversedTerms(seg);
		const key = reverse(word);
		let k = 0;
		for (let lo = lowerBound(rev.keys, key); lo < rev.keys.length && k < COMPOUND_LIMIT; lo++) {
			if (!(rev.keys[lo] as string).startsWith(key)) break;
			const t = rev.ids[lo] as number;
			const head = (terms[t] as string).slice(0, -len);
			if (t !== exact && head.length >= 2) {
				put(t, COMPOUND, 0);
				k++;
			}
		}
	}
	// Compound parts, for compounding languages: compounds that start or end with the
	// word, where the rest is itself a word of the index (no dictionary needed). Five letters and a rest of
	// four: Fenster in Fensterbank, Arbeit in Arbeitszeit; not cast in forecast or tag in Montag.
	const compounding = config.stemming.filter((l) => COMPOUND_LANGS.has(l)).reduce((m, l) => m | languageBit(l), 0);
	if (len >= 5 && !noTypos(word) && compounding) {
		const gate = gated & compounding ? compounding : 0;
		const isWord = (s: string): boolean => s.length >= 4 && exactTerm(seg, s) >= 0;
		const rest = (r: string): boolean => LINKS.some((l) => r.startsWith(l) && isWord(r.slice(l.length)));
		let k = 0;
		const [from, to] = prefixRange(terms, word);
		for (let t = from; t < to && t < from + 2000 && k < COMPOUND_LIMIT; t++)
			if (t !== exact && rest((terms[t] as string).slice(len))) {
				put(t, COMPOUND, 0, gate);
				k++;
			}
		const rev = reversedTerms(seg);
		const key = reverse(word);
		let lo = lowerBound(rev.keys, key);
		for (; lo < rev.keys.length && k < COMPOUND_LIMIT * 2; lo++) {
			const r = rev.keys[lo] as string;
			if (!r.startsWith(key)) break;
			const t = rev.ids[lo] as number;
			const head = (terms[t] as string).slice(0, -len);
			if (t !== exact && LINKS.some((l) => head.endsWith(l) && isWord(head.slice(0, head.length - l.length)))) {
				put(t, COMPOUND, 0, gate);
				k++;
			}
		}
	}
	return [...best.values()];
};

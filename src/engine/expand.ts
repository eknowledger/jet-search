import { arabicBare, cjkChar, hashLike, noTypos, segmented, type WordForm } from "./analyzer";
import { languageBit, STEMMERS, sharingLetters, type StemLanguage, stemmable } from "./stem";
import { stemArabic } from "./stem/arabic";
import { englishForm, otherSpellings } from "./stem/english";
import type { TermTable } from "./terms";
import { firstLetterTypos, prefixRange, prefixWithin, typoBudget, typoMatches } from "./typos";

/**
 * How a typed word becomes index terms: the exact term, prefixes of the last word, typos, word forms
 * and compound parts, each with how much it counts. Shared by the notes engine and the files engine:
 * it reads only a term table (sorted terms, their counts, the terms ending with a word), so any index
 * with one can use it. Pure.
 */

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
/**
 * Such a word this long at least (in code units), found after this many of the compound's own. Read by
 * `endingMatters`, so stored by the files index: a change needs its `DOC_INDEX_VERSION` bumped.
 */
const SEGMENTED_WORD = 3;
const SEGMENTED_HEAD = 2;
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
/**
 * A compound's part typed: this long at least; the rest of the compound a word this long at least. Read by
 * `endingMatters`, so stored by the files index: a change needs its `DOC_INDEX_VERSION` bumped.
 */
const COMPOUND_WORD = 5;
const COMPOUND_REST = 4;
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
 * `m` 0: it counts `w` in every note. `term`: its spelling, when the expansion read it (a table that reads
 * its terms from bytes then reads it once).
 */
export type Expansion = {
	t: number;
	w: number;
	e: number;
	m: number;
	w0: number;
	term?: string | undefined;
	/** Found with another first letter (`expandFirstLetter`): the word searched for instead, or its start. */
	fix?: string;
};

/** What expansion `x` counts in a note of languages `langs` (0: it does not match there). */
export const weightIn = (x: Expansion, langs: number): number => (x.m === 0 || (langs & x.m) !== 0 ? x.w : x.w0);

/** `sharingLetters` per settings (a query expands many words with the same ones). */
const gates = new WeakMap<readonly StemLanguage[], number>();
const gatedLanguages = (langs: readonly StemLanguage[]): number => {
	let m = gates.get(langs);
	if (m === undefined) gates.set(langs, (m = sharingLetters(langs)));
	return m;
};

/** Per segment, root groups found so far (built on first need). */
const groupsBySegment = new WeakMap<TermTable, Map<string, number[]>>();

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
	let groups = groupsBySegment.get(seg);
	if (!groups) groupsBySegment.set(seg, (groups = new Map<string, number[]>()));
	const key = `${lang}:${stem}`;
	const known = groups.get(key);
	if (known) return known;
	const stemOf = STEMMERS[lang];
	// A short stem's words may change its end (try → trying, use → using, sky → skies): start the scan
	// from two letters then; the 5,000-term cap bounds it.
	const head = stem.length <= 3 ? stem.slice(0, 2) : stem.slice(0, Math.max(3, stem.length - 2));
	const out: number[] = [];
	for (const pre of lang === "ar" ? AR_PREFIXES : [""]) {
		const [from, to] = prefixRange(seg, pre + head);
		for (let t = from; t < to && t < from + 5000; t++) {
			const term = seg.term(t);
			if (stemmable(lang, term) && stemOf(term) === stem) out.push(t);
		}
	}
	const df = out.map((t) => seg.df(t));
	const order = out.map((_, i) => i).sort((a, b) => (df[b] as number) - (df[a] as number));
	const sorted = order.map((i) => out[i] as number);
	if (groups.size > 2000) groups.clear();
	groups.set(key, sorted);
	return sorted;
};

/** The last character of a term, two code units for one above U+FFFF. */
const lastChar = (term: string): string => {
	const n = term.length;
	const lo = term.charCodeAt(n - 1);
	const hi = term.charCodeAt(n - 2);
	return lo >= 0xdc00 && lo < 0xe000 && hi >= 0xd800 && hi < 0xdc00 ? term.slice(-2) : term.slice(-1);
};

/**
 * Whether a lookup by ending (`TermTable.endingWith`) can find the term `units[from, to)`: one ending in a
 * Chinese, Japanese or Korean character (the pairs a character typed alone finds, each counted), a
 * Thai-script term long enough to end with a word after letters of its own, or one long enough to join two
 * words of a compounding language. Every other term ending with a word is passed over, so a table may keep
 * only these. The files index stores which terms these are: a change here (or to the limits or `cjkChar`
 * it reads) needs its `DOC_INDEX_VERSION` bumped.
 */
export const endingMatters = (units: Uint16Array, from: number, to: number): boolean => {
	const n = to - from;
	if (n >= COMPOUND_WORD + COMPOUND_REST) return true;
	// Thai, Lao, Khmer, Burmese, Chinese, Japanese and Korean letters are all past U+0E00, most terms' are not.
	let past = false;
	for (let i = from; i < to && !past; i++) past = (units[i] as number) >= 0x0e00;
	if (!past) return false;
	// A short term of those scripts: read as a string.
	const term = String.fromCharCode.apply(null, units.subarray(from, to) as unknown as number[]);
	return (n >= SEGMENTED_WORD + SEGMENTED_HEAD && segmented(term)) || cjkChar(lastChar(term));
};

export const exactTerm = (seg: TermTable, word: string): number => {
	const i = seg.lowerBound(word);
	return i < seg.size && seg.term(i) === word ? i : -1;
};

/**
 * The terms in [from, to) other than `skip`: all of them in order when there are at most `cap`, else
 * the `cap` held by the most entries, most first (ties in index order). One pass with a small heap, so
 * a two-letter prefix over a million terms does not sort tens of thousands of them.
 */
export const commonest = (
	seg: Pick<TermTable, "df">,
	from: number,
	to: number,
	skip: number,
	cap: number,
): number[] => {
	const all = to - from - (skip >= from && skip < to ? 1 : 0);
	if (all <= cap) {
		const out: number[] = [];
		for (let t = from; t < to; t++) if (t !== skip) out.push(t);
		return out;
	}
	// A min-heap of the best so far, each term with its count (read once): its top is the worst kept
	// (fewest entries, then the later index).
	const ids: number[] = [];
	const counts: number[] = [];
	const worse = (i: number, j: number): boolean => {
		const x = counts[i] as number;
		const y = counts[j] as number;
		return x < y || (x === y && (ids[i] as number) > (ids[j] as number));
	};
	const swap = (i: number, j: number): void => {
		const t = ids[i] as number;
		ids[i] = ids[j] as number;
		ids[j] = t;
		const c = counts[i] as number;
		counts[i] = counts[j] as number;
		counts[j] = c;
	};
	for (let t = from; t < to; t++) {
		if (t === skip || cap <= 0) continue;
		const d = seg.df(t);
		if (ids.length < cap) {
			ids.push(t);
			counts.push(d);
			for (let i = ids.length - 1; i > 0;) {
				const p = (i - 1) >> 1;
				if (!worse(i, p)) break;
				swap(i, p);
				i = p;
			}
		} else if ((counts[0] as number) < d) {
			// Later than every term kept, so it replaces the top only with more entries.
			ids[0] = t;
			counts[0] = d;
			for (let i = 0; ;) {
				const l = 2 * i + 1;
				const r = l + 1;
				let m = i;
				if (l < ids.length && worse(l, m)) m = l;
				if (r < ids.length && worse(r, m)) m = r;
				if (m === i) break;
				swap(i, m);
				i = m;
			}
		}
	}
	return ids
		.map((_, i) => i)
		.sort((i, j) => (counts[j] as number) - (counts[i] as number) || (ids[i] as number) - (ids[j] as number))
		.map((i) => ids[i] as number);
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

/** A term's first code units, read to learn its length. */
const firstUnits = new Uint16Array(2);

/** The index terms a typed word matches, with how much each counts; typos only when asked. */
export const expand = (
	seg: TermTable,
	word: string,
	isLast: boolean,
	config: EngineConfig,
	typos: boolean,
	limits: ExpandLimits = {},
): Expansion[] => {
	const wordy = !/\p{N}/u.test(word);
	const best = new Map<number, Expansion>();
	// Term `t` counting `w` with `e` edits (gate `m`), spelled `term` when that was read.
	const put = (t: number, w: number, e: number, m = 0, term?: string): void => {
		// A checksum or an encoded blob is no word's prefix or near spelling (but a typed hash's: 9f86d0).
		if (wordy && w < EXACT * 0.95) {
			term ??= seg.term(t);
			if (hashLike(term)) return;
		}
		const cur = best.get(t);
		if (!cur) {
			best.set(t, { t, w, e, m, w0: m ? 0 : w, term });
			return;
		}
		cur.term ??= term;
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
	if (exact >= 0 && !limits.kanaAfter && !limits.noExact) put(exact, EXACT * (limits.plainWeight ?? 1), 0, 0, word);
	// Typed with the article (المكتبة): also the word without it, which notes index (not for أل, ألم);
	// typed with ä: also with ae.
	const also = limits.also !== undefined ? limits.also : arabicBare(word);
	if (also) {
		const b = exactTerm(seg, also);
		if (b >= 0) put(b, EXACT * (limits.alsoWeight ?? 0.95), 0, 0, also);
	}
	// English in its other spelling, British or American (colour, color; centre, center): the same word.
	if (config.stemming.includes("en"))
		for (const v of otherSpellings(word)) {
			const b = exactTerm(seg, v);
			if (b >= 0) put(b, EXACT * 0.95, 0, 0, v);
		}
	const len = word.length;
	// A number typed is a number: no prefixes for a short one ("20" is not 200, 2025), no near spellings at all.
	const number = /^\p{N}+$/u.test(word);
	if (isLast && len >= 2 && !(number && len < 4)) {
		const [from, to] = prefixRange(seg, word);
		const cap = limits.prefixLimit?.(len) ?? PREFIX_LIMIT;
		for (const t of commonest(seg, from, to, exact, cap)) {
			const term = seg.term(t);
			put(t, PREFIX * Math.sqrt(len / term.length), 0, 0, term);
		}
		// Typed with the article (التعلي…): the word also begins bare, as والتعليم and للتعليم index it.
		if (also && ARABIC_LETTER.test(also) && also.length >= 3) {
			const [af, at] = prefixRange(seg, also);
			for (const t of commonest(seg, af, at, -1, cap)) {
				const term = seg.term(t);
				put(t, PREFIX * 0.95 * Math.sqrt(also.length / term.length), 0, 0, term);
			}
		}
	}
	// One Chinese or Japanese character: the pairs that start or end with it (猫 in 我的猫很可爱).
	if (cjkChar(word) && limits.kanaAfter) {
		// A verb's kanji (戻る → 戻): its pairs with kana after it (戻っ, 戻り, 戻る), not the kanji alone, a
		// word that holds it (一戻, 履行) or a noun with a particle (行の, 行は).
		const [from, to] = prefixRange(seg, word);
		for (let t = from; t < to && t < from + PREFIX_LIMIT * 4; t++) {
			const pair = seg.term(t);
			if (t !== exact && /^.\p{Script=Hiragana}$/u.test(pair) && !JA_PARTICLES.has(pair.slice(-1)))
				put(t, EXACT, 0, 0, pair);
		}
		if (exact >= 0 && best.size === 0) put(exact, EXACT, 0, 0, word);
	} else if (cjkChar(word)) {
		const [from, to] = prefixRange(seg, word);
		for (let t = from; t < to && t < from + PREFIX_LIMIT; t++) if (t !== exact) put(t, EXACT, 0);
		let k = 0;
		for (const t of seg.endingWith(word)) {
			if (k++ >= PREFIX_LIMIT) break;
			// Its length first: a string only for a pair (read here once, not again where it is counted).
			if (t !== exact && seg.units(t, firstUnits) === 2) put(t, EXACT, 0, 0, seg.term(t));
		}
	}
	const budget = !typos || noTypos(word) || /\p{N}/u.test(word) ? 0 : typoBudget(word);
	if (budget > 0) {
		const fuzzy = isLast && len >= 4;
		let fuzzyCount = 0;
		let corrected = false;
		const longer: Array<{ index: number; edits: number }> = [];
		for (const m of typoMatches(seg, word, budget, { fuzzyPrefix: fuzzy, prefixBudget: 1, limit: 500 })) {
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
			const term = lang === "en" ? seg.term(t) : undefined;
			if (term !== undefined && !englishForm(word, term)) continue;
			put(t, STEM, 0, gated & languageBit(lang), term);
			if (++k >= STEM_LIMIT) break;
		}
	}
	// Thai, Lao, Khmer, Burmese: the segmenter keeps a compound whole (ประเทศไทย, กรุงเทพมหานคร), so a word
	// also finds the compounds that end with it after two letters or more (ไทย, มหานคร). Its start is found
	// as a prefix. The first part need not be a term of this segment: a file's segment may not hold it.
	// Only to rescue a word the index barely holds alone: ภาพ is not คุณภาพ (quality) or สุขภาพ (health).
	if (len >= SEGMENTED_WORD && segmented(word) && (exact < 0 || seg.df(exact) < COMPOUND_BELOW)) {
		let k = 0;
		for (const t of seg.endingWith(word)) {
			if (k >= COMPOUND_LIMIT) break;
			const term = seg.term(t);
			const head = term.slice(0, -len);
			if (t !== exact && head.length >= SEGMENTED_HEAD) {
				put(t, COMPOUND, 0, 0, term);
				k++;
			}
		}
	}
	// Compound parts, for compounding languages: compounds that start or end with the
	// word, where the rest is itself a word of the index (no dictionary needed). Five letters and a rest of
	// four: Fenster in Fensterbank, Arbeit in Arbeitszeit; not cast in forecast or tag in Montag.
	const compounding = config.stemming.filter((l) => COMPOUND_LANGS.has(l)).reduce((m, l) => m | languageBit(l), 0);
	if (len >= COMPOUND_WORD && !noTypos(word) && compounding) {
		const gate = gated & compounding ? compounding : 0;
		const isWord = (s: string): boolean => s.length >= COMPOUND_REST && exactTerm(seg, s) >= 0;
		const rest = (r: string): boolean => LINKS.some((l) => r.startsWith(l) && isWord(r.slice(l.length)));
		let k = 0;
		const [from, to] = prefixRange(seg, word);
		for (let t = from; t < to && t < from + 2000 && k < COMPOUND_LIMIT; t++) {
			if (t === exact) continue;
			const term = seg.term(t);
			if (rest(term.slice(len))) {
				put(t, COMPOUND, 0, gate, term);
				k++;
			}
		}
		for (const t of seg.endingWith(word)) {
			if (k >= COMPOUND_LIMIT * 2) break;
			const term = seg.term(t);
			const head = term.slice(0, -len);
			if (t !== exact && LINKS.some((l) => head.endsWith(l) && isWord(head.slice(0, head.length - l.length)))) {
				put(t, COMPOUND, 0, gate, term);
				k++;
			}
		}
	}
	return [...best.values()];
};

/**
 * A word that finds nothing in any of the ways above, typos included, tried with another first letter
 * (`bitchen` → kitchen; `itchen`, `skitchen`, `iktchen` too): the typo walk again without the first-letter
 * cut, within the word's usual budget, the first letter's edit one of it. Each term found says what it was
 * found as (`fix`): the corrected word, or for the word being typed the corrected start of longer words.
 * The word being typed reads as the corrected word would: that word and the words it starts, or, with no
 * whole word near, the words that start like one. Counted as typos.
 */
export const expandFirstLetter = (seg: TermTable, word: string, isLast: boolean): Expansion[] => {
	if (!firstLetterTypos(word)) return [];
	const out: Expansion[] = [];
	const longer: Array<{ t: number; e: number; term: string }> = [];
	const whole = new Set<string>();
	const found = typoMatches(seg, word, typoBudget(word), {
		fuzzyPrefix: isLast,
		prefixBudget: 1,
		limit: 500,
		firstLetter: "other",
	});
	for (const m of found) {
		const term = seg.term(m.index);
		// A checksum or an encoded blob is no word's near spelling.
		if (hashLike(term)) continue;
		if (m.prefix) {
			if (longer.length < FUZZY_LIMIT) longer.push({ t: m.index, e: m.edits, term });
			continue;
		}
		whole.add(term);
		const w = m.edits === 1 ? TYPO1 : TYPO2;
		out.push({ t: m.index, w, e: m.edits, m: 0, w0: w, term, fix: term });
	}
	for (const x of longer) {
		const fix = x.term.slice(0, prefixWithin(x.term, word, 1));
		// A whole word near is a better guess than the other words that start like one: only the words it starts.
		if (whole.size && !whole.has(fix)) continue;
		out.push({ t: x.t, w: FUZZY_PREFIX, e: x.e, m: 0, w0: FUZZY_PREFIX, term: x.term, fix });
	}
	return out;
};

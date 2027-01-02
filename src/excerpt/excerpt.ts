import { normalize, tokenize } from "../engine/analyzer";
import { clusterEnd, clusterStart, endsWord, foldAt, inWord, isFree, prefixStart, startsWord, wordEnd } from "./chars";
import { cutWindow, simplify } from "./display";
import { isLatin, LATIN_FOLDS, MAY_FOLD, pairsOf, present, termsSource, variantClass, variantsFor } from "./fold";

/**
 * Excerpts, hit lists and the phrase check. One
 * regular expression for all of a query's terms runs over the raw note: no normalized copy of the note,
 * no expression per term. Matching is case- and accent-insensitive like the index; a hit starts a word
 * (or a camelCase or letter–digit part) and is highlighted to the end of that word part.
 */

export type Excerpt = { text: string; marks: Array<[number, number]>; line: number; more: number; offset: number };

const WIDTH = 160;
const SCAN_LIMIT = 256 * 1024;
/** Further hits are counted up to this many ("+99 more"). */
const MORE_CAP = 99;
/** Hits an excerpt keeps, and places `markedRanges` marks, at most. */
const HIT_LIMIT = 1000;
/** Hits tried as the excerpt's centre (the best line is nearly always among the first ones). */
const ANCHORS = 30;
/** Hits told apart by word for that choice (the anchors and their neighbours). */
const GROUPED = 64;
/** How far either side of the hit a long line is looked at when building its excerpt, in widths. */
const REACH = 4;

/** A term set ready to search: its case-only pattern, and patterns with the variants a text holds. */
type Compiled = {
	terms: string[];
	/** Whether a term may follow letters joined before its word: the Arabic article, Hebrew prefixes. */
	joined: boolean;
	base: RegExp | null;
	/** Whether all terms are Latin letters and digits, whose variants `LATIN_FOLDS` finds. */
	latin: boolean;
	/** The raw characters that fold to the terms' letters beyond case, gathered on first need. */
	variants: Set<string> | null;
	/** For terms in other scripts: a pattern for those characters and the marks, built on first need. */
	detect: RegExp | null;
	/**
	 * The variants the patterns with variants admit, shared by every text: for each 128-character block a text
	 * has needed, all of the terms' variants in it. Null until a text holds one.
	 */
	admitted: Set<string> | null;
	/** The characters that stand for two letters of a term, with those pairs (see `pairsOf`), gathered on first need. */
	pairing: Map<string, string[]> | null;
	/** Patterns with the `admitted` variants, by the marks and letter pairs a text holds (most recent last). */
	withVariants: Map<string, RegExp>;
};

/** Compiled term sets (one query excerpts ~20 rows), least recently used dropped first. */
const CACHE_SIZE = 16;
const VARIANT_PATTERNS = 8;
/** The end of Latin Extended-B: the accented letters of most Latin-script languages, admitted from the start. */
const LATIN_END = 0x250;
const cache = new Map<string, Compiled>();
let builds = 0;

/** Patterns compiled so far and term sets held, for tests of the cache. */
export const excerptCacheStats = (): { builds: number; size: number } => ({ builds, size: cache.size });

const remember = <K, V>(map: Map<K, V>, key: K, value: V, size: number): V => {
	map.set(key, value);
	if (map.size > size) {
		const oldest = map.keys().next();
		if (!oldest.done) map.delete(oldest.value);
	}
	return value;
};

/**
 * Terms as the pattern takes them: normalized and distinct, longest first. A term that another begins is
 * kept (مستشرقين beside مستشرق): with whole words only, the longer one is a hit the shorter is not.
 */
const prepare = (terms: readonly string[]): string[] =>
	[
		...new Set(
			terms
				.map(normalize)
				.filter((t) => t.length > 0)
				.flatMap(withApostrophe),
		),
	].sort((a, b) => b.length - a.length);

/**
 * Elided and contracted words are indexed joined (quil, leau, dont): as the text writes them, too. Only a
 * real one: an elision before a short word that starts with a vowel or h (the analyzer joins no longer
 * word), an English contraction by its own list. Every other word keeps its one form: giving all of them
 * apostrophe variants tripled the pattern of a short prefix's dozens of terms (`t`: tabacaria, t'abacaria…)
 * and held a keystroke for up to 110 ms over the first rows' excerpts.
 */
const ELIDED =
	/^(l|d|j|m|n|s|t|c|qu|jusqu|lorsqu|puisqu|quoiqu|presqu|dell|all|dall|nell|sull|coll|quell|quest|un)([aeiouyh\u00e0-\u00e6\u00e8-\u00ef\u00f2-\u00f6\u00f9-\u00fc\u0153][a-z\u00e0-\u00ff]{0,2})$/u;
const CONTRACTED = /^(do|does|did|is|are|was|were|has|have|had|ca|wo|could|should|would|must|need|might|ai|sha)nt$/u;
const withApostrophe = (t: string): string[] => {
	const e = ELIDED.exec(t);
	const out = [t];
	if (e) out.push(`${e[1]}'${e[2]}`, `${e[1]}\u2019${e[2]}`);
	// Kept with a straight apostrophe: the text may write it curly (it’s).
	if (t.includes("'")) out.push(t.replace(/'/gu, "\u2019"));
	const n = CONTRACTED.exec(t);
	if (n) out.push(`${n[1]}n't`, `${n[1]}n\u2019t`);
	return out;
};

const JOINED = /^[\u0600-\u06ff\u05d0-\u05ea]/;

const compiled = (terms: readonly string[]): Compiled => {
	const key = terms.join("\u0000");
	const hit = cache.get(key);
	if (hit) {
		cache.delete(key);
		cache.set(key, hit);
		return hit;
	}
	const list = prepare(terms);
	builds++;
	const c: Compiled = {
		terms: list,
		joined: list.some((t) => JOINED.test(t)),
		base: list.length > 0 ? new RegExp(termsSource(list, null), "gu") : null,
		latin: isLatin(list),
		variants: null,
		detect: null,
		admitted: null,
		pairing: null,
		withVariants: new Map(),
	};
	return remember(cache, key, c, CACHE_SIZE);
};

/**
 * The pattern for this text: case only, unless the text holds variants of the terms' letters (accented
 * forms, marks), found with one static scan for Latin terms (most notes have none: 0.2 ns/char).
 *
 * A pattern with variants is shared by the texts: its classes admit every variant of the terms in each block of
 * 128 characters a text has needed (a class with a letter a text lacks finds the same there), so only the marks
 * and the letters that stand for a pair (ß for ss) tell patterns apart. One pattern per text's own mix of accents
 * compiled dozens of completions again for nearly every row: 23 patterns for 24 rows, 55–74 ms in one keystroke.
 */
const patternFor = (c: Compiled, scan: string): RegExp | null => {
	if (!c.base) return null;
	let seen: RegExpMatchArray | null;
	if (c.latin) seen = scan.match(LATIN_FOLDS);
	else if (!MAY_FOLD.test(scan)) seen = null;
	else {
		c.variants ??= variantsFor(c.terms);
		c.detect ??= new RegExp(variantClass(c.variants), "gu");
		seen = scan.match(c.detect);
	}
	if (!seen) return c.base;
	const all = (c.variants ??= variantsFor(c.terms));
	const p = present(seen, all);
	if (p.chars.size === 0 && !p.marks) return c.base;
	const admitted = (c.admitted ??= new Set([...all].filter((v) => (v.codePointAt(0) ?? 0) < LATIN_END)));
	for (const ch of p.chars)
		if (!admitted.has(ch)) {
			const block = (ch.codePointAt(0) ?? 0) >> 7;
			for (const v of all) if ((v.codePointAt(0) ?? 0) >> 7 === block) admitted.add(v);
			c.withVariants.clear();
		}
	// The pairs the text's letters make one unit: all that tells two texts' patterns apart, with the marks.
	const pairing = (c.pairing ??= pairsOf(c.terms));
	const pairs = new Set<string>();
	const units = new Set<string>();
	for (const ch of p.chars) {
		const of = pairing.get(ch);
		if (!of) continue;
		pairs.add(ch);
		for (const u of of) units.add(u);
	}
	const key = `${p.marks ? "m" : ""}${[...units].sort().join(",")}`;
	const hit = c.withVariants.get(key);
	if (hit) {
		c.withVariants.delete(key);
		c.withVariants.set(key, hit);
		return hit;
	}
	builds++;
	const source = termsSource(c.terms, { chars: admitted, marks: p.marks, pairs });
	return remember(c.withVariants, key, new RegExp(source, "gu"), VARIANT_PATTERNS);
};

/**
 * Text the patterns cannot read as typed: decomposed Hangul or kana, half-width kana, Latin ligatures, and the
 * Hebrew and Arabic presentation forms a PDF's text often keeps (the index reads them as their letters: the
 * article before a word, both letters of lam-alef).
 */
const NEEDS_COMPOSE = /[\u1100-\u11ff\uff61-\uff9f\ufb00-\ufb06\ufb1d-\ufdff\ufe70-\ufefc]|\u3099|\u309a/;

/**
 * The text composed (NFKC, one base and what joins it at a time), and a way back to the raw offsets:
 * a note stored decomposed (NFD 검색, テ + ゛, ﾃﾞｰﾀ) or with ligatures (ﬃ) reads as typed.
 * Null when there is nothing to compose (the common case costs one test).
 */
type Composed = { s: string; back: (i: number) => number } | null;
/** The answer per note text (the same text is excerpted at every keystroke): its scan costs once. */
const composedCache = new Map<string, Composed>();
const composed = (text: string): Composed => {
	const hit = composedCache.get(text);
	if (hit !== undefined) return hit;
	const c = compose(text);
	if (composedCache.size >= 64) composedCache.delete(composedCache.keys().next().value as string);
	composedCache.set(text, c);
	return c;
};
const compose = (text: string): Composed => {
	if (!NEEDS_COMPOSE.test(text)) return null;
	let s = "";
	const from: number[] = [];
	const to: number[] = [];
	let i = 0;
	while (i < text.length) {
		let j = i + ((text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1);
		for (;;) {
			const cp = text.codePointAt(j) ?? -1;
			if (
				(cp >= 0x1160 && cp <= 0x11ff) ||
				cp === 0x3099 ||
				cp === 0x309a ||
				cp === 0xff9e ||
				cp === 0xff9f ||
				(cp >= 0x300 && cp <= 0x36f)
			)
				j++;
			else break;
		}
		const piece = text.slice(i, j).normalize("NFKC");
		for (let k = 0; k < piece.length; k++) {
			from.push(i);
			to.push(j);
		}
		s += piece;
		i = j;
	}
	// A start maps to its source's start; an end (k > 0) to the end of the source of the unit before it.
	const back = (k: number): number => (k <= 0 ? 0 : k >= s.length ? text.length : (from[k] ?? text.length));
	return { s, back };
};

/**
 * The index after the character at `i`: a step of one code unit lands inside a surrogate pair (𠮷,
 * an emoji), where a /u pattern matches the same character again, for ever.
 */
const nextChar = (s: string, i: number): number => i + ((s.codePointAt(i) ?? 0) > 0xffff ? 2 : 1);

/**
 * Whole words only: a bounded term's hit must end its word too (or a part of it: NebulaSDK, COVID19), but
 * for the word still being typed (`typing`), which a longer word may start.
 */
type Whole = { typing: string | null } | null;

/** The next hit from `re.lastIndex`: a match that really starts a word (group 1 is a bounded term). */
const nextHit = (re: RegExp, scan: string, joined: boolean, whole: Whole = null): RegExpExecArray | null => {
	for (let m = re.exec(scan); m; m = re.exec(scan)) {
		const i = m.index;
		if (m[1] === undefined || startsWord(scan, i) || (joined && prefixStart(scan, i) >= 0)) {
			const end = i + m[0].length;
			if (!whole || m[1] === undefined || endsWord(scan, end)) return m;
			const { typing } = whole;
			if (typing && normalize(scan.slice(i, wordEnd(scan, i, end))).startsWith(typing)) return m;
		}
		re.lastIndex = nextChar(scan, i);
	}
	return null;
};

/**
 * Each hit from `re.lastIndex` on, in order, to `take` (until it returns false): the match, where its word starts
 * (with the letters joined before it) and where its word part ends. What an excerpt marks, and what the words
 * marked in a text (`markedRanges`) are, both come from here.
 */
const eachHit = (
	re: RegExp,
	text: string,
	scan: string,
	joined: boolean,
	whole: Whole,
	take: (m: RegExpExecArray, at: number, end: number) => boolean,
): void => {
	for (let m = nextHit(re, scan, joined, whole); m; m = nextHit(re, scan, joined, whole)) {
		const at = hitStart(scan, m.index, joined);
		const end = wordEnd(text, m.index, m.index + m[0].length);
		// Chinese, Japanese and Korean pairs overlap (デー, ータ): look again from the next character,
		// so the whole word is marked, not every other pair.
		if (isFree(m[0])) re.lastIndex = nextChar(scan, m.index);
		if (!take(m, at, end)) return;
	}
};

/** Where a hit's word starts: a word with the Arabic article or Hebrew prefixes is marked whole (البيئة, המחשב). */
const hitStart = (scan: string, i: number, joined: boolean): number => {
	if (!joined || startsWord(scan, i)) return i;
	const a = prefixStart(scan, i);
	return a >= 0 ? a : i;
};

const scanned = (text: string, scanLimit: number | undefined): string => {
	const limit = Math.max(0, scanLimit ?? SCAN_LIMIT);
	return limit < text.length ? text.slice(0, limit) : text;
};

/**
 * Where the body starts: after a YAML frontmatter block (`---` lines) at the very top, else 0. Only the
 * first `limit` characters are searched for its end.
 */
export const frontmatterEnd = (text: string, limit = text.length): number => {
	const open = text.startsWith("---\n") ? 3 : text.startsWith("---\r\n") ? 4 : -1;
	if (open < 0) return 0;
	for (let from = open; ;) {
		const i = text.indexOf("\n---", from);
		if (i < 0 || i > limit) return 0;
		let j = i + 4;
		if (text.charCodeAt(j) === 13) j++;
		if (j >= text.length) return text.length;
		if (text.charCodeAt(j) === 10) return j + 1;
		from = i + 1;
	}
};

const lineOf = (text: string, at: number): number => {
	let n = 0;
	for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++;
	return n;
};

/**
 * One line around the best hit in `text` (raw Markdown): the hit whose line, within a width of it,
 * holds the most of the query's words (`exact`: the words as typed count fully, other terms, such as
 * word forms, half), the first among equals. About `width` characters,
 * `marks` = [start, end) of highlighted words within `text` of the excerpt, `line` = 0-based line
 * of the hit in the note, `offset` = character offset of the hit in the note, `more` = number of
 * other places the words are in the note, as the preview counts them (up to a cap, e.g. 99). Null when no term occurs.
 *
 * Terms are normalized index terms; each matches at a word start as a prefix (`spee` highlights
 * `speech`). The frontmatter is skipped and at most `scanLimit` characters (256 KB) are read.
 */
export const cutExcerpt = (
	text: string,
	terms: readonly string[],
	opts: {
		width?: number;
		scanLimit?: number;
		exact?: readonly string[];
		/** The last word while it is still being typed: a longer word that starts with it counts fully. */
		typing?: string;
		/**
		 * Terms are whole words (a search's terms): a longer word that only starts with one is not a hit
		 * ("לב" is not in "לבנות", "sử dụng" not in "subsistence"), but for the word being typed.
		 */
		whole?: boolean;
	} = {},
): Excerpt | null => {
	const cmp = composed(text);
	if (!cmp) return excerptIn(text, terms, opts);
	const r = excerptIn(cmp.s, terms, opts);
	return r ? { ...r, offset: cmp.back(r.offset) } : null;
};

/**
 * The lines of `text` that hold the words, each cut as `cutExcerpt` cuts its one (for a drawn page, whose marks show
 * every place): the lines that hold a hit, in order, one to a line of the result, `marks` within it. At most one line
 * for each line's width (160) in `width`, and about `width` characters in all: fewer lines get a longer share. The
 * places are the ones `markedRanges` marks, the frontmatter skipped; a long line is cut around its best hit. Null when
 * no term occurs.
 */
export const cutHitLines = (
	text: string,
	terms: readonly string[],
	opts: Omit<NonNullable<Parameters<typeof cutExcerpt>[2]>, "scanLimit"> = {},
): { text: string; marks: Array<[number, number]> } | null => {
	const width = Math.max(WIDTH, opts.width ?? WIDTH);
	const most = Math.floor(width / WIDTH);
	const lines: Array<[number, number]> = [];
	// Marks before `past` are in the frontmatter (skipped, as `cutExcerpt` skips it) or on a line already taken:
	// a line's start and end are looked up once, so a page that is one long line costs one pass.
	let past = frontmatterEnd(scanned(text, undefined));
	for (const [a] of markedRanges(text, terms, {
		...(opts.whole ? { whole: true } : {}),
		...(opts.typing ? { typing: opts.typing } : {}),
	})) {
		if (a < past) continue;
		if (lines.length === most) break;
		const start = text.lastIndexOf("\n", a - 1) + 1;
		past = text.indexOf("\n", a);
		if (past < 0) past = text.length;
		lines.push([start, past]);
	}
	// Each line after the first takes a character of the width for its line break.
	const share = Math.max(WIDTH, Math.floor((width + 1) / Math.max(1, lines.length)) - 1);
	let out = "";
	const marks: Array<[number, number]> = [];
	for (const [start, end] of lines) {
		const x = cutExcerpt(text.slice(start, end), terms, { ...opts, width: share });
		if (!x) continue;
		if (out) out += "\n";
		for (const [a, b] of x.marks) marks.push([a + out.length, b + out.length]);
		out += x.text;
	}
	return out ? { text: out, marks } : null;
};

/**
 * The word being typed finds every word that starts with it, so its completions (`ta`: table, tablet,
 * take… dozens of them) add nothing to the pattern but its size: they are left out of it. A pattern of
 * 65 completions, each also with its accented letters, was rebuilt for most notes.
 */
const coveredByTyping = (terms: readonly string[], typing: string | undefined): readonly string[] => {
	const t = typing ? normalize(typing) : "";
	if (!t || !terms.some((x) => normalize(x) === t)) return terms;
	return terms.filter((x) => {
		const n = normalize(x);
		return n === t || !n.startsWith(t);
	});
};

/**
 * `cutExcerpt` on text already composed. Composing does not always remove what asked for it (a lone
 * Hangul letter stays itself), so composed text is never composed again.
 */
const excerptIn = (
	text: string,
	terms: readonly string[],
	opts: Parameters<typeof cutExcerpt>[2] = {},
): Excerpt | null => {
	const width = Math.max(20, opts.width ?? WIDTH);
	const scan = scanned(text, opts.scanLimit);
	const c = compiled(coveredByTyping(terms, opts.typing));
	const re = patternFor(c, scan);
	if (!re) return null;
	re.lastIndex = frontmatterEnd(scan);
	// The hits, up to the cap: where each is, and which of your words it is (a word as typed, or a
	// prefix of it, is that word; any other term is its own group).
	const exact = [...new Set((opts.exact ?? []).map(normalize).filter((w) => w.length > 0))];
	const found: Array<{ at: number; end: number; group: string; weight: number }> = [];
	const typing = opts.typing ? normalize(opts.typing) : null;
	// One term and no words as typed: every hit is the same word, so the first is as good as any. With
	// words as typed, "world" is still told from its form "worlds".
	const single = c.terms.length <= 1 && !exact.length;
	const whole: Whole = opts.whole ? { typing } : null;
	// The places the words are, as `markedRanges` joins them: a word written without spaces is found as
	// overlapping pairs (インスタント: イン, ンス…), one place however many pairs it is. The hits kept are
	// bounded too: a run that keeps spelling the word (哈 written thousands of times, for 哈哈) is one place
	// that grows by a pair at every character, and would be read to the scan limit.
	let places = 0;
	let placeEnd = -1;
	const going = (): boolean => places <= MORE_CAP && found.length < HIT_LIMIT;
	eachHit(re, text, scan, c.joined, whole, (m, at, end) => {
		if (at < placeEnd) placeEnd = Math.max(placeEnd, end);
		else {
			places++;
			placeEnd = end;
		}
		// Only the hits the choice can look at are told apart by word (the rest are counted).
		if (single || found.length >= GROUPED) {
			found.push({ at, end, group: "", weight: 0 });
			return going();
		}
		const word = normalize(text.slice(m.index, end));
		// The word as typed counts fully; "category" for `cat` or "worlds" for `world` is a form of it and
		// counts half, unless `cat` is the word still being typed.
		const own = exact.find((w) => word.startsWith(w) || w.startsWith(word));
		const full = own !== undefined && (word === own || (typing === own && word.startsWith(own)));
		const term = own ?? c.terms.find((t) => word.startsWith(t)) ?? word;
		found.push({ at, end, group: own ? `w:${own}` : `t:${term}`, weight: full ? 1 : 0.5 });
		return going();
	});
	const first = found[0];
	if (!first) return null;
	// The best hit: the one whose line, near it, holds the most of your words; the first among equals.
	// Hits are in text order, so each window is a run of neighbours; the first 30 hits are tried.
	let anchor = first;
	if (found.length > 1 && !single) {
		let best = -1;
		const tries = Math.min(found.length, ANCHORS);
		for (let i = 0; i < tries; i++) {
			const h = found[i] as (typeof found)[number];
			const ls = text.lastIndexOf("\n", h.at - 1) + 1;
			let le = text.indexOf("\n", h.at);
			if (le < 0) le = text.length;
			const lo = Math.max(ls, h.at - width / 2);
			const hi = Math.min(le, h.at + width / 2);
			const groups = new Map<string, number>();
			for (let j = i; j >= 0 && (found[j] as { at: number }).at >= lo; j--) {
				const o = found[j] as (typeof found)[number];
				if (o.group) groups.set(o.group, o.weight);
			}
			for (let j = i + 1; j < found.length && (found[j] as { at: number }).at < hi; j++) {
				const o = found[j] as (typeof found)[number];
				if (o.group) groups.set(o.group, o.weight);
			}
			// Without the typed words, each term counts as a word. With them, word forms and typos (which
			// cannot be told apart by word) count half a word between them.
			let score = 0;
			let other = 0;
			for (const w of groups.values())
				if (w === 1 || !exact.length) score += 1;
				else other += w;
			score += Math.min(0.5, other);
			if (score > best) {
				best = score;
				anchor = h;
			}
		}
	}
	const at = anchor.at;
	const hitEnd = anchor.end;
	const lineStart = text.lastIndexOf("\n", at - 1) + 1;
	let lineEnd = text.indexOf("\n", at);
	if (lineEnd < 0) lineEnd = text.length;
	if (lineEnd > at && text.charCodeAt(lineEnd - 1) === 13) lineEnd--;
	// A long line is only looked at near the hit (a whole note can be one line).
	const from = Math.max(lineStart, clusterStart(text, Math.max(lineStart, at - REACH * width)));
	const to = Math.min(lineEnd, clusterEnd(text, Math.min(lineEnd, hitEnd + REACH * width)));
	const hits: Array<[number, number]> = found.filter((h) => h.at >= from && h.at < to).map((h) => [h.at, h.end]);
	const more = Math.min(MORE_CAP, places - 1);
	const piece = text.slice(from, to);
	const shown = simplify(piece, from === lineStart, [at - from, hitEnd - from]);
	const [start, end] = cutWindow(shown.text, shown.at(at - from), shown.at(hitEnd - from), width);
	const before = start > 0 || from > lineStart;
	const after = end < shown.text.length || to < lineEnd;
	const shift = (before ? 1 : 0) - start;
	const marks: Array<[number, number]> = [];
	for (const [a, b] of hits) {
		const s = Math.max(start, shown.at(a - from));
		const e = Math.min(end, shown.at(Math.min(b, to) - from));
		if (e <= s) continue;
		const last = marks[marks.length - 1];
		if (last && s + shift < last[1]) last[1] = Math.max(last[1], e + shift);
		else marks.push([s + shift, e + shift]);
	}
	return {
		text: (before ? "…" : "") + shown.text.slice(start, end) + (after ? "…" : ""),
		marks,
		line: lineOf(text, at),
		more,
		offset: at,
	};
};

type RangeOpts = { whole?: boolean; typing?: string; limit?: number; scanLimit?: number };

/**
 * The words an excerpt marks, everywhere in `text` (for marks placed over a drawn page): [start, end) offsets in
 * order, joined where they overlap, as `cutExcerpt` marks its line. The same terms, `whole` and `typing` mark the
 * same words; the text is read from its start, frontmatter included, up to `limit` marks (1000) and at most
 * `scanLimit` characters (256 KB).
 */
export const markedRanges = (text: string, terms: readonly string[], opts: RangeOpts = {}): Array<[number, number]> => {
	const cmp = composed(text);
	if (!cmp) return rangesIn(text, terms, opts);
	return rangesIn(cmp.s, terms, opts).map(([a, b]) => [cmp.back(a), cmp.back(b)]);
};

/** `markedRanges` on text already composed (see `excerptIn`). */
const rangesIn = (text: string, terms: readonly string[], opts: RangeOpts): Array<[number, number]> => {
	const out: Array<[number, number]> = [];
	const scan = scanned(text, opts.scanLimit);
	const c = compiled(coveredByTyping(terms, opts.typing));
	const re = patternFor(c, scan);
	if (!re) return out;
	re.lastIndex = 0;
	const typing = opts.typing ? normalize(opts.typing) : null;
	const cap = opts.limit ?? HIT_LIMIT;
	if (cap <= 0) return out;
	eachHit(re, text, scan, c.joined, opts.whole ? { typing } : null, (_m, at, end) => {
		const last = out.at(-1);
		// A pair overlapping the last mark grows it even at the cap, so the last word is marked whole.
		if (last && at < last[1]) last[1] = Math.max(last[1], end);
		else if (out.length < cap) out.push([at, end]);
		else return false;
		return true;
	});
	return out;
};

/**
 * Every hit of the terms in `text` (for the preview's ⌘G hit list and scrollbar ticks): the words
 * `markedRanges` marks, so the preview marks what the list's line does. A word written without spaces, found as
 * overlapping pairs, is one hit over the whole word.
 */
export const findHits = (
	text: string,
	terms: readonly string[],
	opts: Omit<RangeOpts, "typing"> = {},
): Array<[number, number]> => markedRanges(text, terms, opts);

type PhraseWord = { word: string; free: boolean };

const phrases = new Map<string, PhraseWord[]>();

/**
 * A phrase's words, normalized like the index: ordinary words whole (one-letter words kept, so `plan b`
 * still needs the `b`), Chinese/Japanese stretches whole rather than as overlapping pairs, and Thai, Lao,
 * Khmer and Burmese through the analyzer's segmenter.
 */
const phraseWords = (phrase: string): PhraseWord[] => {
	const hit = phrases.get(phrase);
	if (hit) return hit;
	const out: PhraseWord[] = [];
	const add = (word: string, free: boolean): void => {
		const w = word.replace(/ς/g, "σ");
		if (w) out.push({ word: w, free });
	};
	const piece = (p: string): void => {
		const free = isFree(p);
		const words = tokenize(p);
		for (const w of words.length > 0 || free ? words : [normalize(p)]) add(w, free);
	};
	// A zero-width non-joiner inside a word (بازی‌های) keeps it one word, as the analyzer does.
	for (const m of phrase.matchAll(/[\p{L}\p{M}\p{N}](?:[\p{L}\p{M}\p{N}]|\u200c(?=\p{L}))*/gu)) {
		const run = m[0];
		let last = 0;
		for (const c of run.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]+/gu)) {
			const at = c.index ?? 0;
			if (at > last) piece(run.slice(last, at));
			add(normalize(c[0]), true);
			last = at + c[0].length;
		}
		if (last < run.length) piece(run.slice(last));
	}
	return remember(phrases, phrase, out, CACHE_SIZE);
};

/** Where `word` (normalized) ends if the text spells it from `i` (any case, accents, marks), else -1. */
const spells = (text: string, i: number, word: string): number => {
	let j = i;
	for (let k = 0; k < word.length;) {
		if (j >= text.length) return -1;
		const [f, n] = foldAt(text, j);
		if (f.length === 0 && j > i) {
			j += n;
			continue;
		}
		if (f.length === 0 || !word.startsWith(f, k)) return -1;
		k += f.length;
		j += n;
	}
	while (j < text.length) {
		const [f, n] = foldAt(text, j);
		if (f.length > 0) break;
		j += n;
	}
	return j;
};

/** Whether the phrase's words follow each other from `i`, with only non-letters between them. */
const phraseAt = (text: string, i: number, words: readonly PhraseWord[]): boolean => {
	let pos = i;
	for (const [k, w] of words.entries()) {
		if (k > 0) while (pos < text.length && (!inWord(text, pos) || text[pos] === "\u200c")) pos++;
		const end = spells(text, pos, w.word);
		// A zero-width non-joiner ends a Persian word's part (می‌تواند typed "می تواند").
		const joiner = text[end] === "\u200c" || text[end - 1] === "\u200c";
		if (end < 0 || (!w.free && !endsWord(text, end) && !joiner)) return false;
		pos = end;
	}
	return true;
};

/**
 * Whether `phrase` (typed words) occurs in `text` as consecutive words, ignoring case, accents and
 * punctuation/whitespace between words. Words are whole (`cat` is not in `concatenate` or `category`);
 * a phrase without words asks for nothing (true). Reads at most `scanLimit` characters (256 KB).
 */
export const hasPhrase = (text: string, phrase: string, opts: { scanLimit?: number } = {}): boolean => {
	const cmp = composed(text);
	return phraseIn(cmp ? cmp.s : text, phrase, opts);
};

/** `hasPhrase` on text already composed (see `excerptIn`). */
const phraseIn = (text: string, phrase: string, opts: { scanLimit?: number }): boolean => {
	const words = phraseWords(phrase);
	const first = words[0];
	if (!first) return true;
	const scan = scanned(text, opts.scanLimit);
	const c = compiled([first.word]);
	const re = patternFor(c, scan);
	if (!re) return false;
	re.lastIndex = 0;
	for (let m = nextHit(re, scan, false); m; m = nextHit(re, scan, false)) {
		if (phraseAt(scan, m.index, words)) return true;
		re.lastIndex = nextChar(scan, m.index);
	}
	return false;
};

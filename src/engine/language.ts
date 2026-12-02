/**
 * The languages of a note's words, so a language's word forms count only in notes written in it: with
 * French on beside English, "marché" finds "marchés" in a French note, and "market" no "marker" in an
 * English one. Told per script from the note's words, as a classic detector does (Cavnar and Trenkle's
 * letter triples), with each language's commonest words besides, which code names and links in a note do
 * not shift. A script with too few common words to tell, or a language with no profile, is left open: every
 * language of that script stays possible, as it is without detection. Profiles: `language-data.ts`.
 */

import { LANGUAGE_ALPHABETS, LANGUAGE_DIGITS, LANGUAGE_PROFILES, type LanguageScript } from "./language-data";
import { ALL_LANGUAGES, languageBit, STEM_LANGUAGES, type StemLanguage } from "./stem";

export { ALL_LANGUAGES, languageBit, languagesOf } from "./stem";

/** How much a triple and a word count, by their rank in a language's profile; absent, as at four times the last. */
const GRAM_SHIFT = 20;
const WORD_SHIFT = 10;
/** A common word tells more than a triple of letters. */
const WORD_WEIGHT = 3;
/** Languages this close to the best (natural log of the likelihood) are kept with it. */
const CLOSE = 6;
/** Fewer different common words of the best language than this: the script is left open. */
const MIN_WORDS = 3;
/** The best language's common words under this share of the script's words (code, a list of names): left open. */
const MIN_SHARE = 0.1;
/** A second language whose own common words are this share of the script's words is kept too (a quote). */
const SHARE = 0.15;
/** Different words read per note, at most (the first ones): far past what tells a note's languages. */
const MAX_WORDS = 300;
/** Words whose triples' scores are kept, per script (about 2 MB for the Latin languages); then it starts again. */
const SEEN_WORDS = 10_000;

type Model = {
	script: LanguageScript;
	word: RegExp;
	/** The languages' bits, 0 for a language without word forms. */
	bits: number[];
	/** All bits of this script's languages with word forms. */
	all: number;
	/** A letter's place in the script's alphabet, by its code from `low` on (-1: not in it); the space's place. */
	letters: Int8Array;
	low: number;
	space: number;
	size: number;
	/** A triple (its three places as one number) to its row of `scores`: a score per language. */
	grams: Map<number, number>;
	scores: Float32Array;
	/** Per word: its score in each language, and in which languages' commonest words it is (a bit each). */
	words: Map<string, { score: Float32Array; in: number }>;
	/** Per word read lately: the sum of its triples' scores in each language (most words recur across notes). */
	seen: Map<string, Float64Array>;
};

const SCRIPT_WORD: Record<LanguageScript, RegExp> = {
	latin: /^\p{Script=Latin}+$/u,
	cyrillic: /^\p{Script=Cyrillic}+$/u,
	devanagari: /^[\p{Script=Devanagari}\p{M}]+$/u,
};

let models: Model[] | null = null;

const decode = (script: LanguageScript, s: string): string => {
	const letters = [...LANGUAGE_ALPHABETS[script]];
	let out = "";
	for (let i = 0; i < s.length; i++) out += letters[LANGUAGE_DIGITS.indexOf(s[i] as string)];
	return out;
};

const build = (): Model[] => {
	const out: Model[] = [];
	for (const script of Object.keys(SCRIPT_WORD) as LanguageScript[]) {
		const profiles = LANGUAGE_PROFILES.filter((p) => p.script === script);
		const n = profiles.length;
		const bits = profiles.map((p) =>
			(STEM_LANGUAGES as readonly string[]).includes(p.id) ? languageBit(p.id as StemLanguage) : 0,
		);
		const alphabet = LANGUAGE_ALPHABETS[script];
		const size = alphabet.length;
		const space = alphabet.indexOf(" ");
		let low = 0xffff;
		let high = 0;
		for (const ch of alphabet)
			if (ch !== " ") {
				low = Math.min(low, ch.charCodeAt(0));
				high = Math.max(high, ch.charCodeAt(0));
			}
		const letters = new Int8Array(high - low + 1).fill(-1);
		for (let i = 0; i < size; i++) if (i !== space) letters[alphabet.charCodeAt(i) - low] = i;
		const grams = new Map<number, number>();
		const rows: number[][] = [];
		const words = new Map<string, { score: Float32Array; in: number }>();
		profiles.forEach((p, j) => {
			const gramCount = p.grams.length / 3;
			for (let r = 0; r < gramCount; r++) {
				const at = (k: number): number => LANGUAGE_DIGITS.indexOf(p.grams[r * 3 + k] as string);
				const key = (at(0) * size + at(1)) * size + at(2);
				let row = grams.get(key);
				if (row === undefined) {
					grams.set(key, (row = rows.length));
					rows.push(Array.from({ length: n }, () => Math.log(1 / (gramCount * 4))));
				}
				(rows[row] as number[])[j] = Math.log(1 / (r + GRAM_SHIFT));
			}
			const list = decode(script, p.words).split(" ");
			list.forEach((w, r) => {
				let e = words.get(w);
				if (!e) {
					e = { score: new Float32Array(n).fill(WORD_WEIGHT * Math.log(1 / (list.length * 4))), in: 0 };
					words.set(w, e);
				}
				e.score[j] = WORD_WEIGHT * Math.log(1 / (r + WORD_SHIFT));
				e.in |= 1 << j;
			});
		});
		out.push({
			script,
			word: SCRIPT_WORD[script],
			bits,
			all: bits.reduce((a, b) => a | b, 0),
			letters,
			low,
			space,
			size,
			grams,
			scores: Float32Array.from(rows.flat()),
			words,
			seen: new Map(),
		});
	}
	return out;
};

/** A word's triples' scores summed, per language of the model. */
const gramScores = (m: Model, w: string): Float64Array => {
	let g = m.seen.get(w);
	if (g) return g;
	const n = m.bits.length;
	g = new Float64Array(n);
	// The word with a space before and after it, three letters at a time (one code unit a letter: the three
	// scripts are in the Basic Multilingual Plane). A letter out of the alphabet is in no profile's triple.
	let a = -1;
	let b = m.space;
	for (let k = 0; k <= w.length; k++) {
		const code = k < w.length ? w.charCodeAt(k) - m.low : -1;
		const d = k === w.length ? m.space : code >= 0 && code < m.letters.length ? (m.letters[code] as number) : -1;
		if (a >= 0 && b >= 0 && d >= 0) {
			const row = m.grams.get((a * m.size + b) * m.size + d);
			if (row !== undefined)
				for (let j = 0, at = row * n; j < n; j++) g[j] = (g[j] as number) + (m.scores[at + j] as number);
		}
		a = b;
		b = d;
	}
	if (m.seen.size >= SEEN_WORDS) m.seen.clear();
	m.seen.set(w, g);
	return g;
};

/** Which languages of one script the words are in: a bit per language of the model; 0 when it cannot be told. */
const scriptLanguages = (m: Model, words: readonly string[], counts: readonly number[]): number => {
	const n = m.bits.length;
	const score = new Float64Array(n);
	// Per word, in which languages' commonest words it is (for the checks after the scores).
	const into = new Int32Array(words.length);
	let total = 0;
	for (let i = 0; i < words.length; i++) {
		const w = words[i] as string;
		const c = counts[i] as number;
		total += c;
		const e = m.words.get(w);
		if (e) {
			into[i] = e.in;
			for (let j = 0; j < n; j++) score[j] = (score[j] as number) + c * (e.score[j] as number);
		}
		const g = gramScores(m, w);
		for (let j = 0; j < n; j++) score[j] = (score[j] as number) + c * (g[j] as number);
	}
	let best = 0;
	for (let j = 1; j < n; j++) if ((score[j] as number) > (score[best] as number)) best = j;
	const bestBit = 1 << best;
	let known = 0;
	let knownTimes = 0;
	for (let i = 0; i < words.length; i++)
		if ((into[i] as number) & bestBit) {
			known++;
			knownTimes += counts[i] as number;
		}
	if (known < MIN_WORDS || knownTimes < MIN_SHARE * total) return 0;
	let kept = 0;
	for (let j = 0; j < n; j++) if ((score[best] as number) - (score[j] as number) < CLOSE) kept |= 1 << j;
	// A quote in another language: its own common words, which the best language's list does not have.
	const own = new Float64Array(n);
	const distinct = new Int32Array(n);
	for (let i = 0; i < words.length; i++) {
		const bits = (into[i] as number) & ~kept;
		if (!bits || (into[i] as number) & bestBit) continue;
		for (let j = 0; j < n; j++)
			if (bits & (1 << j)) {
				own[j] = (own[j] as number) + (counts[i] as number);
				distinct[j] = (distinct[j] as number) + 1;
			}
	}
	for (let j = 0; j < n; j++)
		if ((distinct[j] as number) >= MIN_WORDS && (own[j] as number) >= SHARE * total) kept |= 1 << j;
	return kept;
};

/** Whether `w` is all ASCII letters (most Latin words: no regular expression needed). */
const asciiWord = (w: string): boolean => {
	for (let i = 0; i < w.length; i++) {
		const c = w.charCodeAt(i) | 0x20;
		if (c < 97 || c > 122) return false;
	}
	return true;
};

/**
 * The languages with word forms a note's words can be in, from the words and how often each occurs: a bit
 * per language (`languageBit`). Starts from all; each script that can be told keeps only its languages.
 */
export const detectLanguages = (counts: Iterable<readonly [string, number]>): number => {
	models ??= build();
	const words: string[][] = models.map(() => []);
	const times: number[][] = models.map(() => []);
	let read = 0;
	let seen = 0;
	for (const [w, c] of counts) {
		if (read >= MAX_WORDS || ++seen > MAX_WORDS * 4) break;
		// Latin first, and ASCII without a regular expression.
		const i = asciiWord(w) ? 0 : models.findIndex((m) => m.word.test(w));
		if (i < 0) continue;
		(words[i] as string[]).push(w);
		(times[i] as number[]).push(c);
		read++;
	}
	let mask = ALL_LANGUAGES;
	for (const [i, m] of models.entries()) {
		const ws = words[i] as string[];
		if (!ws.length) continue;
		const kept = scriptLanguages(m, ws, times[i] as number[]);
		if (!kept) continue;
		let bits = 0;
		for (let j = 0; j < m.bits.length; j++) if (kept & (1 << j)) bits |= m.bits[j] as number;
		mask = (mask & ~m.all) | bits;
	}
	return mask;
};

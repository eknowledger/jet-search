/**
 * The languages of a note's words, so a language's word forms count only in notes written in it: with
 * French on beside English, "marché" finds "marchés" in a French note, and "market" no "marker" in an
 * English one. Told per script from the note's words, as a classic detector does (Cavnar and Trenkle's
 * letter triples), with each language's commonest words besides, which code names and links in a note do
 * not shift. A script with too few common words to tell, or a language with no profile, is left open: every
 * language of that script stays possible, as it is without detection. Profiles: `language-data.ts`.
 */

import { LANGUAGE_ALPHABETS, LANGUAGE_PROFILES, type LanguageScript } from "./language-data";
import { STEM_LANGUAGES, type StemLanguage } from "./stem";

/** Every language with word forms possible: a note nothing could be told of. */
export const ALL_LANGUAGES = 2 ** STEM_LANGUAGES.length - 1;

/** A language's bit in a note's languages. */
export const languageBit = (lang: StemLanguage): number => 1 << STEM_LANGUAGES.indexOf(lang);

/** The languages with word forms in `mask`. */
export const languagesOf = (mask: number): StemLanguage[] => STEM_LANGUAGES.filter((l) => mask & languageBit(l));

/** How much a triple and a word count, by their rank in a language's profile; absent, as at four times the last. */
const GRAM_SHIFT = 20;
const WORD_SHIFT = 10;
/** A common word tells more than a triple of letters. */
const WORD_WEIGHT = 3;
/** Languages this close to the best (natural log of the likelihood) are kept with it. */
const CLOSE = 6;
/** Fewer different common words of the best language than this: the script is left open. */
const MIN_WORDS = 3;
/** A second language whose own common words are this share of the script's words is kept too (a quote). */
const SHARE = 0.15;
/** Different words read per note, at most: past that, a note's language is known. */
const MAX_WORDS = 4000;
const FIRST = 0x21;

type Model = {
	script: LanguageScript;
	word: RegExp;
	/** The languages' bits, 0 for a language without word forms. */
	bits: number[];
	/** All bits of this script's languages with word forms. */
	all: number;
	grams: Map<string, Float32Array>;
	/** Per word: its score in each language, and in which languages' commonest words it is (a bit each). */
	words: Map<string, { score: Float32Array; in: number }>;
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
	for (let i = 0; i < s.length; i++) out += letters[s.charCodeAt(i) - FIRST];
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
		const grams = new Map<string, Float32Array>();
		const words = new Map<string, { score: Float32Array; in: number }>();
		profiles.forEach((p, j) => {
			const g = [...decode(script, p.grams)];
			const gramCount = g.length / 3;
			for (let r = 0; r < gramCount; r++) {
				const key = g.slice(r * 3, r * 3 + 3).join("");
				let row = grams.get(key);
				if (!row) grams.set(key, (row = new Float32Array(n).fill(Math.log(1 / (gramCount * 4)))));
				row[j] = Math.log(1 / (r + GRAM_SHIFT));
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
		out.push({ script, word: SCRIPT_WORD[script], bits, all: bits.reduce((a, b) => a | b, 0), grams, words });
	}
	return out;
};

/** Which languages of one script the words are in: a bit per language of the model; 0 when it cannot be told. */
const scriptLanguages = (m: Model, words: ReadonlyArray<readonly [string, number]>): number => {
	const n = m.bits.length;
	const score = new Float64Array(n);
	let total = 0;
	for (const [w, c] of words) {
		total += c;
		const e = m.words.get(w);
		if (e) for (let j = 0; j < n; j++) score[j] = (score[j] as number) + c * (e.score[j] as number);
		const cps = [...(" " + w + " ")];
		for (let k = 0; k + 3 <= cps.length; k++) {
			const row = m.grams.get((cps[k] as string) + cps[k + 1] + cps[k + 2]);
			if (row) for (let j = 0; j < n; j++) score[j] = (score[j] as number) + c * (row[j] as number);
		}
	}
	let best = 0;
	for (let j = 1; j < n; j++) if ((score[j] as number) > (score[best] as number)) best = j;
	const bestBit = 1 << best;
	let known = 0;
	for (const [w] of words) if ((m.words.get(w)?.in ?? 0) & bestBit) known++;
	if (known < MIN_WORDS) return 0;
	let kept = 0;
	for (let j = 0; j < n; j++) if ((score[best] as number) - (score[j] as number) < CLOSE) kept |= 1 << j;
	// A quote in another language: its own common words, which the best language's list does not have.
	for (let j = 0; j < n; j++) {
		if (kept & (1 << j)) continue;
		let own = 0;
		let distinct = 0;
		for (const [w, c] of words) {
			const into = m.words.get(w)?.in ?? 0;
			if (into & (1 << j) && !(into & bestBit)) {
				own += c;
				distinct++;
			}
		}
		if (distinct >= MIN_WORDS && own >= SHARE * total) kept |= 1 << j;
	}
	return kept;
};

/**
 * The languages with word forms a note's words can be in, from the words and how often each occurs: a bit
 * per language (`languageBit`). Starts from all; each script that can be told keeps only its languages.
 */
export const detectLanguages = (counts: Iterable<readonly [string, number]>): number => {
	models ??= build();
	const byScript: Array<Array<readonly [string, number]>> = models.map(() => []);
	let read = 0;
	for (const entry of counts) {
		if (read >= MAX_WORDS) break;
		const w = entry[0];
		for (const [i, m] of models.entries())
			if (m.word.test(w)) {
				(byScript[i] as Array<readonly [string, number]>).push(entry);
				read++;
				break;
			}
	}
	let mask = ALL_LANGUAGES;
	for (const [i, m] of models.entries()) {
		const words = byScript[i] as Array<readonly [string, number]>;
		if (!words.length) continue;
		const kept = scriptLanguages(m, words);
		if (!kept) continue;
		let bits = 0;
		for (let j = 0; j < m.bits.length; j++) if (kept & (1 << j)) bits |= m.bits[j] as number;
		mask = (mask & ~m.all) | bits;
	}
	return mask;
};

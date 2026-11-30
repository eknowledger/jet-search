/**
 * Word forms: one stemmer per language, applied to index words and
 * typed words alike. Words reach a stemmer already normalized by the analyzer (lower case, accents and
 * marks removed, Arabic letters folded), and only the equality of two stems matters, never their spelling.
 */

import { stemArabic } from "./arabic";
import { stemCzech } from "./czech";
import { stemDanish } from "./danish";
import { stemDutch } from "./dutch";
import { stemEnglish } from "./english";
import { stemFrench } from "./french";
import { stemGerman } from "./german";
import { stemGreek } from "./greek";
import { stemHebrew } from "./hebrew";
import { stemHindi } from "./hindi";
import { stemItalian } from "./italian";
import { stemMarathi } from "./marathi";
import { stemNorwegian } from "./norwegian";
import { stemPolish } from "./polish";
import { stemPortuguese } from "./portuguese";
import { stemRussian } from "./russian";
import { stemSpanish } from "./spanish";
import { stemSwedish } from "./swedish";
import { stemTurkish } from "./turkish";

/** A pure function from a normalized word to its stem; words sharing a stem form a root group. */
export type Stemmer = (word: string) => string;

/** Languages with a stemmer (ISO 639-1 codes). */
export type StemLanguage =
	| "en"
	| "fr"
	| "de"
	| "es"
	| "it"
	| "pt"
	| "nl"
	| "sv"
	| "ar"
	| "ru"
	| "nb"
	| "da"
	| "el"
	| "tr"
	| "pl"
	| "cs"
	| "he"
	| "hi"
	| "mr";

/**
 * The stemmer of each language: Snowball (adapted to unaccented input) for the Latin-script languages
 * and Russian, light stemmers for the others.
 */
export const STEMMERS: Record<StemLanguage, Stemmer> = {
	en: stemEnglish,
	fr: stemFrench,
	de: stemGerman,
	es: stemSpanish,
	it: stemItalian,
	pt: stemPortuguese,
	nl: stemDutch,
	sv: stemSwedish,
	ar: stemArabic,
	ru: stemRussian,
	nb: stemNorwegian,
	da: stemDanish,
	el: stemGreek,
	tr: stemTurkish,
	pl: stemPolish,
	cs: stemCzech,
	he: stemHebrew,
	hi: stemHindi,
	mr: stemMarathi,
};

/** Every language with a stemmer, English first (the default). */
export const STEM_LANGUAGES: readonly StemLanguage[] = [
	"en",
	"fr",
	"de",
	"es",
	"it",
	"pt",
	"nl",
	"sv",
	"ar",
	"ru",
	"nb",
	"da",
	"el",
	"tr",
	"pl",
	"cs",
	"he",
	"hi",
	"mr",
];

/** The letters each language's words are in, for the languages that share theirs with another. */
const LATIN: readonly StemLanguage[] = ["en", "fr", "de", "es", "it", "pt", "nl", "sv", "nb", "da", "tr", "pl", "cs"];
const DEVANAGARI: readonly StemLanguage[] = ["hi", "mr"];

/**
 * Of `langs`, the bits of those on beside another language of the same letters: only there can a note's
 * language tell which language's word forms count (English and French, not English and Arabic).
 */
export const sharingLetters = (langs: readonly StemLanguage[]): number => {
	let m = 0;
	for (const group of [LATIN, DEVANAGARI]) {
		const on = langs.filter((l) => group.includes(l));
		if (on.length > 1) for (const l of on) m |= languageBit(l);
	}
	return m;
};

/** Every language with word forms possible: a note nothing could be told of (see `detectLanguages`). */
export const ALL_LANGUAGES = 2 ** STEM_LANGUAGES.length - 1;

/** A language's bit in a note's languages. */
export const languageBit = (lang: StemLanguage): number => 1 << STEM_LANGUAGES.indexOf(lang);

/** The languages with word forms in `mask`. */
export const languagesOf = (mask: number): StemLanguage[] => STEM_LANGUAGES.filter((l) => mask & languageBit(l));

const LATIN_WORD = /^\p{Script=Latin}+$/u;
/** The words of the languages not written in Latin letters, by language. */
const SCRIPT_WORD: Partial<Record<StemLanguage, RegExp>> = {
	ar: /^\p{Script=Arabic}+$/u,
	ru: /^\p{Script=Cyrillic}+$/u,
	el: /^\p{Script=Greek}+$/u,
	he: /^\p{Script=Hebrew}+$/u,
	hi: /^\p{Script=Devanagari}+$/u,
	mr: /^\p{Script=Devanagari}+$/u,
};
const DIGIT = /\p{N}/u;

/** Whether every character of `word` is a Latin letter (ASCII letters checked without a regular expression). */
const latinWord = (word: string): boolean => {
	for (let i = 0; i < word.length; i++) {
		const c = word.charCodeAt(i) | 0x20;
		if (c >= 97 && c <= 122) continue;
		if (word.charCodeAt(i) < 128) return false;
		return LATIN_WORD.test(word);
	}
	return true;
};

/**
 * Whether a stemmer applies to a word: Latin-script languages to Latin-letter words, the others to
 * words of their own script (Arabic, Cyrillic, Greek, Hebrew, Devanagari); never to words with digits, CJK pairs or words under 3
 * characters.
 */
export const stemmable = (lang: StemLanguage, word: string): boolean => {
	if (word.length < 3) return false;
	const script = SCRIPT_WORD[lang];
	if (script !== undefined) return script.test(word) && !DIGIT.test(word);
	return latinWord(word);
};

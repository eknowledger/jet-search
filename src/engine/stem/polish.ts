/**
 * Polish: a light stemmer (our own code) for the case and number endings of nouns and adjectives.
 *
 * Words arrive normalized (analyzer.ts): lower case without marks (ą, ę, ó → a, e, o) and ł as l. A
 * word loses one ending, the longest that leaves enough letters: three before most endings of two
 * letters or more; four before a single vowel and -ach (zapach keeps it); five before -a and -em, whose
 * short words are as often words of their own (lista is not list and -a; system keeps its -em). The
 * adjective's -emu stays (systemu is system and -u), and so does problem's -em. Verbs are left whole.
 */

import { type Ending, lightStemmer } from "./light";

const ENDINGS: readonly Ending[] = [
	// Nouns.
	["ami", 3],
	["ach", 4],
	["owi", 3],
	["owie", 3],
	["ow", 3],
	["om", 4],
	["em", 5],
	["a", 5],
	["u", 4],
	["y", 4],
	["i", 4],
	["e", 4],
	["o", 4],
	// Adjectives.
	["ego", 3],
	["iego", 3],
	["iemu", 3],
	["ych", 3],
	["ich", 4],
	["ymi", 3],
	["imi", 3],
	["ej", 4],
	["ym", 4],
	["im", 4],
];

/** Words whose ending is their own, though enough letters would stay. */
const WHOLE: ReadonlySet<string> = new Set(["problem"]);

/** Polish light stem of a normalized word. */
export const stemPolish: (word: string) => string = lightStemmer(ENDINGS, WHOLE);

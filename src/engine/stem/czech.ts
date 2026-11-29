/**
 * Czech: a light stemmer (our own code) for the case and number endings of nouns and adjectives.
 *
 * Words arrive normalized (analyzer.ts): lower case without marks (á, ě, ů, ý, ř → a, e, u, y, r). A
 * word loses one ending, the longest that leaves enough letters: three before most endings of two
 * letters or more; four before a single vowel and -ach (zapach keeps it); five before -a and -em, whose
 * short words are as often words of their own (lišta is not list and -a; systém keeps its -em). The
 * adjective's -ému stays (systému is systém and -u), and so does problem's -em. Verbs are left whole.
 */

import { type Ending, lightStemmer } from "./light";

const ENDINGS: readonly Ending[] = [
	// Nouns.
	["ami", 3],
	["ach", 4],
	["ech", 4],
	["ich", 4],
	["ovi", 3],
	["ove", 3],
	["um", 4],
	["am", 4],
	["ou", 4],
	["em", 5],
	["a", 5],
	["u", 4],
	["y", 4],
	["i", 4],
	["e", 4],
	["o", 4],
	// Adjectives (-ého, -ých, -ými, -ím…).
	["eho", 3],
	["iho", 3],
	["imu", 3],
	["ych", 3],
	["ymi", 3],
	["imi", 3],
	["ym", 4],
	["im", 4],
];

/** Words whose ending is their own, though enough letters would stay. */
const WHOLE: ReadonlySet<string> = new Set(["problem"]);

/** Czech light stem of a normalized word. */
export const stemCzech: (word: string) => string = lightStemmer(ENDINGS, WHOLE);

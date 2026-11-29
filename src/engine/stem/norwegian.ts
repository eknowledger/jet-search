/**
 * Norwegian (Bokmål): the Snowball "norwegian" algorithm (snowballstem.org, BSD-licensed; our own code
 * from the published description), adapted to unaccented input.
 *
 * Words arrive normalized (analyzer.ts): ø as o, å as a, æ as ae; all of them are vowels, as they are
 * in the algorithm, so R1 starts where it did but for words with æ before it, one letter later.
 */

import { isIn, isOut, letterSet, regionAfter, suffixMatcher } from "./snowball";

const V = letterSet("aeiouy");
const S_ENDING = letterSet("bcdfghjlmnoprtvyz");

const MAIN = suffixMatcher([
	[
		"a",
		"e",
		"ede",
		"ande",
		"ende",
		"ane",
		"ene",
		"hetene",
		"en",
		"heten",
		"ar",
		"er",
		"heter",
		"as",
		"es",
		"edes",
		"endes",
		"enes",
		"hetenes",
		"ens",
		"hetens",
		"ers",
		"ets",
		"et",
		"het",
		"ast",
	],
	["s"],
	["erte", "ert"],
]);
const PAIR = suffixMatcher([["dt", "vt"]]);
const OTHER = suffixMatcher([["leg", "eleg", "ig", "eig", "lig", "elig", "els", "lov", "elov", "slov", "hetslov"]]);

/** Norwegian stem of a lower-case, unaccented word. */
export const stemNorwegian = (word: string): string => {
	let w = word;
	const p1 = w.length >= 3 ? Math.max(regionAfter(w, 0, V), 3) : w.length;

	// Step 1: main suffixes in R1; s after a valid s-ending (or k and a non-vowel); -ert(e) → -er.
	const m = MAIN(w, p1);
	if (m !== undefined) {
		const k = w.length - m.word.length;
		if (m.group === 0) w = w.slice(0, k);
		else if (m.group === 1) {
			if (isIn(S_ENDING, w, k - 1) || (w.charCodeAt(k - 1) === 107 && isOut(V, w, k - 2))) w = w.slice(0, k);
		} else w = `${w.slice(0, k)}er`;
	}

	// Step 2: -dt, -vt in R1 lose the t.
	if (PAIR(w, p1) !== undefined) w = w.slice(0, -1);

	// Step 3: -leg, -lig, -els, -lov… in R1.
	const o = OTHER(w, p1);
	if (o !== undefined) w = w.slice(0, -o.word.length);
	return w;
};

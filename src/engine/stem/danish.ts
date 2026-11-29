/**
 * Danish: the Snowball "danish" algorithm (snowballstem.org, BSD-licensed; our own code from the
 * published description), adapted to unaccented input.
 *
 * Words arrive normalized (analyzer.ts): ø as o, å as a, æ as ae; all of them are vowels, as they are
 * in the algorithm. Adaptations: -løst → -løs is matched as -lost → -los, and å as an s-ending is a.
 */

import { isIn, letterSet, regionAfter, suffixMatcher } from "./snowball";

const V = letterSet("aeiouy");
const C = letterSet("bcdfghjklmnpqrstvwxz");
const S_ENDING = letterSet("abcdfghjklmnoprtvyz");

const MAIN = suffixMatcher([
	[
		"hed",
		"ethed",
		"ered",
		"e",
		"erede",
		"ende",
		"erende",
		"ene",
		"erne",
		"ere",
		"en",
		"heden",
		"eren",
		"er",
		"heder",
		"erer",
		"heds",
		"es",
		"endes",
		"erendes",
		"enes",
		"ernes",
		"eres",
		"ens",
		"hedens",
		"erens",
		"ers",
		"ets",
		"erets",
		"et",
		"eret",
	],
	["s"],
]);
const PAIR = suffixMatcher([["gd", "dt", "gt", "kt"]]);
const OTHER = suffixMatcher([["ig", "lig", "elig", "els"], ["lost"]]);

/** `w` without the last letter of a final gd, dt, gt or kt in R1. */
const consonantPair = (w: string, p1: number): string => (PAIR(w, p1) !== undefined ? w.slice(0, -1) : w);

/** Danish stem of a lower-case, unaccented word. */
export const stemDanish = (word: string): string => {
	let w = word;
	const p1 = w.length >= 3 ? Math.max(regionAfter(w, 0, V), 3) : w.length;

	// Step 1: main suffixes in R1; s after a valid s-ending.
	const m = MAIN(w, p1);
	if (m !== undefined) {
		const k = w.length - m.word.length;
		if (m.group === 0 || isIn(S_ENDING, w, k - 1)) w = w.slice(0, k);
	}

	// Step 2: a final consonant pair in R1 loses its last letter.
	w = consonantPair(w, p1);

	// Step 3: -igst → -ig; then -ig, -lig, -elig, -els in R1 (and step 2 again); -løst → -løs.
	if (w.endsWith("igst")) w = w.slice(0, -2);
	const o = OTHER(w, p1);
	if (o !== undefined) w = o.group === 0 ? consonantPair(w.slice(0, -o.word.length), p1) : w.slice(0, -1);

	// Step 4: a final double consonant in R1 loses one letter.
	const n = w.length;
	if (n - 1 >= p1 && isIn(C, w, n - 1) && w.charCodeAt(n - 1) === w.charCodeAt(n - 2)) w = w.slice(0, -1);
	return w;
};

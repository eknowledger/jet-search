/**
 * Russian: the Snowball "russian" algorithm (snowballstem.org, BSD-licensed; our own code from the
 * published description).
 *
 * Words arrive normalized (analyzer.ts): lower case, ё as е (the algorithm's first step does the same),
 * й kept as its own letter. Every suffix is searched inside RV, the part after the first vowel.
 */

import { suffixMatcher } from "./snowball";

const VOWELS = "аеиоуыэюя";
const isVowel = (s: string, i: number): boolean => VOWELS.includes(s.charAt(i));

/** Endings removed only after а or я (which stay): group 0; the others: group 1. */
const GERUND = suffixMatcher([
	["в", "вши", "вшись"],
	["ив", "ивши", "ившись", "ыв", "ывши", "ывшись"],
]);
const ADJECTIVE = suffixMatcher([
	[
		"ее",
		"ие",
		"ые",
		"ое",
		"ими",
		"ыми",
		"ей",
		"ий",
		"ый",
		"ой",
		"ем",
		"им",
		"ым",
		"ом",
		"его",
		"ого",
		"ему",
		"ому",
		"их",
		"ых",
		"ую",
		"юю",
		"ая",
		"яя",
		"ою",
		"ею",
	],
]);
const PARTICIPLE = suffixMatcher([
	["ем", "нн", "вш", "ющ", "щ"],
	["ивш", "ывш", "ующ"],
]);
const REFLEXIVE = suffixMatcher([["ся", "сь"]]);
const VERB = suffixMatcher([
	["ла", "на", "ете", "йте", "ли", "й", "л", "ем", "н", "ло", "но", "ет", "ют", "ны", "ть", "ешь", "нно"],
	[
		"ила",
		"ыла",
		"ена",
		"ейте",
		"уйте",
		"ите",
		"или",
		"ыли",
		"ей",
		"уй",
		"ил",
		"ыл",
		"им",
		"ым",
		"ен",
		"ило",
		"ыло",
		"ено",
		"ят",
		"ует",
		"уют",
		"ит",
		"ыт",
		"ены",
		"ить",
		"ыть",
		"ишь",
		"ую",
		"ю",
	],
]);
const NOUN = suffixMatcher([
	[
		"а",
		"ев",
		"ов",
		"ие",
		"ье",
		"е",
		"иями",
		"ями",
		"ами",
		"еи",
		"ии",
		"и",
		"ией",
		"ей",
		"ой",
		"ий",
		"й",
		"иям",
		"ям",
		"ием",
		"ем",
		"ам",
		"ом",
		"о",
		"у",
		"ах",
		"иях",
		"ях",
		"ы",
		"ь",
		"ию",
		"ью",
		"ю",
		"ия",
		"ья",
		"я",
	],
]);
const DERIVATIONAL = suffixMatcher([["ост", "ость"]]);
const SUPERLATIVE = suffixMatcher([["ейш", "ейше"]]);

type Matcher = typeof NOUN;

/**
 * The length of `w` before `end` without the ending `among` finds in RV (from `rv`), or -1. With
 * `afterA`, an ending of group 0 goes only after а or я, itself in RV (which stays).
 */
const cut = (among: Matcher, w: string, end: number, rv: number, afterA = false): number => {
	const m = among(w, rv, end);
	if (m === undefined) return -1;
	const k = end - m.word.length;
	if (!afterA || m.group === 1) return k;
	if (k - 1 < rv) return -1;
	const c = w.charCodeAt(k - 1);
	return c === 0x430 || c === 0x44f ? k : -1;
};

/** Just after the first letter at or after `from` that is (`vowel`) or is not a vowel; -1 when none. */
const past = (w: string, from: number, vowel: boolean): number => {
	for (let i = from; i < w.length; i++) if (isVowel(w, i) === vowel) return i + 1;
	return -1;
};

/** Whether `w` has нн just before `end`, both inside RV. */
const doubleN = (w: string, end: number, rv: number): boolean =>
	end - 2 >= rv && w.charCodeAt(end - 1) === 0x43d && w.charCodeAt(end - 2) === 0x43d;

/** Russian stem of a normalized (lower-case, ё as е) word. */
export const stemRussian = (word: string): string => {
	const w = word;
	const n = w.length;
	// RV: after the first vowel; R2: after a vowel and a non-vowel twice (R1 is not used).
	const v1 = past(w, 0, true);
	if (v1 < 0) return w;
	const rv = v1;
	const c1 = past(w, rv, false);
	const v2 = c1 < 0 ? -1 : past(w, c1, true);
	const c2 = v2 < 0 ? -1 : past(w, v2, false);
	const r2 = c2 < 0 ? n : c2;

	// Step 1: a perfective gerund; or else a reflexive ending if any, then an adjectival, verb or noun ending.
	let end = cut(GERUND, w, n, rv, true);
	if (end < 0) {
		end = n;
		const r = cut(REFLEXIVE, w, end, rv);
		if (r >= 0) end = r;
		const a = cut(ADJECTIVE, w, end, rv);
		if (a >= 0) {
			end = a;
			const p = cut(PARTICIPLE, w, end, rv, true);
			if (p >= 0) end = p;
		} else {
			const v = cut(VERB, w, end, rv, true);
			if (v >= 0) end = v;
			else {
				const o = cut(NOUN, w, end, rv);
				if (o >= 0) end = o;
			}
		}
	}

	// Step 2: a final и.
	if (end > rv && w.charCodeAt(end - 1) === 0x438) end--;

	// Step 3: -ост, -ость inside R2.
	const d = DERIVATIONAL(w, r2, end);
	if (d !== undefined) end -= d.word.length;

	// Step 4: -ейш(е) goes and then нн becomes н; or нн becomes н; or a final ь goes.
	const s = SUPERLATIVE(w, rv, end);
	if (s !== undefined) {
		end -= s.word.length;
		if (doubleN(w, end, rv)) end--;
	} else if (doubleN(w, end, rv)) end--;
	else if (end > rv && w.charCodeAt(end - 1) === 0x44c) end--;
	return end === n ? w : w.slice(0, end);
};

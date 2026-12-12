/**
 * Hindi: a light stemmer (our own code) for the plural and oblique endings of nouns and adjectives,
 * from the endings Ramanathan and Rao's light stemmer lists for them.
 *
 * Words arrive normalized (analyzer.ts): candrabindu as anusvara (लड़कियाँ is लड़कियां), the vowel signs
 * kept. One ending goes, the longest that applies:
 * - -ों and -ें go (घरों, बातें), two letters (code units) staying;
 * - the plurals of the feminine -ी, -ा and -ु nouns become their singular (लड़कियां → लड़की, भाषाएं → भाषा,
 *   वस्तुएं → वस्तु);
 * - the masculine -ा and -े go when four code units stay (लड़का, लड़के → लड़क): a shorter word with -ा is
 *   as often a word of its own (काला is not काल, कमरा not कमर).
 * The feminine -ी stays, so लड़की is not लड़का; so do verbs' endings and derived nouns (कविता, सुंदरता),
 * which other words share.
 */

type Rule = readonly [ending: string, keep: number, replacement: string];

const RULES: readonly Rule[] = [
	["ाइयां", 2, "ाई"],
	["ाइयों", 2, "ाई"],
	["ियां", 2, "ी"],
	["ियों", 2, "ी"],
	["ाएं", 2, "ा"],
	["ाओं", 2, "ा"],
	["ुएं", 2, "ु"],
	["ुओं", 2, "ु"],
	["ों", 2, ""],
	["ें", 2, ""],
	["ा", 4, ""],
	["े", 4, ""],
];

/** Words whose -ा is their own though four code units would stay (सितारा, a star, is not सितार). */
const WHOLE: ReadonlySet<string> = new Set(["सितारा", "सितारे", "सितारों"]);

/** Hindi light stem of a normalized word. */
export const stemHindi = (word: string): string => {
	if (WHOLE.has(word)) return word;
	for (const [ending, keep, replacement] of RULES) {
		const k = word.length - ending.length;
		if (k >= keep && word.endsWith(ending)) return word.slice(0, k) + replacement;
	}
	return word;
};

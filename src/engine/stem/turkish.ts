/**
 * Turkish: a light stemmer (our own code) for the case, possessive and plural endings of nouns, taken
 * off in that order (case, then possessive, then plural), each once.
 *
 * Words arrive normalized (analyzer.ts): ı as i, ö as o, ü as u, ş, ğ, ç as s, g, c. An ending goes only
 * where Turkish puts it, which keeps most words whose end merely looks like one:
 * - vowel harmony: an ending with a goes after a word whose last vowel is not e, one with e after a word
 *   whose last vowel is not a; one with i (ı, i) after a, e or i, one with u (u, ü) after o or u;
 * - voicing: -ta, -tan after p, t, k, f, h, s or ç, -da, -dan after the others (çanta keeps its -ta);
 * - a buffer letter: -ya, -yi, -yla, -nin, -si after a vowel, -a, -i, -la, -in, -imiz after a consonant;
 * - length: four letters stay (five before -ya, -yi): fayda is not fay and -da, kapı not kap and -ı.
 * A lone vowel (-ı, -a) goes only after -lar, -ler or where the word shows a softened b, d or ğ (kitabı,
 * kanadı, çocuğu): elsewhere a final vowel is likelier the word's own (araba, kapı, kedi). A final b, d
 * or g after a vowel is then read as p, t, k (kitab → kitap, taşımacılığ → taşımacılık), as Turkish
 * writes it at the end of a word.
 */

const isVowel = (c: string): boolean => c === "a" || c === "e" || c === "i" || c === "o" || c === "u";

/** The last vowel of `w` before `end`, or "". */
const lastVowel = (w: string, end: number): string => {
	for (let i = end - 1; i >= 0; i--) {
		const c = w.charAt(i);
		if (isVowel(c)) return c;
	}
	return "";
};

/** Whether an ending whose vowel is `v` may follow `w` before `end` (vowel harmony). */
const harmonic = (w: string, end: number, v: string): boolean => {
	const last = lastVowel(w, end);
	if (last === "") return false;
	if (v === "a") return last !== "e";
	if (v === "e") return last !== "a";
	if (v === "i") return last === "a" || last === "e" || last === "i";
	return last === "o" || last === "u";
};

const VOICELESS = "ptkfhsc";
const SOFT = "bdg";

/** The vowel of an ending (its first a, e, i or u). */
const vowelOf = (ending: string): string => {
	for (let i = 0; i < ending.length; i++) if (isVowel(ending.charAt(i))) return ending.charAt(i);
	return "";
};

type Rule = readonly [ending: string, keep: number, before: "vowel" | "consonant" | "any"];

/** Case endings, longest first: -n- after a possessive, then the others. */
const CASE: readonly Rule[] = [
	["ndan", 4, "vowel"],
	["nden", 4, "vowel"],
	["nda", 4, "vowel"],
	["nde", 4, "vowel"],
	["nin", 4, "vowel"],
	["nun", 4, "vowel"],
	["dan", 4, "any"],
	["den", 4, "any"],
	["tan", 4, "any"],
	["ten", 4, "any"],
	["yla", 5, "vowel"],
	["yle", 5, "vowel"],
	["na", 4, "vowel"],
	["ne", 4, "vowel"],
	["ni", 4, "vowel"],
	["nu", 4, "vowel"],
	["da", 4, "any"],
	["de", 4, "any"],
	["ta", 4, "any"],
	["te", 4, "any"],
	["la", 4, "consonant"],
	["le", 4, "consonant"],
	["ya", 5, "vowel"],
	["ye", 5, "vowel"],
	["yi", 5, "vowel"],
	["yu", 5, "vowel"],
	["in", 4, "consonant"],
	["un", 4, "consonant"],
];

/** Possessive endings, longest first. */
const POSSESSIVE: readonly Rule[] = [
	["lari", 3, "any"],
	["leri", 3, "any"],
	["imiz", 4, "consonant"],
	["umuz", 4, "consonant"],
	["iniz", 4, "consonant"],
	["unuz", 4, "consonant"],
	["miz", 4, "vowel"],
	["muz", 4, "vowel"],
	["niz", 4, "vowel"],
	["nuz", 4, "vowel"],
	["si", 4, "vowel"],
	["su", 4, "vowel"],
];

const PLURAL: readonly Rule[] = [
	["lar", 3, "any"],
	["ler", 3, "any"],
];

/** Whether `ending` may go from the end of `w` (before `end`) by its rule. */
const applies = (w: string, end: number, [ending, keep, before]: Rule): boolean => {
	const k = end - ending.length;
	if (k < keep || !w.startsWith(ending, k)) return false;
	const prev = w.charAt(k - 1);
	if (before === "vowel" ? !isVowel(prev) : before === "consonant" && isVowel(prev)) return false;
	const first = ending.charAt(0);
	if (first === "d" && VOICELESS.includes(prev) && prev !== "c") return false;
	if (first === "t" && !VOICELESS.includes(prev)) return false;
	return harmonic(w, k, vowelOf(ending));
};

/** `end` less the first ending of `rules` that applies, or `end`. */
const strip = (w: string, end: number, rules: readonly Rule[]): number => {
	for (const r of rules) if (applies(w, end, r)) return end - r[0].length;
	return end;
};

/**
 * Whether the lone vowel before `end` is an ending: after -lar or -ler, or after a b or d (five letters
 * staying) or a ğ (four) that follows a vowel, the vowel in harmony.
 */
const loneVowel = (w: string, end: number): boolean => {
	const v = w.charAt(end - 1);
	if (!isVowel(v) || v === "o") return false;
	const k = end - 1;
	if (k >= 6 && (w.startsWith("lar", k - 3) || w.startsWith("ler", k - 3))) return harmonic(w, k, v);
	const c = w.charAt(k - 1);
	if (!SOFT.includes(c) || !isVowel(w.charAt(k - 2))) return false;
	if (k < (c === "g" ? 4 : 5)) return false;
	return harmonic(w, k, v);
};

/** Turkish light stem of a normalized word. */
export const stemTurkish = (word: string): string => {
	const w = word;
	let end = strip(w, w.length, CASE);
	if (end === w.length && loneVowel(w, end)) end--;
	const afterCase = end;
	end = strip(w, end, POSSESSIVE);
	if (end === afterCase && loneVowel(w, end)) end--;
	end = strip(w, end, PLURAL);
	if (end === w.length) return devoice(w);
	return devoice(w.slice(0, end));
};

/** A final b, d or g after a vowel read as p, t, k, in a word of four letters or more. */
const devoice = (w: string): string => {
	const n = w.length;
	if (n < 4 || !isVowel(w.charAt(n - 2))) return w;
	const c = w.charAt(n - 1);
	if (c === "b") return `${w.slice(0, -1)}p`;
	if (c === "d") return `${w.slice(0, -1)}t`;
	if (c === "g") return `${w.slice(0, -1)}k`;
	return w;
};

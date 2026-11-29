/**
 * Marathi: a light stemmer (our own code) for the postpositions written as one word with a noun
 * (घराचा, शाळेत, घरावर, शाळांमध्ये).
 *
 * Words arrive normalized (analyzer.ts): candrabindu as anusvara, the vowel signs kept. A postposition
 * goes only after the oblique ending it follows (-ा, -े, or -ां in the plural), with three code units
 * staying; -त after -ा only with five (भारतात, but हात and आयात keep theirs). The oblique -े and -ां are then read as -ा,
 * so the feminine forms reach their singular (शाळेत, शाळांमध्ये → शाळा). A word ending in a vowel sign
 * and -ला or -चा without a postposition before it (केला, साचा) is shorter than that and stays whole; a
 * few longer ones are listed whole (मसाला is not मसा, wart, and -ला).
 */

/** Postpositions, longest first. */
const POSTPOSITIONS: readonly string[] = [
	"मध्ये",
	"पासून",
	"साठी",
	"कडून",
	"च्या",
	"कडे",
	"हून",
	"वर",
	"चा",
	"ची",
	"चे",
	"ला",
	"ने",
	"नी",
	"ना",
	"त",
];

/** Words whose end only looks like a postposition after an oblique ending. */
const WHOLE: ReadonlySet<string> = new Set(["मसाला", "ज्वाला", "जनावर"]);

const AA = "ा";
const E = "े";
const ANUSVARA = "ं";

/** Marathi light stem of a normalized word. */
export const stemMarathi = (word: string): string => {
	if (WHOLE.has(word)) return word;
	for (const p of POSTPOSITIONS) {
		if (!word.endsWith(p)) continue;
		const k = word.length - p.length;
		if (k < 3) return word;
		const last = word.charAt(k - 1);
		const plural = last === ANUSVARA && word.charAt(k - 2) === AA;
		const oblique = last === AA || last === E || plural;
		if (!oblique || (p === "त" && last === AA && k < 5)) return word;
		if (p === "ना" && !plural) return word;
		if (plural) return word.slice(0, k - 1);
		return last === E ? word.slice(0, k - 1) + AA : word.slice(0, k);
	}
	return word;
};

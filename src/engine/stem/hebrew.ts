/**
 * Hebrew: a light stemmer (our own code) for the plural of nouns and adjectives.
 *
 * Words arrive normalized (analyzer.ts): no points, final letters as the plain ones (ם as מ). Two endings:
 * - -ים goes when three letters stay (ספרים → ספר); not the dual -יים (מספריים, scissors, is not מספר),
 *   and not from the tens (עשרים is twenty, not עשר) and the few words listed whole.
 * - -ות is read as -ה, the singular of most such plurals (עבודות → עבודה), when four letters stay: the
 *   shorter words and the nouns of הת- (התנהגות) more often end in -ות of their own (כמות is not כמה).
 * Nothing else is cut, and a word of three letters never is.
 */

const FINALS: Readonly<Record<string, string>> = { ך: "כ", ם: "מ", ן: "נ", ף: "פ", ץ: "צ" };
/** A word as the analyzer writes it (final letters as plain ones). */
const plain = (w: string): string => w.replace(/[ךםןףץ]/g, (c) => FINALS[c] ?? c);

/** Words whose -ים or -ות is their own. */
const WHOLE: ReadonlySet<string> = new Set(
	[
		"עשרים",
		"שלושים",
		"ארבעים",
		"חמישים",
		"שישים",
		"שבעים",
		"שמונים",
		"תשעים",
		"מצרים",
		"רחמים",
		"מציאות",
		"אחריות",
		"אפשרות",
		"בריאות",
	].map(plain),
);

const YM = plain("ים");
const YYM = plain("יים");
const OT = "ות";
const HT = "הת";

/** Hebrew light stem of a normalized word. */
export const stemHebrew = (word: string): string => {
	const n = word.length;
	if (n <= 3 || WHOLE.has(word)) return word;
	if (word.endsWith(YM)) return n - 2 >= 3 && !word.endsWith(YYM) ? word.slice(0, -2) : word;
	if (word.endsWith(OT) && n - 2 >= 4 && !word.startsWith(HT)) return `${word.slice(0, -2)}ה`;
	return word;
};

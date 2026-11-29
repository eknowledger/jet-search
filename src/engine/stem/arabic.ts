/**
 * Arabic: a light stemmer in the spirit of Larkey et al.'s light10 and Lucene's ArabicStemmer (our own
 * code). It strips one prefix (و، ال، بال، كال، فال، لل، وال) and then, in turn, each of the suffixes
 * ها، ان، ات، ون، ين، يه، ه، ي that ends the word, keeping at least two letters (three after و). The
 * plural markers ها and ات go when three letters are left; the others only when four are: three letters
 * and ان, ين, ون, ه or ي are likelier a word of their own (لبنان, عشرين, ليمون; Persian هفته, خانه, مهمان)
 * than a dual, a plural or a pronoun on a root.
 *
 * Words arrive folded (analyzer.ts): short vowels removed, أ إ آ ٱ → ا, ى → ي, ة → ه, no tatweel; so
 * the light10 suffixes ية and ة appear here as يه and ه (`مكتبة` → `مكتبه` → `مكتب`).
 */

/** Prefixes, longest first; a word keeps at least two letters after them. */
const PREFIXES = ["وال", "بال", "كال", "فال", "ال", "لل"];
/** و (wa-, "and"): removed only when three letters remain. */
const WAW = "و";
/** Suffixes, each removed in this order when it ends the word, with the letters that must remain. */
const SUFFIXES: ReadonlyArray<readonly [string, number]> = [
	// Pronouns joined at the end: their, our, your (حقوقهم, بلادنا, كتابكم), three letters left.
	["هما", 3],
	["هم", 3],
	["هن", 3],
	["كم", 3],
	// Four letters before نا: كتابنا, بلادنا; كرونا is a word of its own.
	["نا", 4],
	["ها", 3],
	["ان", 4],
	["ات", 3],
	["ون", 4],
	["ين", 4],
	["يه", 4],
	["ه", 4],
	["ي", 4],
	// Urdu: plural and oblique endings (مراسلہ, مراسلے, مراسلوں; کتابیں).
	["\u0648\u06ba", 4],
	["\u064a\u06ba", 4],
	["\u06d2", 4],
];

const ALLAH = new Set(["\u0644\u0647", "\u0644\u0647\u0645"]);

/**
 * For a word typed in Persian or Urdu letters: only their plural endings. Their words end in ه and ی of
 * their own (ثانیه, جامعه, خانه), which are no Arabic pronoun (ثانیه is not الثاني).
 */
const PERSIAN_SUFFIXES: ReadonlyArray<readonly [string, number]> = [
	["ها", 3],
	["ات", 3],
	["\u0648\u06ba", 4],
	["\u064a\u06ba", 4],
	["\u06d2", 4],
];

/** Prepositions a pronoun joins (عليكم, إليه, لديها, منهم, عنكم, معنا), folded. */
const PREPOSITIONS = new Set(["علي", "الي", "لدي", "من", "عن", "مع", "في", "عند", "بين"]);

/** The pronoun endings, after which a ة is written ت. */
const PRONOUNS = new Set(["هما", "هم", "هن", "كم", "نا", "ها", "ه", "ي"]);

/** The tens, folded, in both cases (-ون, -ين), to one stem of their own. */
const TENS = new Map<string, string>();
for (const t of ["عشر", "ثلاث", "اربع", "خمس", "ست", "سبع", "ثمان", "تسع"])
	for (const end of ["ون", "ين"]) TENS.set(t + end, `${t}ين`);

/**
 * Light stem of a folded Arabic word. `keepWaw`: a leading و stays (a word the index holds as typed, such as
 * وزير, is likelier a word of its own than و and زير).
 */
export const stemArabic = (word: string, keepWaw = false, persian = false): string => {
	let w = word;
	const p = PREFIXES.find((x) => w.length >= x.length + 2 && w.startsWith(x));
	// ال before له is Allah's name (الله, اللهم), not the article on له, "to him".
	if (p !== undefined && !ALLAH.has(w.slice(p.length))) w = w.slice(p.length);
	else if (!keepWaw && w.length >= 4 && w.startsWith(WAW)) w = w.slice(1);
	// The tens (عشرون, أربعين): their ون and ين are no plural, and forty is not four. One stem for both cases.
	const ten = TENS.get(w);
	if (ten !== undefined) return ten;
	let pronoun = false;
	for (const [s, keep] of persian ? PERSIAN_SUFFIXES : SUFFIXES) {
		if (!(w.length >= s.length + keep && w.endsWith(s))) continue;
		w = w.slice(0, -s.length);
		if (persian) continue;
		// A plural in ات is its singular's ة (حريات, حرية; كلمات, كلمة), and a ة before a pronoun is written ت
		// (حياتي, مدينتنا): both stand as ه, which the rules then read as for the noun itself.
		// A plural in ات keeps three letters before it (سيارات); حيات (حياة before a pronoun) does not.
		const plural = w.endsWith("\u0627\u062a") && w.length >= 5;
		if (s === "\u0627\u062a" || (PRONOUNS.has(s) && w.endsWith("\u062a") && !plural && w.length >= 3)) {
			if (s !== "\u0627\u062a") w = w.slice(0, -1);
			w = `${w}\u0647`;
			pronoun = true;
		}
	}
	// After ي (حياتي), the ه rule has run: it is read once more.
	if (pronoun && w.endsWith("\u0647") && w.length >= 5) w = w.slice(0, -1);
	// A preposition with a pronoun (عليكم, إليهم, لديها) is no form of a word: علي is the name Ali.
	if (w !== word && PREPOSITIONS.has(w)) return word;
	return w;
};

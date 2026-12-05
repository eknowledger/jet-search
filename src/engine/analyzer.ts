import { HAN_DIGITS, HAN_FOLD } from "./han-data";

/**
 * Text analysis: the one set of rules that turns text into index terms, used for
 * notes and queries alike, so a word typed matches the word stored. Pure: runs in the worker and tests.
 */

/**
 * Marks removed after NFKD: Latin/Greek/Cyrillic accents, Hebrew points, Arabic short vowels, and the
 * emoji variation selectors and keycap mark ("⚙️ Settings" is "settings").
 */
const MARKS =
	/[\u0300-\u036f\u0591-\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]|\p{Variation_Selector}|\u20e3/gu;
/**
 * The same marks removed from a text before it is cut, but for the accents of Latin, Greek and Cyrillic
 * letters and the hamza and madda over or under a letter: they stay until each word is normalized, which
 * reads them (a hamza seat before و, ä also as ae, a Vietnamese tone), and a word that starts with أل, إل or
 * آل (ألم, إلى, آلاف) is not taken for one with the article ال.
 */
const SRC_MARKS =
	/[\u0591-\u05c7\u0610-\u061a\u064b-\u0652\u0656-\u065f\u0670\u06d6-\u06ed]|\p{Variation_Selector}|\u20e3/gu;
/** Letters only Vietnamese writes (ă đ ơ ư and the toned vowels): a word with them has a tone that is its meaning. */
const VIETNAMESE = /[\u0102\u0103\u0110\u0111\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/u;
/** A Vietnamese word as written, lower case, tones kept (mẹ, not me): indexed beside the folded word. */
export const toned = (run: string): string | null => {
	if (!VIETNAMESE.test(run)) return null;
	const t = run.normalize("NFC").toLowerCase();
	return t !== normalize(run) ? t : null;
};
/**
 * Invisible characters inside a word that do not end it: the soft hyphen, the zero-width (non-)joiners,
 * the word joiner and a BOM. The zero-width space stays a break (Thai and Khmer use it).
 */
const JOINERS = /\u00ad|\u200c|\u200d|\u2060|\ufeff/g;
/** Letters NFKD does not split, as people type them plainly. */
const PLAIN: Record<string, string> = {
	œ: "oe",
	æ: "ae",
	ø: "o",
	ł: "l",
	đ: "d",
	ı: "i",
	ð: "d",
	þ: "th",
	ħ: "h",
	// Greek: lower case one letter at a time has no final sigma.
	ς: "σ",
};
const PLAIN_RE = /[œæøłđıðþħς]/g;
const NON_ASCII = /[\u0080-\uffff]/;
/** A run of letters, marks and digits in any script: a word, or a stretch of a script without spaces. */
const RUN = /[\p{L}\p{M}\p{N}]+/gu;
/**
 * Chinese, Japanese and Korean: indexed as overlapping two-character pairs, so a Korean noun is
 * found with its particle (검색을) and inside a compound (검색엔진), as Lucene's CJK bigrams do.
 */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]/u;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]+/gu;
/** Scripts without spaces that need a word segmenter. */
const SEGMENTED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const SEGMENTED_RUN = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{M}]+/gu;
/** Arabic prefixes peeled to give a second form (al-, wal-, bil-, kal-, fal-, lil-), on a normalized word. */
const AR_PREFIX =
	/^(?:\u0648\u0627\u0644|\u0628\u0627\u0644|\u0643\u0627\u0644|\u0641\u0627\u0644|\u0627\u0644|\u0644\u0644)/;
/**
 * The article on a word as cut (its hamza marks kept): ال with a plain alef (or alef wasla), after و or ف
 * and ب or ك if any (wal-, bil-, wabil-), or لل (li- with the article). Not أل, إل or آل.
 */
const AR_ARTICLE = /^[\u0648\u0641]?(?:[\u0628\u0643]?[\u0627\u0671]\u0644|\u0644\u0644)/;
/** A word that starts with an alef carrying hamza or madda, then lam (after و ف ب ك ل if any): أل, إل, آل. */
const AR_HAMZA_LAM = /^[\u0648\u0641]?[\u0628\u0643\u0644]?(?:[\u0622\u0623\u0625]|\u0627[\u0653-\u0655])\u0644/;
/**
 * Arabic words with another common spelling, folded: شيء written شئ, شيئ, شيئا; امرأة, whose definite form
 * is المرأة; الرحمان for الرحمن.
 */
const AR_SPELLINGS = new Map([
	["\u0634\u064a", "\u0634\u064a\u0621"],
	["\u0634\u064a\u064a", "\u0634\u064a\u0621"],
	["\u0634\u064a\u064a\u0627", "\u0634\u064a\u0621"],
	["\u0634\u064a\u0621\u0627", "\u0634\u064a\u0621"],
	["\u0627\u0645\u0631\u0627\u0647", "\u0645\u0631\u0627\u0647"],
	["\u0631\u062d\u0645\u0627\u0646", "\u0631\u062d\u0645\u0646"],
]);
/** Allah's name after a preposition or و (لله, بالله, والله): the name itself, الله. */
const ALLAH_NAME = "\u0627\u0644\u0644\u0647";
const ALLAH_FORMS = new Set([
	"\u0644\u0644\u0647",
	"\u0628\u0627\u0644\u0644\u0647",
	"\u0648\u0627\u0644\u0644\u0647",
	"\u0641\u0627\u0644\u0644\u0647",
	"\u062a\u0627\u0644\u0644\u0647",
	"\u0648\u0644\u0644\u0647",
	"\u0641\u0644\u0644\u0647",
]);
/** Persian's verb prefix (می, نمی) and plural or comparative endings (ها, های, هایی, تر, ترین), as cut. */
const FA_PREFIX = /^\u0646?\u0645\u06cc$/;
const FA_SUFFIX = /^(?:\u0647\u0627(?:\u06cc(?:\u06cc)?)?|\u062a\u0631(?:\u06cc\u0646)?)$/;
/** عبد (servant of), which names join to what follows: عبد الله, عبدالله. */
const ABD = /^\u0639\u0628\u062f$/;
/** What follows ال in Allah's name (الله, اللهم): never the article on له, "to him". */
const ALLAH = new Set(["\u0644\u0647", "\u0644\u0647\u0645"]);
const ARABIC = /[\u0600-\u06ff]/;
const HEBREW = /[\u05d0-\u05ea]/;
/** Hebrew letters with the Yiddish ones. */
const HEBREW_ANY = /[\u05d0-\u05f2]/;
const DEVANAGARI = /[\u0900-\u097f]/;
const MALAYALAM_CHILLU: Record<string, string> = {
	"\u0d7a": "\u0d23\u0d4d",
	"\u0d7b": "\u0d28\u0d4d",
	"\u0d7c": "\u0d30\u0d4d",
	"\u0d7d": "\u0d32\u0d4d",
	"\u0d7e": "\u0d33\u0d4d",
	"\u0d7f": "\u0d15\u0d4d",
};
const KATAKANA = /[\u30a1-\u30f6]/;
const KATAKANA_ALL = /[\u30a1-\u30f6]/g;
/** Katakana written as hiragana. */
const foldKana = (s: string): string =>
	KATAKANA.test(s) ? s.replace(KATAKANA_ALL, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)) : s;
/**
 * A Hebrew abbreviation's quote mark (gershayim ״ or ", geresh ׳ or ') between two letters, points allowed:
 * dropped, so דו"ח is the word דוח.
 */
const HEBREW_QUOTE =
	/([\u05d0-\u05ea][\u0591-\u05c7]*)["'\u05f3\u05f4\u2018\u2019\u201c\u201d]{1,2}(?=[\u05d0-\u05ea])/g;
/** The Hebrew letters joined before a word: the, and, in, to, as, that (ה ו ב ל כ ש). */
const HE_PREFIX = /^[\u05d4\u05d5\u05d1\u05dc\u05db\u05e9]/;
/** The Hebrew prefix letters, in the order they join a word (מה, from the, as one). */
const HE_ORDER = ["\u05d5\u05e9", "\u05de\u05d4", "\u05d1\u05db\u05dc", "\u05e9", "\u05d4"];
/** The prefix letters after which a word of three letters is left: the, and, in, to. */
const SHORT_PREFIX = /^[\u05d4\u05d5\u05d1\u05dc]$/;
/** Two of them: and or that, then the, in, to or as (והבית, שבבית). */
const HE_PREFIX2 = /^[\u05d5\u05e9][\u05d4\u05d1\u05dc\u05db]/;

/**
 * A Hebrew quote mark inside an abbreviation dropped (`דו"ח` → `דוח`), and a `"` there kept from being read
 * as the start of a phrase: what a query does before it looks for quotes.
 */
export const hebrewAbbreviations = (s: string): string => (HEBREW.test(s) ? s.replace(HEBREW_QUOTE, "$1") : s);

let segmenter: Intl.Segmenter | null | undefined;
const segment = (s: string): string[] => {
	if (segmenter === undefined)
		segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", { granularity: "word" }) : null;
	if (!segmenter) return [s];
	const out: string[] = [];
	for (const x of segmenter.segment(s)) if (x.isWordLike) out.push(x.segment);
	return out;
};

/**
 * A hamza before و, on a ي seat or on the line (مسئول, مرءوس), is written on a و seat (مسؤول, مرؤوس), as
 * the two spellings of these words differ only there. Runs on NFKD text, where ئ is ي and a hamza mark.
 */
const HAMZA_BEFORE_WAW = /(?:\u064a\u0654|\u0621)(?=\u0648)/g;

/** Arabic letter variants folded (hamza on alef, alef maqsura, taa marbuta) and tatweel dropped. */
const foldArabic = (s: string): string =>
	s
		.replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
		.replace(/[\u0649\u06cc]/g, "\u064a")
		// Persian keheh is Arabic kaf; Pashto ګ is گ, and its ې and ۍ are ی.
		.replace(/\u06a9/g, "\u0643")
		.replace(/\u06ab/g, "\u06af")
		.replace(/[\u06d0\u06cd]/g, "\u064a")
		// Taa marbuta, and the heh forms of Persian and Urdu (ھ, ہ): ه.
		.replace(/[\u0629\u06be\u06c1]/g, "\u0647")
		.replace(/\u0640/g, "");

/**
 * Letters NFKD splits into a letter and a mark that are letters of their own, put back together before
 * the marks go: Cyrillic й, ў and ї (война is not воина). ё stays е, as most Russian text writes it.
 */
const CYRILLIC_LETTERS = /[\u0418\u0438\u0423\u0443]\u0306|[\u0406\u0456]\u0308/g;
const keepLetters = (t: string): string => {
	let s = /[\u0400-\u04ff]/.test(t) ? t.replace(CYRILLIC_LETTERS, (m) => m.normalize("NFC")) : t;
	// Thai and Lao sara am (ำ, ຳ) is one vowel: NFKD would cut it in two, which the word segmenter misreads.
	if (/[\u0e4d\u0ecd]/.test(s)) s = s.replace(/\u0e4d\u0e32/g, "\u0e33").replace(/\u0ecd\u0eb2/g, "\u0eb3");
	return s;
};

/** Hebrew final letters as the plain ones (ך as כ), and the Yiddish double letters (װ ױ ײ) as two. */
const HEBREW_FINALS: Record<string, string> = {
	"\u05da": "\u05db",
	"\u05dd": "\u05de",
	"\u05df": "\u05e0",
	"\u05e3": "\u05e4",
	"\u05e5": "\u05e6",
	"\u05f0": "\u05d5\u05d5",
	"\u05f1": "\u05d5\u05d9",
	"\u05f2": "\u05d9\u05d9",
};
const HEBREW_FINAL = /[\u05da\u05dd\u05df\u05e3\u05e5\u05f0-\u05f2]/g;

/**
 * Devanagari nasals written one way: candrabindu as anusvara (चाँद, चांद), a nasal consonant with virama
 * before another consonant as anusvara (केन्द्र, केंद्र; परम्परा, परंपरा), and ऑ typed as अ and its sign.
 */
const foldDevanagari = (s: string): string =>
	s
		.replace(/\u0901/g, "\u0902")
		.replace(/[\u0919\u091e\u0923\u0928\u092e]\u094d(?=[\u0915-\u0939])/g, "\u0902")
		.replace(/\u0905\u0949/g, "\u0911")
		// A nukta is often left out (फ़ोन, फोन; ज़िला, जिला), but on ड़ and ढ़, which are letters of their own.
		.replace(/([^\u0921\u0922])\u093c/gu, "$1")
		// A virama ending a word (भगवान्, अर्थात्) is how Sanskrit-style spelling writes the same word.
		.replace(/(\p{L})\u094d$/u, "$1");

/** Chinese characters of the Basic Multilingual Plane (after NFKD, compatibility ideographs are among them). */
const HAN_CHAR = /[\u3400-\u9fff]/;
const HAN_CHARS = /[\u3400-\u9fff]/g;
let hanTable: Map<string, string> | null = null;
/** Chinese characters folded to one form (traditional to simplified, Japanese new forms too), unpacked once. */
export const hanFolds = (): ReadonlyMap<string, string> => {
	if (hanTable) return hanTable;
	const t = new Map<string, string>();
	let at = 0;
	const next = (): number => {
		let n = 0;
		for (let shift = 0; ; shift += 5) {
			const v = HAN_DIGITS.indexOf(HAN_FOLD[at++] as string);
			n += (v & 31) * 2 ** shift;
			if (v < 32) return n;
		}
	};
	for (let c = 0; at < HAN_FOLD.length;) {
		c += next();
		const z = next();
		t.set(String.fromCharCode(c), String.fromCharCode(c + (z % 2 ? -(z + 1) / 2 : z / 2)));
	}
	return (hanTable = t);
};
/** Traditional Chinese written simplified, Japanese new forms as the same character: 經濟, 経済 → 经济. */
const foldHan = (s: string): string => {
	if (!HAN_CHAR.test(s)) return s;
	const t = hanFolds();
	return s.replace(HAN_CHARS, (c) => t.get(c) ?? c);
};

/** A digit of another script (Arabic-Indic, Persian, Devanagari, Thai…): written as 0 to 9. */
const NATIVE_DIGIT = /[^\P{Nd}0-9]/gu;
const IS_DIGIT = /^\p{Nd}$/u;
const digitValues = new Map<string, string>();
/** A digit's value: Unicode puts each script's digits in a run from zero to nine. */
const digitOf = (ch: string): string => {
	let v = digitValues.get(ch);
	if (v === undefined) {
		const cp = ch.codePointAt(0) ?? 0;
		let zero = cp;
		while (zero > 0 && IS_DIGIT.test(String.fromCodePoint(zero - 1))) zero--;
		v = String((cp - zero) % 10);
		digitValues.set(ch, v);
	}
	return v;
};

/** Lower case; accents and similar marks removed only when the text is not plain ASCII (fast path). */
export const normalize = (s: string): string => {
	if (!NON_ASCII.test(s)) return s.toLowerCase();
	// ۀ is ه with a hamza (NFKD would make it ە, another letter).
	let t = keepLetters(hebrewAbbreviations(s.replace(JOINERS, "").replace(/\u06c0/g, "\u0647")).normalize("NFKD"));
	if (ARABIC.test(t)) t = t.replace(HAMZA_BEFORE_WAW, "\u0648\u0654");
	t = foldHan(t.replace(MARKS, "").normalize("NFC").toLowerCase());
	if (ARABIC.test(t)) t = foldArabic(t);
	if (HEBREW_ANY.test(t)) t = t.replace(HEBREW_FINAL, (c) => HEBREW_FINALS[c] ?? c);
	if (DEVANAGARI.test(t)) t = foldDevanagari(t);
	// Malayalam chillu letters (ൽ) as the older spelling, the consonant and virama (ല്), which joiners left.
	if (/[\u0d7a-\u0d7f]/u.test(t)) t = t.replace(/[\u0d7a-\u0d7f]/gu, (c) => MALAYALAM_CHILLU[c] ?? c);
	// Katakana as hiragana: Japanese writes many words either way (ワカメ, わかめ; ラーメン, らーめん).
	t = foldKana(t);
	// Lao ຼ (lo below a letter) is ລ written small: ຫຼວງ is ຫລວງ.
	if (t.includes("\u0ebc")) t = t.replace(/\u0ebc/g, "\u0ea5");
	return t
		.replace(/\u00df/g, "ss")
		.replace(PLAIN_RE, (c) => PLAIN[c] ?? c)
		.replace(NATIVE_DIGIT, digitOf);
};

/** A run's compound parts: camelCase and letter–digit boundaries (`NebulaSDK` → Nebula, SDK). */
const parts = (run: string): string[] => run.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|\p{N}+|[\p{L}\p{M}]+/gu) ?? [run];

const keep = (t: string): boolean => t.length > 1 || /\p{N}/u.test(t);

/** Whether a term looks like a checksum, a key or an encoded blob: long, letters and digits mixed. */
export const hashLike = (term: string): boolean => {
	// A short hex id (c9ab23adf7, in file names): hex digits only, both letters and digits.
	if (term.length >= 8 && term.length < 16)
		return /^[0-9a-f]+$/u.test(term) && /\d.*\d/u.test(term) && /[a-f].*[a-f]/u.test(term);
	if (term.length < 16) return false;
	if (term.length >= 40) return true;
	let digits = 0;
	for (let i = 0; i < term.length; i++) {
		const c = term.charCodeAt(i);
		if (c >= 48 && c <= 57) digits++;
	}
	return digits >= 3 && digits <= term.length - 3;
};

/** Okurigana whose first kana stays in every form: an い adjective (大きい, 新しい), an ichidan verb (食べる). */
const KEEPS_KANA =
	/^(?:.+い|.*[いきしちにひみりぎじびぴえけせてねへめれげぜでべぺ]る|.*[えけせてねへめれげぜでべぺ](?:た|て|ます|ました|ません|ない|なかった|られる))$/u;
/** Kana after kanji or katakana at a word's end: a verb's ending or a particle (戻る, 眺める, 東京の, コーヒーを). */
const OKURIGANA = /([\p{Script=Han}\p{Script=Katakana}]ー?)\p{Script=Hiragana}{1,5}$/u;
/**
 * Korean verb endings of a word typed in its dictionary or a common form: 하다 verbs (허용하다, 공부했다) are
 * found by their noun, other verbs (돌아가다) by their stem before 다.
 */
const VERB_END =
	/(?:하다|했다|한다|합니다|했습니다|하는|하고|해서|하여|하지|해야|했던|하기|하면|하며|해요|했어|합시다|해|다)$/u;
/** Korean particles that end a word and hardly end a noun of their own. */
const PARTICLE = /(?:에서|에게|께서|한테|으로|까지|부터|처럼|보다|은|는|을|를|도|만|에)$/u;

/**
 * A Chinese, Japanese or Korean stretch of a query without its grammatical ending, which a text has in
 * another form or not at all: a Japanese verb's ending or a particle after kanji (戻る finds 戻った, as 戻
 * alone), a Korean particle after a word of two syllables or more (에이즈도 finds 에이즈가).
 */
export const queryStem = (run: string): string => cjkStem(run).stem;

/**
 * `queryStem` with what it found: after one kanji (a verb or an adjective), the first kana stays when there
 * are more (大きい → 大き, as 大きく and 大きな; 眺める → 眺め); a single kana goes, and the kanji is then
 * the stem of a word whose next letter is kana (戻る → 戻, as 戻った and 戻り, not 一戻). After a longer
 * stem (a noun), the particle goes (東京の → 東京).
 */
export const cjkStem = (run: string): { stem: string; kanaAfter: boolean } => {
	const r = run;
	const ja = OKURIGANA.exec(r);
	if (ja) {
		const base = r.slice(0, ja.index + (ja[1] as string).length);
		const kana = r.slice(base.length);
		// An adjective (大きい) or a verb that keeps its first kana (食べる, 眺める): that kana stays. Others
		// change it (書く, 書いた, 書きます; 戻った, 戻ります): the kanji, with any kana after it.
		if ([...base].length === 1 && /\p{Script=Han}/u.test(base))
			return kana.length >= 2 && KEEPS_KANA.test(kana)
				? { stem: base + kana.charAt(0), kanaAfter: false }
				: { stem: base, kanaAfter: true };
		return { stem: longVowel(base), kanaAfter: false };
	}
	const ko = PARTICLE.exec(r) ?? VERB_END.exec(r);
	if (ko && /^\p{Script=Hangul}+$/u.test(r) && [...r].length - [...ko[0]].length >= 2) {
		const stem = r.slice(0, r.length - ko[0].length);
		// A verb's last syllable before 다 changes as it is conjugated (돌아가다, 돌아갑니다): it goes too.
		if (ko[0] === "다" && [...stem].length >= 3) return { stem: [...stem].slice(0, -1).join(""), kanaAfter: false };
		return { stem, kanaAfter: false };
	}
	return { stem: longVowel(r), kanaAfter: false };
};

/**
 * A katakana word without the long-vowel mark at its end (コンピューター is コンピュータ, as Japanese writes
 * it both ways), from four characters.
 */
export const longVowel = (run: string): string =>
	run.length >= 4 && run.endsWith("ー") && /\p{Script=Katakana}/u.test(run.charAt(run.length - 2))
		? run.slice(0, -1)
		: run;

/**
 * Stretches of a query that must stand together in a text, as written: figures (dates, amounts, codes),
 * Chinese and Japanese of three
 * characters or more (pairs would also match them across words: 中国 in 发展中国家), and Thai, Lao, Khmer
 * or Burmese of four or more (ดำเนินการ, which the segmenter cuts into ดำ, เนิน, การ). Without a verb ending
 * or particle; half-width katakana as full width.
 */
export const runPhrases = (text: string): string[] => {
	const t = text
		.replace(/(^|\s)-\S+/gu, " ")
		.replace(/[\uff61-\uff9f]+/gu, (k) => k.normalize("NFKC"))
		.replace(/["“”«»][^"“”«»]*["“”«»]/gu, " ");
	const cjk = (t.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]{3,}/gu) ?? [])
		.map((r) => cjkStem(r).stem)
		.filter((r) => [...r].length >= 3);
	// Korean of three syllables or more, without its particle or verb ending (에이즈, not 에이 and 이즈 apart).
	const ko = (t.match(/\p{sc=Hangul}{3,}/gu) ?? []).map((r) => cjkStem(r).stem).filter((r) => [...r].length >= 3);
	const seg =
		t.match(
			/[\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}][\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}\p{M}]{3,}/gu,
		) ?? [];
	// Dates, times, amounts and codes (2020-06-20, 126,000, 6月4日, a Korean case number 2014다22789): as written.
	const figures = [
		...t.matchAll(
			/(^|[^\p{L}\p{N}])(\p{N}+(?:(?:[-:./,]|\p{sc=Hangul}{1,2}|[年月日時分])\p{N}+)+(?:[年月日時分]|(?![\p{L}\p{N}]))|\p{N}+[年月日時分년월일](?:\s?\p{N}+[年月日時分년월일])*)/gu,
		),
	].map((m) => m[2] as string);
	// A hyphenated word (grand-mère, peace-keeping): its parts side by side, not anywhere.
	const hyphened = [...t.matchAll(/(?:^|\s)(\p{L}+(?:[-\u2010]\p{L}+)+)(?=\s|$)/gu)].map((m) => m[1] as string);
	return [...cjk, ...ko, ...seg, ...figures, ...hyphened];
};

/** Two-character pairs of a Chinese/Japanese run; a single character stands alone. */
const pairs = (run: string, out: string[]): void => {
	const chars = [...run];
	if (chars.length === 1) out.push(chars[0] as string);
	for (let i = 0; i + 1 < chars.length; i++) out.push((chars[i] as string) + (chars[i + 1] as string));
};

/** What a query word's spelling says beyond its term (whether it had the Arabic article, an umlaut). */
export type WordForm = {
	/**
	 * Another spelling the word stands for in full, or null: without the article (المكتبة → مكتبة, not ألم;
	 * המחשב → מחשב), or with ae, oe, ue for ä, ö, ü (Pflegebeiträge → pflegebeitraege).
	 */
	also: string | null;
	/** Whether the word, still being typed, may stand for longer words: not ألم for every الم… word. */
	prefix: boolean;
	/** Its ال is part of the word, not the article (إلهام, ألم): its word forms are not those without it. */
	alWord?: true;
	/** A kanji that stands for a verb whose ending was dropped (戻る → 戻): only pairs with kana after it. */
	kanaAfter?: true;
	/** `also` is the word with its Vietnamese tones (mẹ): it is the word as typed; without them, less. */
	toned?: true;
	/** Typed with Persian or Urdu letters (ی ک گ پ چ ژ ہ ے…): only their word forms, not Arabic ones. */
	persian?: true;
	/** The article and a letter at most (ال, الع): a word not begun yet. */
	fragment?: true;
	/** Its `also` is two letters of a word still being typed (العد → عد): it counts little. */
	faint?: true;
	/**
	 * `also` may be another word (Hebrew הפרות, violations, is ה and פרות, cows): it counts less than the word
	 * as typed, which comes first.
	 */
	weak?: true;
};

export type TokenizeOptions = {
	/** Also emit compound parts and Arabic article-less forms (notes: yes; queries: no). */
	parts?: boolean;
	/** Filled with the form of each Arabic word (queries). */
	forms?: Map<string, WordForm>;
};

/**
 * Text to terms, in order: runs of letters and digits, normalized; compound parts and
 * Arabic forms without the article when `parts`; Chinese/Japanese as two-character pairs; Thai, Lao,
 * Khmer and Burmese through the word segmenter. One-letter terms are dropped, except digits and CJK.
 */
export const tokenize = (text: string, opts: TokenizeOptions = {}): string[] => {
	const out: string[] = [];
	const ascii = !NON_ASCII.test(text);
	const src = ascii
		? text
		: foldHan(
				keepLetters(hebrewAbbreviations(text.replace(JOINERS, keepZwnj)).normalize("NFKD"))
					.replace(SRC_MARKS, "")
					.normalize("NFC"),
			);
	// Runs joined by one hyphen, dot, apostrophe or underscore (e-mail, Wi-Fi, Node.js, COVID-19) are also
	// a word as typed joined: notes index the joined form too; a query joins them when a piece
	// would be dropped (the "e" of e-mail), so it finds both spellings.
	let group: string[] = [];
	let groupAt = 0;
	let groupEnd = 0;
	let keptBefore = "";
	let end = -1;
	const flush = (): void => {
		if (group.length > 1 && opts.parts) {
			out.push(normalize(group.join("")));
			const raw = src.slice(groupAt, groupEnd);
			const kept = keptForm(raw);
			if (kept) out.push(kept);
			// Each end of a range as written too (€1,300–1,450: 1,300 and 1,450).
			if (raw.includes("\u2013"))
				for (const side of raw.split("\u2013")) {
					const k = keptForm(side);
					if (k) out.push(k);
				}
		}
		group = [];
	};
	let prevRun = "";
	let prevEnd = -1;
	let skipTo = -1;
	for (const m of src.matchAll(RUN)) {
		const run = m[0];
		const at = m.index ?? 0;
		if (at < skipTo) continue;
		// Written apart, also indexed as written joined: a name (عبد الله, عبدالله), and Persian's verb prefix
		// and plural endings (می خوام, کتاب ها), which are written joined, apart or with a non-joiner.
		if (opts.parts && prevEnd === at - 1 && src[prevEnd] === " ") {
			if (ABD.test(prevRun) && /^[\u0627\u0671]\u0644/.test(run)) out.push(normalize(prevRun + run));
			else if (FA_PREFIX.test(prevRun) && ARABIC.test(run)) out.push(normalize(prevRun + run));
			else if (FA_SUFFIX.test(run) && ARABIC.test(prevRun) && !FA_PREFIX.test(prevRun))
				out.push(normalize(prevRun + run));
		}
		prevRun = run;
		prevEnd = at + run.length;
		// French, Italian, Catalan elision (l'eau, d'un, qu'il, dell'arte): the word after it stands alone.
		const next = src.charCodeAt(at + run.length);
		if (
			(next === 39 || next === 8217) &&
			ELISION.has(run.toLowerCase()) &&
			/\p{L}/u.test(src[at + run.length + 1] ?? "")
		) {
			flush();
			end = -1;
			// Indexed joined too (quil); a query takes the joined form for a short word (qu'il, not il).
			const after = /^[\p{L}\p{M}\p{N}]+/u.exec(src.slice(at + run.length + 1))?.[0] ?? "";
			// Kept with its apostrophe (qu'il, n'est): not the English nest.
			if (opts.parts) out.push(normalize(`${run}'${after}`));
			else if ([...after].length <= 3) {
				out.push(normalize(`${run}'${after}`));
				skipTo = at + run.length + 1 + after.length;
			}
			continue;
		}
		const sep = end >= 0 && at === end + 1 ? src.charCodeAt(end) : 0;
		// - . ' ’ _, the zero-width non-joiner inside a Persian word (می‌پذیرد, کتاب‌ها), the Catalan middle dot
		// (cancel·lació), and , : or / between digits (126,000, 19:30, 43/19).
		const digits =
			(sep === 44 || sep === 58 || sep === 47 || sep === 0x2013 || sep === 0x2044) &&
			/\p{N}$/u.test(group.at(-1) ?? "") &&
			/^\p{N}/u.test(run);
		const glued =
			sep === 45 ||
			sep === 46 ||
			sep === 39 ||
			sep === 8217 ||
			sep === 95 ||
			sep === 0x200c ||
			sep === 0xb7 ||
			digits;
		end = at + run.length;
		const cjk = !ascii && CJK.test(run);
		const seg = !ascii && !cjk && SEGMENTED.test(run);
		if (cjk || seg) flush();
		else {
			if (!glued) {
				flush();
				groupAt = at;
			}
			group.push(run);
			groupEnd = end;
			// A contraction or a figure typed whole (it's, don't, 1.7, 126,000): the word as written.
			const kept = !opts.parts && glued ? keptForm(src.slice(groupAt, end)) : null;
			if (kept) {
				const pieces = new Set(group.slice(0, -1).map(normalize));
				// The pieces, and the shorter form kept a piece ago (00:22 before 00:22:03).
				while (out.length && (pieces.has(out.at(-1) as string) || out.at(-1) === keptBefore)) out.pop();
				out.push(kept);
				keptBefore = kept;
				continue;
			}
			// A query word typed with a zero-width non-joiner (می‌خوام) is the word whole: found written so and
			// written joined (میخوام); typed with a space, its parts find it written so and with the joiner.
			if (!opts.parts && glued && (sep === 0x200c || sep === 0xb7 || group.some((g) => !keep(normalize(g))))) {
				// A query word like e-mail: the joined form stands for the pieces already given.
				const pieces = new Set(group.slice(0, -1).map(normalize));
				while (out.length && pieces.has(out.at(-1) as string)) out.pop();
				// A Persian ezafe after a non-joiner (خانه‌ی) is no part of the word: خانه.
				const ezafe = sep === 0x200c && /^[\u06cc\u064a]$/.test(run);
				out.push(normalize((ezafe ? group.slice(0, -1) : group).join("")));
				continue;
			}
		}
		if (cjk) {
			// Split the run into its CJK stretches (pairs) and the rest (ordinary words).
			let last = 0;
			for (const c of run.matchAll(CJK_RUN)) {
				const at = c.index ?? 0;
				if (at > last) word(run.slice(last, at), out, opts);
				if (opts.parts) pairs(foldKana(longVowel(c[0])), out);
				else {
					const st = cjkStem(c[0]);
					pairs(foldKana(st.stem), out);
					if (st.kanaAfter) opts.forms?.set(st.stem, { also: null, prefix: false, kanaAfter: true });
				}
				last = at + c[0].length;
			}
			if (last < run.length) word(run.slice(last), out, opts);
			continue;
		}
		if (seg) {
			// Only the Thai (Lao, Khmer, Burmese) stretches go to the segmenter: an English word run into
			// Thai text (ฉันใช้Pythonเขียน) is a word of its own.
			let last = 0;
			for (const c of run.matchAll(SEGMENTED_RUN)) {
				const at = c.index ?? 0;
				if (at > last) word(run.slice(last, at), out, opts);
				for (const w of segment(c[0])) word(w, out, opts);
				last = at + c[0].length;
			}
			if (last < run.length) word(run.slice(last), out, opts);
			continue;
		}
		word(run, out, opts);
	}
	flush();
	return out;
};

/**
 * A word joined by apostrophes (it's, don't, Türkiye'de) or a figure with its separators (1.7, 126,000, 19:30)
 * as written, normalized: a term of its own beside the joined form, so it's is not its and 1.7 is not 17.
 */
const keptForm = (raw: string): string | null => {
	if (/^[\p{L}\p{M}]+(?:['\u2019][\p{L}\p{M}]+)+$/u.test(raw)) return normalize(raw.replace(/\u2019/gu, "'"));
	if (/^\p{N}+(?:[.,:/\u2013\u2044]\p{N}+)+$/u.test(raw)) return normalize(raw.replace(/\u2044/gu, "/"));
	return null;
};

/** Words elided before an apostrophe in French, Italian and Catalan. */
const ELISION = new Set([
	"l",
	"d",
	"j",
	"m",
	"n",
	"s",
	"t",
	"c",
	"qu",
	"jusqu",
	"lorsqu",
	"puisqu",
	"quoiqu",
	"presqu",
	"dell",
	"all",
	"dall",
	"nell",
	"sull",
	"coll",
	"quell",
	"quest",
	"un",
]);

const UMLAUT = /[\u00e4\u00f6\u00fc\u00c4\u00d6\u00dc]/;
const UMLAUTS = /[\u00e4\u00f6\u00fc\u00c4\u00d6\u00dc]/g;
/** A word with ä, ö, ü written ae, oe, ue, normalized: German spells them both ways (Müller, Mueller). */
const umlautsSpelled = (run: string): string => normalize(run.replace(UMLAUTS, (c) => `${normalize(c)}e`));

/**
 * An invisible joiner dropped from a text before it is cut, but for the zero-width non-joiner after an
 * Arabic-script letter: in Persian it joins the parts of a word (می‌پذیرد), which is indexed whole and in
 * parts, so the word typed with a space (می پذیرد) finds it too.
 */
const keepZwnj = (j: string, at: number, s: string): string =>
	j === "\u200c" && ARABIC.test(s[at - 1] ?? "") ? j : "";

const word = (run: string, out: string[], opts: TokenizeOptions): void => {
	const whole = normalize(run);
	if (keep(whole)) out.push(whole);
	if (opts.forms && ARABIC.test(whole)) opts.forms.set(whole, formOf(run, whole));
	else if (opts.forms && HEBREW.test(whole)) {
		// Typed with letters joined before it (המחשב, ומחשב, וכשהמחשב, מהספר): also the word without them.
		const bare = hebrewQueryBare(whole);
		if (bare) opts.forms.set(whole, { also: bare, prefix: true, weak: true });
	} else if (opts.forms && UMLAUT.test(run)) opts.forms.set(whole, { also: umlautsSpelled(run), prefix: true });
	else if (opts.forms) {
		const t = toned(run);
		if (t) opts.forms.set(whole, { also: t, prefix: true, toned: true });
	}
	if (!opts.parts) return;
	const t = toned(run);
	if (t) out.push(t);
	if (UMLAUT.test(run)) {
		const spelled = umlautsSpelled(run);
		if (spelled !== whole) out.push(spelled);
	}
	// A checksum is one term, not pieces of words (zimt in zimt3e8a9c…).
	const ps = hashLike(whole) ? [run] : parts(run);
	if (ps.length > 1)
		for (const p of ps) {
			const t = normalize(p);
			if (keep(t) && t !== whole) out.push(t);
		}
	if (ARABIC.test(whole)) {
		const bare = ALLAH_FORMS.has(whole) ? ALLAH_NAME : bareOf(run);
		if (bare && bare !== whole) out.push(bare);
		// A word's other common spelling (شئ, شيئا are شيء; امرأة is the woman of المرأة).
		// Not شي itself: it is also a Persian and Pashto word (شی, "becomes"); typed شئ, a query finds شيء.
		const sp = (bare ?? whole) === "\u0634\u064a" ? undefined : AR_SPELLINGS.get(bare ?? whole);
		if (sp && sp !== whole) out.push(sp);
		// A name written joined (عبدالله, عبدالرحمن) is also indexed as written apart.
		const abd = /^(\u0639\u0628\u062f)(\u0627\u0644.{2,})$/u.exec(whole);
		if (abd) {
			out.push(abd[1] as string, abd[2] as string);
			const rest = arabicBare(abd[2] as string);
			if (rest) out.push(rest);
		}
	} else if (HEBREW.test(whole)) for (const b of hebrewBare(whole)) out.push(b);
};

/**
 * A Hebrew word without the letters joined before it (המחשב → מחשב, והבית → הבית, בית), when three
 * letters are left. Not מ (from): it starts too many words of their own (מחשב, מספר).
 */
const hebrewBare = (whole: string): string[] => {
	const out: string[] = [];
	// Three letters are left only after ה, ו, ב or ל (הבית, ובנק, לשנה): after ש or כ they are likelier the
	// word's own (שלום is not ש and לום, כלום not כ and לום).
	const left = (n: number): boolean => whole.length - n >= 4 || SHORT_PREFIX.test(whole[n - 1] ?? "");
	if (HE_PREFIX.test(whole) && whole.length >= 4 && left(1)) out.push(whole.slice(1));
	if (HE_PREFIX2.test(whole) && whole.length >= 5 && left(2)) out.push(whole.slice(2));
	return out;
};

/**
 * A Hebrew query word without the letters joined before it (ו ש כ ל ב ה, and מה, "from the"), one or
 * several, while three letters are left; null when it has none. Not מ alone: it starts too many words.
 */
const hebrewQueryBare = (whole: string): string | null => {
	let w = whole;
	// In the order Hebrew joins them: and or that (ו, ש), from the (מה), in, as or to (ב, כ, ל), that again
	// (כש, when), then the (ה).
	for (const set of HE_ORDER) {
		const n = set === "\u05de\u05d4" ? (w.startsWith(set) ? 2 : 0) : set.includes(w[0] ?? "") ? 1 : 0;
		// Three letters left only after ה, ו, ב or ל (המחשב, ובנק, לשנה); four after ש and כ (שלום, שמים).
		if (!n || w.length - n < (SHORT_PREFIX.test(w[n - 1] ?? "") ? 3 : 4)) continue;
		w = w.slice(n);
	}
	// A ו left in front after ב, כ or ל is the word's own (שלושים is not ש, ל and ושים).
	return w === whole || w.startsWith("\u05d5") ? null : w;
};

/** What follows the article of an Arabic word as cut (hamza marks kept), normalized; null without one. */
const afterArticle = (run: string): string | null => {
	const m = AR_ARTICLE.exec(run);
	return m ? normalize(run.slice(m[0].length)) : null;
};

/** An Arabic word as cut without its article, normalized; null when it has none. */
const bareOf = (run: string): string | null => {
	const bare = afterArticle(run);
	return bare !== null && bare.length >= 2 && !ALLAH.has(bare) ? bare : null;
};

/** A query word's form, from its spelling as cut. */
const formOf = (run: string, whole: string): WordForm => {
	// A prefix needs two letters after the article; أل at the start folds to ال, so ألم would stand for
	// every word with the article and a م.
	const rest = afterArticle(run);
	// The article and a hamza on alef (الإ, الأ): the start of الإنسان, الأمم, worth finding as typed.
	const art = AR_ARTICLE.exec(run);
	const hamza = art !== null && /^(?:[\u0622\u0623\u0625]|\u0627[\u0653-\u0655])/u.test(run.slice(art[0].length));
	const prefix = AR_HAMZA_LAM.test(run) ? whole.length >= 5 : (rest ?? whole).length >= 2 || hamza;
	// A bare form that is a particle (الإن → إن, المن → من) is not what was meant: the start of a longer word.
	const bare = ALLAH_FORMS.has(whole) ? ALLAH_NAME : bareOf(run);
	const b = bare !== null ? (AR_SPELLINGS.get(bare) ?? bare) : (AR_SPELLINGS.get(whole) ?? null);
	const also = b !== null && AR_PARTICLES.has(b) ? null : b;
	return {
		also,
		prefix,
		...(AR_HAMZA_LAM.test(run) ? { alWord: true as const } : {}),
		// Urdu's final ہ is its singular ending (مراسلہ, مراسلے, مراسلوں): the Arabic-letter rules join those.
		...(PERSIAN_LETTER.test(run) && !run.endsWith("\u06c1") ? { persian: true as const } : {}),
		...(art !== null && !hamza && [...run].length - art[0].length <= 1 ? { fragment: true as const } : {}),
	};
};

/** Letters Persian, Urdu or Pashto write and Arabic does not. */
const PERSIAN_LETTER =
	/[\u067e\u0686\u0698\u06a9\u06af\u06cc\u06c0\u06c1\u06be\u06d2\u06ba\u0679\u0688\u0691\u06ab\u06d0]/u;

/** Arabic particles and pronouns of two letters, folded: never the bare form of a word typed with ال. */
const AR_PARTICLES = new Set([
	"ان",
	"من",
	"في",
	"عن",
	"ما",
	"لا",
	"لم",
	"لن",
	"قد",
	"هو",
	"هي",
	"او",
	"ذا",
	"به",
	"له",
	"لك",
	"ثم",
	"كل",
	"مع",
	"اي",
	"يا",
	"ها",
]);

/**
 * An Arabic term without its article or prefix (المكتبة → مكتبة), or null. From the normalized term, so
 * it cannot tell أل from ال: a query's own forms (`WordForm`) are used first.
 */
export const arabicBare = (term: string): string | null => {
	if (!ARABIC.test(term)) return null;
	const bare = term.replace(AR_PREFIX, "");
	return bare !== term && bare.length >= 2 && !ALLAH.has(bare) ? bare : null;
};

/** Whether a term is from a script where typos are not tolerated (CJK pairs, segmented scripts). */
/**
 * One Chinese or Japanese character: indexed inside pairs, so it is looked up as the pairs that hold it.
 * Read by `endingMatters`, so stored by the files index: a change needs its `DOC_INDEX_VERSION` bumped.
 */
export const cjkChar = (term: string): boolean => [...term].length === 1 && CJK.test(term);

export const noTypos = (term: string): boolean => CJK.test(term) || SEGMENTED.test(term);

/** Whether a term is from Thai, Lao, Khmer or Burmese, which the segmenter cuts (compounds stay whole). */
export const segmented = (term: string): boolean => SEGMENTED.test(term);

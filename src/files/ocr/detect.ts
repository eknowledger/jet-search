/**
 * Which languages the vault's text is written in, roughly, from the words the files index holds: one look at
 * each word's letters. Only scripts are told apart (Arabic, Greek, Hebrew...), plus Persian and Ukrainian by
 * their own letters; Latin-script languages are not guessed. It suggests what OCR should read in the
 * Languages window; it decides nothing.
 */

const SCRIPTS: ReadonlyArray<[tag: string, re: RegExp]> = [
	["ar", /[؀-ۿݐ-ݿﭐ-﷿ﹰ-ﻼ]/u],
	["he", /[֐-׿]/u],
	["syr", /[܀-ݏ]/u],
	["el", /[Ͱ-Ͽἀ-῿]/u],
	["ru", /[Ѐ-ӿ]/u],
	["hi", /[ऀ-ॿ]/u],
	["bn", /[ঀ-৿]/u],
	["ta", /[஀-௿]/u],
	["ml", /[ഀ-ൿ]/u],
	["th", /[฀-๿]/u],
	["ja", /[぀-ヿ]/u],
	["ko", /[가-힯ᄀ-ᇿ]/u],
	["zh", /[一-鿿㐀-䶿]/u],
];
/** Letters only Persian (not Arabic) uses, and only Ukrainian (not Russian). */
const PERSIAN = /[پچژگ]/u;
const UKRAINIAN = /[іїєґ]/u;

/** Words sorting before this (Latin letters, digits, punctuation) are none of the scripts told apart. */
export const FIRST_SCRIPT_LETTER = "\u0370";

/** A script counts once this many different words are written in it. */
export const MIN_WORDS = 20;

export type FoundLang = { tag: string; words: number };

/** Words counted by script, one at a time (`langsOfWords` all at once). */
export class LanguageCount {
	private readonly n = new Map<string, number>();
	private fa = 0;
	private uk = 0;

	add(w: string): void {
		// Latin letters, digits and punctuation: most words of most vaults, skipped at once.
		if (w < FIRST_SCRIPT_LETTER) return;
		const s = SCRIPTS.find(([, re]) => re.test(w))?.[0];
		if (!s) return;
		this.n.set(s, (this.n.get(s) ?? 0) + 1);
		if (s === "ar" && PERSIAN.test(w)) this.fa++;
		if (s === "ru" && UKRAINIAN.test(w)) this.uk++;
	}

	/** The languages the words suggest, most words first (Latin-script languages are never listed). */
	languages(): FoundLang[] {
		const n = new Map(this.n);
		// Japanese is written with kanji too: its Chinese characters count for it once kana are there.
		if ((n.get("ja") ?? 0) >= MIN_WORDS && n.has("zh")) {
			n.set("ja", (n.get("ja") ?? 0) + (n.get("zh") ?? 0));
			n.delete("zh");
		}
		if (this.fa >= MIN_WORDS) n.set("fa", this.fa);
		if (this.uk >= MIN_WORDS) n.set("uk", this.uk);
		return [...n]
			.filter(([, v]) => v >= MIN_WORDS)
			.sort((a, b) => b[1] - a[1])
			.map(([tag, words]) => ({ tag, words }));
	}
}

/** The languages the words suggest, most words first (Latin-script languages are never listed). */
export const langsOfWords = (words: Iterable<string>): FoundLang[] => {
	const count = new LanguageCount();
	for (const w of words) count.add(w);
	return count.languages();
};

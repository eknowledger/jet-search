/**
 * Arabic-script text as some PDFs give it, put right before it is indexed:
 * - The lam-alef ligature mapped backwards (the font's table says alef then lam): "الأمم" comes out as
 *   "األمم", "الإنسان" as "اإلنسان". Alef, then an alef, then lam never starts an Arabic word, so at a word's
 *   start (after و ف ب ك) it is turned back. The same swap inside a word cannot be told from a real word
 *   ("سالم"), so it is left.
 * - Kashida (tatweel) stretched with spaces in it ("الإنســ ـ ـ ـــ ـان"): the word is joined again.
 * - A page in the order it looks on screen (each line's letters reversed): letters that only ever end a
 *   word (ة ى ے ں ۀ) start its words instead. Such a page is turned to reading order, line by line.
 */
import { toLogical } from "../../ocr/bidi";

const ARABIC = /[\u0600-\u06ff]/u;
/** Alef, an alef form, lam, at a word's start (after one or two of و ف ب ك): a lam-alef read backwards. */
const LAM_ALEF_BACK = /(^|[^\p{L}\p{M}])([\u0648\u0641\u0628\u0643]{0,2})\u0627([\u0627\u0623\u0625\u0622])\u0644/gu;
/** A kashida run with spaces in it, between two letters of a word. */
const KASHIDA_GAP = /(\p{L}\p{M}*)(?:\u0640[\u0640 \t]*\u0640|\u0640+ )(?=\u0640*\p{L})/gu;
/** Letters that end a word and never start one. */
const FINAL_ONLY = /[\u0629\u0649\u06d2\u06ba\u06c0]/u;
const WORD = /[\u0600-\u06ff]{2,}/gu;

/** Whether the page's Arabic-script words read backwards: more of them start with a word-final letter than end with one. */
export const looksReversed = (text: string): boolean => {
	let starts = 0;
	let ends = 0;
	for (const w of text.match(WORD) ?? []) {
		if (FINAL_ONLY.test(w[0] as string)) starts++;
		if (FINAL_ONLY.test(w[w.length - 1] as string)) ends++;
	}
	return starts >= 3 && starts > 2 * ends;
};

export const repairArabic = (text: string): string => {
	if (!ARABIC.test(text)) return text;
	let t = text;
	if (looksReversed(t)) t = t.split("\n").map(toLogical).join("\n");
	return t.replace(KASHIDA_GAP, "$1").replace(LAM_ALEF_BACK, "$1$2\u0627\u0644$3");
};

/** A character a text layer gives for a glyph it could not map: replacement, private use, a control. */
// eslint-disable-next-line no-control-regex -- C0 controls are what this looks for
const BAD = /[\ufffd\ue000-\uf8ff\u0000-\u0008\u000b\u000c\u000e-\u001f\u{f0000}-\u{10ffff}]/u;

/**
 * A garbled page's text with its broken words left out (a word with a glyph that could not be mapped
 * would index as the fragments around it). Null when too little is left to be worth indexing: OCR reads
 * the page instead.
 */
export const keepReadable = (text: string): string | null => {
	let all = 0;
	let bad = 0;
	const kept = text
		.split("\n")
		.map((line) =>
			line
				.split(/[ \t]+/u)
				.filter((w) => {
					if (!w) return false;
					all++;
					if (!BAD.test(w)) return true;
					bad++;
					return false;
				})
				.join(" "),
		)
		.join("\n");
	return all === 0 || bad / all > 0.3 ? null : kept;
};

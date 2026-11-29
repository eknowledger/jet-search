/**
 * Indic text as some PDFs give it, put right before it is indexed: a vowel sign drawn ahead of its consonant (Devanagari ि,
 * Bengali ে, Malayalam െ ൈ, Tamil ை…) written in the order it is drawn, so "बिना" comes out as "िबना". A word never starts
 * with a vowel sign, so one there is always moved after its consonant (with the consonants joined to it by a virama).
 * Inside a word the drawn order cannot be told from a real word ("किवता" is a word), so it is moved only when the page is
 * in drawn order all through: enough of its words start with such a sign.
 */

/** Vowel signs drawn ahead of their consonant. */
const PRE = "\\u093f\\u09bf\\u09c7\\u09c8\\u0a3f\\u0abf\\u0b47\\u0b48\\u0bc6-\\u0bc8\\u0d46-\\u0d48\\u0dd9-\\u0ddb";
const CONS =
	"[\\u0915-\\u0939\\u0958-\\u095f\\u0978-\\u097f\\u0995-\\u09b9\\u09dc-\\u09df\\u0a15-\\u0a39\\u0a59-\\u0a5e\\u0a95-\\u0ab9\\u0b15-\\u0b39\\u0b5c-\\u0b5f\\u0b95-\\u0bb9\\u0d15-\\u0d3a\\u0d9a-\\u0dc6]";
const NUKTA = "[\\u093c\\u09bc\\u0a3c\\u0abc\\u0b3c]?";
/** Viramas that join consonants into one cluster (Tamil's does not: its consonants stay apart). */
const VIRAMA = "[\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0d4d\\u0dca]\\u200d?";
const CLUSTER = `${CONS}${NUKTA}(?:${VIRAMA}${CONS}${NUKTA})*`;

const ANY_PRE = new RegExp(`[${PRE}]`, "u");
/** A sign at a word's start, before its consonant. */
const AT_START = new RegExp(`(^|[^\\p{L}\\p{M}])([${PRE}])(${CLUSTER})`, "gu");
/** A sign anywhere, before its consonant. */
const ANYWHERE = new RegExp(`()([${PRE}])(${CLUSTER})`, "gu");
/** A sign after a letter or sign: where it stands in reading order. */
const INSIDE = new RegExp(`[\\p{L}\\p{M}][${PRE}]`, "gu");

/** Whether the page is in drawn order: at least 3 of its signs, and a tenth of them, start a word. */
const drawnOrder = (text: string): boolean => {
	const starts = text.match(AT_START)?.length ?? 0;
	if (starts < 3) return false;
	const inside = text.match(INSIDE)?.length ?? 0;
	return starts >= 0.1 * (starts + inside);
};

export const repairIndic = (text: string): string => {
	if (!ANY_PRE.test(text)) return text;
	const re = drawnOrder(text) ? ANYWHERE : AT_START;
	const out = text.replace(re, "$1$3$2");
	// a two-part vowel (Malayalam ോ, Bengali ো) is now its two halves in order: composed again
	return out === text ? text : out.normalize("NFC");
};

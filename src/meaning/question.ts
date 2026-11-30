/**
 * Whether a search reads like a question: it starts with a question word (English or Arabic) or ends with
 * "?" (or the Arabic "؟"), has at least 3 words, and no quoted phrase or filter piece (those ask for words). Pure.
 */
/** Arabic question words a question starts with (هل، ماذا، كيف…); "من" is "from" too, so not one. */
const AR_STARTS = new Set(["هل", "ماذا", "لماذا", "كيف", "متى", "اين", "كم", "ما"]);
/** The alef with hamza or madda as a bare alef, as a search folds it (أين is اين). */
const bareAlef = (w: string): string => w.replace(/[\u0622\u0623\u0625]/gu, "\u0627");

const STARTS = new Set([
	"how",
	"why",
	"what",
	"when",
	"where",
	"who",
	"which",
	"does",
	"did",
	"can",
	"should",
	"is",
	"are",
	"was",
	"were",
	"do",
]);

/** The words of a search with letters in them, or null when it asks for words: a quoted phrase or a filter piece. */
const plainWords = (t: string): string[] | null => {
	// A filter piece is `#tag`, `@scope` or `key:value` with a key of letters: "10:30" and "https://…" are words.
	if (!t || t.includes('"') || /(^|\s)([#@]\S|[\p{L}_-]+:(?!\/\/)\S)/u.test(t)) return null;
	return t.split(/\s+/u).filter((w) => /\p{L}/u.test(w));
};

export const isQuestion = (text: string): boolean => {
	const t = text.trim();
	const words = plainWords(t);
	if (!words || words.length < 3) return false;
	// The question word only: "what's" and "what’s" are "what"; "Will Smith" is a name.
	const first = /^\p{L}+/u.exec((words[0] ?? "").toLowerCase())?.[0] ?? "";
	return /[?\u061f]$/u.test(t) || STARTS.has(first) || AR_STARTS.has(bareAlef(first));
};

/** How many words make a long search (long searches by meaning, an opt-in). */
export const LONG_WORDS = 6;

/** A long search: 6 words or more, no quoted phrase or filter piece (a sentence pasted from a note). Pure. */
export const isLongSearch = (text: string): boolean => (plainWords(text.trim())?.length ?? 0) >= LONG_WORDS;

/** The words a meaning row's excerpt looks for: the question's, without the small ones. */
const SMALL = new Set([
	...STARTS,
	"whom",
	"whose",
	"could",
	"would",
	"will",
	"has",
	"have",
	"had",
	"a",
	"an",
	"the",
	"of",
	"to",
	"in",
	"on",
	"for",
	"and",
	"or",
	"we",
	"i",
	"you",
	"it",
	"my",
	"our",
	"me",
	"us",
	"with",
	"about",
	"from",
	"at",
	"by",
	"this",
	"that",
	"be",
	"there",
	"they",
	"them",
	"if",
	"so",
]);
export const contentWords = (text: string): string[] =>
	text
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((w) => w.length > 2 && !SMALL.has(w));

/**
 * Words a question carries no matter what it asks: question words, articles, pronouns, the small
 * verbs. With them in, the words route asks every page for "what", "did" and "the" and ranks pages
 * that happen to hold them.
 */
export const STOP_WORDS: ReadonlySet<string> = new Set(
	(
		"the of and a an in to is was were be been being by for on as with that at from it its this these those " +
		"which are or his her their has had have not but also who whom whose what when where how why did does do " +
		"many much can could would should will shall may might must they them there about into than then so if " +
		"we you i my our me us your he she him any some " +
		// Arabic: question words, prepositions, pronouns, the small verbs (alef forms bare, as compared).
		"هل ما ماذا لماذا كيف متى اين كم من في على عن الى هو هي هم هذا هذه ذلك تلك التي الذي الذين و او ثم ان لا لم لن قد كان كانت مع بين عند"
	).split(" "),
);

/**
 * The words a search looks for: a question loses its stop words (and its "?" or "؟"); anything else
 * is left as it is. A question made only of stop words is left as it is too.
 */
export const wordsFor = (text: string): string => {
	if (!isQuestion(text)) return text;
	const kept = text
		.trim()
		.replace(/[?\u061f]+$/u, "")
		.split(/\s+/u)
		.filter((w) => {
			const bare = w
				.toLowerCase()
				.replace(/[’']s$/u, "")
				.replace(/^\p{P}+|\p{P}+$/gu, "");
			return bare && !STOP_WORDS.has(bareAlef(bare));
		});
	return kept.length ? kept.join(" ") : text;
};

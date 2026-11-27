/**
 * When files are searched by meaning, and what the words route looks for when a search is a question.
 * The rule is the notes' one: a question (a question word first or "?" last, 3 words or more, no quote
 * or filter) or, when long searches go by meaning, 6 words or more. Pure.
 */
import { isLongSearch, isQuestion } from "../../meaning/question";

/** Whether this search goes by meaning too (`long`: the "long searches by meaning" opt-in). */
export const meaningWanted = (text: string, long: boolean): boolean => isQuestion(text) || (long && isLongSearch(text));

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
		"we you i my our me us your he she him any some"
	).split(" "),
);

/**
 * The words route's text for a search: a question loses its stop words (and its "?"); anything else
 * is left as it is. A question made only of stop words is left as it is too.
 */
export const wordsFor = (text: string): string => {
	if (!isQuestion(text)) return text;
	const kept = text
		.trim()
		.replace(/\?+$/u, "")
		.split(/\s+/u)
		.filter((w) => {
			const bare = w
				.toLowerCase()
				.replace(/[’']s$/u, "")
				.replace(/^\p{P}+|\p{P}+$/gu, "");
			return bare && !STOP_WORDS.has(bare);
		});
	return kept.length ? kept.join(" ") : text;
};

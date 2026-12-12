/**
 * When files are searched by meaning, and what the words route looks for when a search is a question.
 * The rule is the notes' one: a question (a question word first or "?" last, 3 words or more, no quote
 * or filter) or, when long searches go by meaning, 6 words or more. Pure.
 */
import { isLongSearch, isQuestion } from "../../meaning/question";

/** Whether this search goes by meaning too (`long`: the "long searches by meaning" opt-in). */
export const meaningWanted = (text: string, long: boolean): boolean => isQuestion(text) || (long && isLongSearch(text));

export { STOP_WORDS, wordsFor } from "../../meaning/question";

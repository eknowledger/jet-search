/**
 * Light stemmers: a word loses the longest of a list of endings that ends it and leaves enough letters,
 * once. Used where no Snowball algorithm exists; each language lists its endings and their guards.
 */

/** An ending, the letters that must stay before it, and (if given) the letters one of which must precede it. */
export type Ending = readonly [ending: string, keep: number, after?: string];

/**
 * The light stemmer of a list of endings: the longest ending that ends the word, leaves `keep` letters
 * (code units) and follows one of its `after` letters goes; else the next longest that does; else none.
 * The endings are grouped by their last letter, so a word tests only those that can end it. Words in
 * `whole` stay as they are (an ending that is the word's own, where the guards cannot tell).
 */
export const lightStemmer = (
	endings: readonly Ending[],
	whole: ReadonlySet<string> = new Set(),
): ((word: string) => string) => {
	const byLast = new Map<number, Ending[]>();
	for (const e of [...endings].sort((a, b) => b[0].length - a[0].length)) {
		const c = e[0].charCodeAt(e[0].length - 1);
		const list = byLast.get(c);
		if (list) list.push(e);
		else byLast.set(c, [e]);
	}
	return (word) => {
		const list = byLast.get(word.charCodeAt(word.length - 1));
		if (list === undefined || whole.has(word)) return word;
		for (const [ending, keep, after] of list) {
			const k = word.length - ending.length;
			if (k < keep || !word.endsWith(ending)) continue;
			if (after !== undefined && !after.includes(word.charAt(k - 1))) continue;
			return word.slice(0, k);
		}
		return word;
	};
};

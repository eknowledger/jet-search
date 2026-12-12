import { hebrewAbbreviations, tokenize, type WordForm } from "./analyzer";

/**
 * A query as the engine takes it (simplified): the words to find (the
 * last one also as a prefix while typing), words that must not be there, and quoted phrases. Filters
 * and scopes arrive later; until then `key:value` and `#tag` contribute their value as a word.
 */
export type Query = {
	words: string[];
	excluded: string[];
	/**
	 * An excluded piece the analyzer cuts into several terms (`-北京大学`, `-covid-19`): a note goes only
	 * when it has every one of them, not any.
	 */
	groups?: string[][];
	phrases: string[];
	lastIsPrefix: boolean;
	/** What the spelling of the Arabic words says (whether each had the article), when there are any. */
	forms?: Map<string, WordForm>;
};

export const parseQuery = (text: string): Query => {
	const phrases: string[] = [];
	const words: string[] = [];
	const excluded: string[] = [];
	const groups: string[][] = [];
	const forms = new Map<string, WordForm>();
	// In order: a quoted phrase's words are words as they are (`"git push --force"`);
	// outside quotes `-word` excludes, and `#tag` / `key:value` give their value.
	// A " inside a Hebrew abbreviation (דו"ח) is part of the word, not a quote.
	for (const m of hebrewAbbreviations(text).matchAll(/"([^"]*)"?|[^\s"]+/gu)) {
		if (m[1] !== undefined) {
			const p = m[1].trim();
			if (p) phrases.push(p);
			words.push(...tokenize(p, { forms }));
			continue;
		}
		let piece = m[0];
		const minus = piece.startsWith("-") && piece.length > 1;
		if (minus) piece = piece.slice(1);
		// `-status:draft` excludes the value, not every note with the word "status".
		piece = piece.replace(/^#/, "").replace(/^(?!\p{N}+:\p{N})[\p{L}\p{N}_-]+:(?=.)/u, "");
		const terms = tokenize(piece, { forms });
		if (!minus) words.push(...terms);
		else if (terms.length === 1) excluded.push(...terms);
		else if (terms.length > 1) groups.push([...new Set(terms)]);
	}
	let unique = [...new Set(words)];
	// Typing "مجلس ال": the article alone, or with a letter, is a word not begun yet: the others are searched.
	const end = unique.at(-1);
	if (unique.length > 1 && end !== undefined && !/\s$/.test(text) && forms.get(end)?.fragment)
		unique = unique.slice(0, -1);
	const last = unique.at(-1);
	const typing =
		!/\s$/.test(text) && !text.trim().endsWith('"') && !(text.split(/\s+/u).at(-1) ?? "").startsWith("-");
	const lf = last === undefined ? undefined : forms.get(last);
	if (typing && last !== undefined && lf) {
		// Typing the article and a letter alone (الع): the words that begin so, not the scrap ال‌ع itself.
		if (lf.fragment && unique.length === 1) forms.set(last, { ...lf, prefix: true });
		// Typing العد: its two letters bare (عد) count little beside the words that begin so (العدالة).
		else if (lf.also && [...lf.also].length < 3) forms.set(last, { ...lf, faint: true });
	}
	return {
		words: unique,
		excluded: [...new Set(excluded)],
		...(groups.length ? { groups } : {}),
		phrases,
		// The last word is being typed only when it is a word to find, not a minus word (tarte -pommes).
		lastIsPrefix:
			!/\s$/.test(text) &&
			!text.trim().endsWith('"') &&
			!(text.split(/\s+/u).at(-1) ?? "").startsWith("-") &&
			(last === undefined || forms.get(last)?.prefix !== false),
		...(forms.size ? { forms } : {}),
	};
};

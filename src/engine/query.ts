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
	/** Either-or chips: each holds when a note has any of its choices (see `withEither`). */
	either?: Either;
};

/**
 * One choice of an either-or chip, as the engine takes it: words that must all be there (a word, several words, or
 * a quoted phrase's words; `phrases` then being what the caller checks the text for), and the notes it is kept to
 * (`set`: its place in the query options' sets). A choice holds for a note with all its words among its notes; one
 * without words holds for each of its notes.
 */
export type EitherChoice = { words: readonly number[]; phrases?: readonly string[]; set?: number };

/**
 * The chips of a query. The first `lead` words are there only as choices; the words after them are the words
 * to find, as in a search without chips. A word typed in the box and in a chip is a word to find, and the
 * chip's choice points at it.
 */
export type Either = { lead: number; chips: ReadonlyArray<ReadonlyArray<EitherChoice>> };

/**
 * A chip's choice as the window gives it: words as typed (`invoice`, `"floor tiles"`, `kitchen "grey grout"`), and
 * the notes it is kept to, by their place among the sets (a filter's, or the notes of a choice's filters and scopes).
 */
export type ChoiceIn = { text?: string; set?: number };

/** The most words the chips of one query may bring, and the most choices: each is a bit of a 32-bit mask. */
export const EITHER_MAX = 32;

/**
 * The phrases a choice's text quotes, closed quotes only, as `parseQuery` trims them; a " inside a Hebrew
 * abbreviation (דו"ח) is part of the word, as `parseQuery` reads it.
 */
const quoted = (text: string): string[] => {
	const out: string[] = [];
	if (!text.includes('"')) return out;
	for (const m of hebrewAbbreviations(text).matchAll(/"([^"]*)"/gu)) {
		const p = (m[1] ?? "").trim();
		if (p) out.push(p);
	}
	return out;
};

/**
 * The query with its either-or chips. Their words go before the typed ones, so the word being typed stays the
 * last one (the only one read as the start of longer words); with nothing typed, no word is.
 */
export const withEither = (q: Query, chips: ReadonlyArray<ReadonlyArray<ChoiceIn>>): Query => {
	if (!chips.length) return q;
	const lead: string[] = [];
	const forms = new Map(q.forms ?? []);
	const out: EitherChoice[][] = [];
	const at = (w: string): number => {
		const typed = q.words.indexOf(w);
		if (typed >= 0) return -1 - typed;
		const i = lead.indexOf(w);
		if (i >= 0) return i;
		lead.push(w);
		return lead.length - 1;
	};
	let choices = 0;
	for (const chip of chips) {
		const these: EitherChoice[] = [];
		for (const c of chip) {
			if (choices >= EITHER_MAX) break;
			// As typed whole: a choice is never the start of a longer word.
			const text = c.text;
			const p = text === undefined ? null : parseQuery(`${text} `);
			if (!p?.words.length || text === undefined) {
				if (c.set === undefined) continue;
				these.push({ words: [], set: c.set });
				choices++;
				continue;
			}
			// Each word counts once: a word typed, or brought by a choice before, takes no new place.
			if (lead.length + p.words.filter((w) => !q.words.includes(w) && !lead.includes(w)).length > EITHER_MAX)
				continue;
			for (const [k, v] of p.forms ?? []) forms.set(k, v);
			const words = p.words.map(at);
			// A quoted phrase in a choice: the caller keeps the notes whose text holds it.
			const phrases = quoted(text);
			these.push({
				words,
				...(phrases.length ? { phrases } : {}),
				...(c.set === undefined ? {} : { set: c.set }),
			});
			choices++;
		}
		if (these.length) out.push(these);
	}
	if (!out.length) return q;
	// Indices of typed words were kept negative until the lead was known.
	const fix = (i: number): number => (i < 0 ? lead.length - 1 - i : i);
	const chipsOut = out.map((chip) => chip.map((c) => (c.words.length ? { ...c, words: c.words.map(fix) } : c)));
	return {
		...q,
		words: [...lead, ...q.words],
		lastIsPrefix: q.lastIsPrefix && q.words.length > 0,
		...(forms.size ? { forms } : {}),
		either: { lead: lead.length, chips: chipsOut },
	};
};

/**
 * The word still being typed at the end of `text`, which a longer word may start (`lava` while `lavar` may come);
 * none once the last word is done (a space, a closing quote) or is a minus word.
 */
export const typingWord = (text: string): string | undefined => {
	const q = parseQuery(text);
	return q.lastIsPrefix ? q.words.at(-1) : undefined;
};

/**
 * The query with its chips as they travel (a choice's words as typed, and the paths of the notes it is kept to),
 * and those paths as the engine's sets.
 */
export const withEitherPaths = (
	q: Query,
	either: ReadonlyArray<ReadonlyArray<{ text?: string; paths?: readonly string[] }>> | undefined,
): { q: Query; sets: Array<readonly string[]> } => {
	if (!either?.length) return { q, sets: [] };
	const sets: Array<readonly string[]> = [];
	const chips = either.map((chip) =>
		chip.map((c): ChoiceIn => {
			if (!c.paths) return { text: c.text };
			sets.push(c.paths);
			return { ...(c.text === undefined ? {} : { text: c.text }), set: sets.length - 1 };
		}),
	);
	return { q: withEither(q, chips), sets };
};

/** What a note can match: each word to find, and each chip once. */
export const slotCount = (q: Query): number =>
	q.either ? q.words.length - q.either.lead + q.either.chips.length : q.words.length;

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

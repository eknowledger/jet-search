/**
 * The search box's text cut into words and brackets, pure. Quotes come first: `"…"` is one word, spaces and
 * brackets inside it included, and a quote never closed runs to the end. Brackets are then split off a word's
 * edges (`(#home` is `(` and `#home`, `cobalt)` is `cobalt` and `)`), but a bracket pair inside a word stays in it
 * (`f(x)`). Whitespace splits the rest. A link (`links:[[A note]]`) and a bracketed filter (`[status: in
 * progress]`) are one word too, so the spaces in them never cut them, and so is what Obsidian's own operators and a
 * regex take (`line:(tomatoes compost)`, `/(a b)/`): Jet hands those to Obsidian's search as typed.
 */

/** A word (as typed, quotes included) or a bracket, and where it is in the text. */
export type Raw = { t: "word" | "open" | "close"; from: number; to: number };

const QUOTE = 34;
const OPEN = 40;
const CLOSE = 41;
const SQUARE = 91;
const MINUS = 45;
const SLASH = 47;

/** Whitespace as `\s` has it. */
export const isSpace = (c: number): boolean =>
	c === 32 ||
	(c >= 9 && c <= 13) ||
	c === 0xa0 ||
	c === 0x1680 ||
	(c >= 0x2000 && c <= 0x200a) ||
	c === 0x2028 ||
	c === 0x2029 ||
	c === 0x202f ||
	c === 0x205f ||
	c === 0x3000 ||
	c === 0xfeff;

const hebrewLetter = (c: number): boolean => c >= 0x5d0 && c <= 0x5ea;
const hebrewPoint = (c: number): boolean => c >= 0x591 && c <= 0x5c7;

/** A `[key:value]` filter, from its `[`. */
const BRACKETED = /\[[^\]:\s][^\]:]*:[^\]]*\]/y;

/** The keys of Obsidian Search's own operators. */
const OPERATOR_KEYS = ["line", "section", "block", "task", "task-todo", "task-done", "match-case", "ignore-case"];
/** Obsidian Search's own operators, which Jet does not answer: `line:`, `section:`, `block:`, `task:` and its forms. */
export const CORE_OPERATOR = `-?(?:${OPERATOR_KEYS.join("|")}):`;
/** The characters an operator can start with: its minus, or its key's first letter. */
const OPERATOR_FIRST = new Set([MINUS, ...OPERATOR_KEYS.map((k) => k.charCodeAt(0))]);
/** A regex as Obsidian's Search reads one: `/…/`, its first character neither a space nor a slash. */
export const CORE_REGEX = "\\/[^/\\s][^/]*\\/";
const OPERATOR_BRACKET = new RegExp(`${CORE_OPERATOR}\\(`, "uy");
const REGEX_AT = new RegExp(CORE_REGEX, "uy");

/**
 * Where a `"` at `j`, in a word that starts at `from`, ends its phrase: past its closing quote, or at the end when
 * none closes it. -1 for a mark between two Hebrew letters (דו"ח), which is part of the word.
 */
const phraseEnd = (text: string, j: number, from: number): number => {
	const before = j > from ? text.charCodeAt(j - 1) : 0;
	if ((hebrewLetter(before) || hebrewPoint(before)) && hebrewLetter(text.charCodeAt(j + 1))) return -1;
	const end = text.indexOf('"', j + 1);
	return end < 0 ? text.length : end + 1;
};

/**
 * What Obsidian's search takes, when the word at `i` starts with it: a regex, or an operator's bracket to its
 * matching `)`, quotes in it taken whole. Where it ends, and how many of its brackets are still open there (never
 * closed: it runs to the end, as a quote does). Null when the word starts with neither.
 */
const coreSpan = (text: string, i: number): readonly [end: number, open: number] | null => {
	// Most words start with neither: their first character rules both patterns out.
	const first = text.charCodeAt(i);
	if (first === SLASH) {
		REGEX_AT.lastIndex = i;
		return REGEX_AT.test(text) ? [REGEX_AT.lastIndex, 0] : null;
	}
	if (!OPERATOR_FIRST.has(first)) return null;
	OPERATOR_BRACKET.lastIndex = i;
	if (!OPERATOR_BRACKET.test(text)) return null;
	const n = text.length;
	let depth = 1;
	let j = OPERATOR_BRACKET.lastIndex;
	while (j < n && depth) {
		const c = text.charCodeAt(j);
		if (c === QUOTE) {
			const end = phraseEnd(text, j, i);
			if (end >= 0) {
				j = end;
				continue;
			}
		} else if (c === OPEN) depth++;
		else if (c === CLOSE) depth--;
		j++;
	}
	return [j, depth];
};

/** How many `)` a word that starts with an operator's bracket (`line:(a b`) needs to close it; 0 for any other. */
export const coreOpen = (word: string): number => coreSpan(word, 0)?.[1] ?? 0;

/**
 * Where the word starting at `i` ends: at whitespace, or at a `)` that closes no `(` of its own (`f(x)` is one
 * word, `#b)` is `#b` and `)`). Quotes, a link's `[[…]]`, and a `[key:value]` or what Obsidian's search takes at
 * its start, are taken whole.
 */
const wordEnd = (text: string, i: number): number => {
	const n = text.length;
	let depth = 0;
	let j = coreSpan(text, i)?.[0] ?? i;
	while (j < n) {
		const c = text.charCodeAt(j);
		if (isSpace(c)) break;
		if (c === QUOTE) {
			const end = phraseEnd(text, j, i);
			if (end >= 0) {
				j = end;
				continue;
			}
		} else if (c === SQUARE) {
			const double = text.charCodeAt(j + 1) === SQUARE;
			const end = double ? text.indexOf("]]", j + 2) : -1;
			if (end >= 0) {
				j = end + 2;
				continue;
			}
			if (!double && j === i) {
				BRACKETED.lastIndex = j;
				if (BRACKETED.test(text)) {
					j = BRACKETED.lastIndex;
					continue;
				}
			}
		} else if (c === OPEN) depth++;
		else if (c === CLOSE) {
			if (depth === 0) break;
			depth--;
		}
		j++;
	}
	return j;
};

export const tokenize = (text: string): Raw[] => {
	const out: Raw[] = [];
	const n = text.length;
	let i = 0;
	while (i < n) {
		const c = text.charCodeAt(i);
		if (isSpace(c)) i++;
		else if (c === OPEN || c === CLOSE) {
			out.push({ t: c === OPEN ? "open" : "close", from: i, to: i + 1 });
			i++;
		} else {
			const j = wordEnd(text, i);
			out.push({ t: "word", from: i, to: j });
			i = j;
		}
	}
	return out;
};

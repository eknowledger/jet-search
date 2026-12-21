/**
 * The search box's text cut into words and brackets, pure. Quotes come first: `"…"` is one word, spaces and
 * brackets inside it included, and a quote never closed runs to the end. Brackets are then split off a word's
 * edges (`(#home` is `(` and `#home`, `cobalt)` is `cobalt` and `)`), but a bracket pair inside a word stays in it
 * (`f(x)`). Whitespace splits the rest. A link (`links:[[A note]]`) and a bracketed filter (`[status: in
 * progress]`) are one word too, so the spaces in them never cut them.
 */

/** A word (as typed, quotes included) or a bracket, and where it is in the text. */
export type Raw = { t: "word" | "open" | "close"; from: number; to: number };

const QUOTE = 34;
const OPEN = 40;
const CLOSE = 41;
const SQUARE = 91;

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

/**
 * Where the word starting at `i` ends: at whitespace, or at a `)` that closes no `(` of its own (`f(x)` is one
 * word, `#b)` is `#b` and `)`). Quotes, a link's `[[…]]` and a `[key:value]` at its start are taken whole.
 */
const wordEnd = (text: string, i: number): number => {
	const n = text.length;
	let depth = 0;
	let j = i;
	while (j < n) {
		const c = text.charCodeAt(j);
		if (isSpace(c)) break;
		if (c === QUOTE) {
			// דו"ח: a quote mark between two Hebrew letters is part of the word.
			const before = j > i ? text.charCodeAt(j - 1) : 0;
			if (!((hebrewLetter(before) || hebrewPoint(before)) && hebrewLetter(text.charCodeAt(j + 1)))) {
				const end = text.indexOf('"', j + 1);
				j = end < 0 ? n : end + 1;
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

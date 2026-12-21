/**
 * The search box's text cut into words and brackets, pure. Quotes come first: `"…"` is one word, spaces and
 * brackets inside it included, and a quote never closed runs to the end. Brackets are then split off a word's
 * edges (`(#home` is `(` and `#home`, `cobalt)` is `cobalt` and `)`), but a bracket inside a word stays in it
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

/** Where the run of text starting at `i` (a word with any brackets on its edges) ends. */
const chunkEnd = (text: string, i: number): number => {
	const n = text.length;
	let j = i;
	// Only brackets so far: a `[` here starts the word itself.
	let start = true;
	while (j < n) {
		const c = text.charCodeAt(j);
		if (isSpace(c)) break;
		if (c === QUOTE) {
			// דו"ח: a quote mark between two Hebrew letters is part of the word.
			const before = j > i ? text.charCodeAt(j - 1) : 0;
			if (!((hebrewLetter(before) || hebrewPoint(before)) && hebrewLetter(text.charCodeAt(j + 1)))) {
				const end = text.indexOf('"', j + 1);
				j = end < 0 ? n : end + 1;
				start = false;
				continue;
			}
		} else if (c === SQUARE) {
			if (text.charCodeAt(j + 1) === SQUARE) {
				const end = text.indexOf("]]", j + 2);
				if (end >= 0) {
					j = end + 2;
					start = false;
					continue;
				}
			} else if (start) {
				BRACKETED.lastIndex = j;
				if (BRACKETED.test(text)) {
					j = BRACKETED.lastIndex;
					start = false;
					continue;
				}
			}
		}
		if (c !== OPEN) start = false;
		j++;
	}
	return j;
};

/** Where the word in `text[a, b)` ends once the `)` that close no `(` of its own are taken off its end. */
const wordEnd = (text: string, a: number, b: number): number => {
	let depth = 0;
	// The first of the `)` at the end that close nothing in the word.
	let tail = b;
	for (let k = a; k < b; k++) {
		const c = text.charCodeAt(k);
		if (c === QUOTE) {
			const end = text.indexOf('"', k + 1);
			if (end < 0 || end >= b) return b;
			k = end;
			tail = b;
			continue;
		}
		if (c === OPEN) depth++;
		else if (c === CLOSE && depth > 0) depth--;
		else if (c === CLOSE) {
			if (tail === b) tail = k;
			continue;
		}
		tail = b;
	}
	return tail;
};

export const tokenize = (text: string): Raw[] => {
	const out: Raw[] = [];
	const n = text.length;
	let i = 0;
	while (i < n) {
		if (isSpace(text.charCodeAt(i))) {
			i++;
			continue;
		}
		const j = chunkEnd(text, i);
		let a = i;
		while (a < j && text.charCodeAt(a) === OPEN) {
			out.push({ t: "open", from: a, to: a + 1 });
			a++;
		}
		const b = a < j ? wordEnd(text, a, j) : j;
		if (a < b) out.push({ t: "word", from: a, to: b });
		for (let k = b; k < j; k++) out.push({ t: "close", from: k, to: k + 1 });
		i = j;
	}
	return out;
};

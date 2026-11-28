/**
 * Right-to-left OCR lines in reading order. PP-OCR's recognisers read a line image left to right, so an
 * Arabic, Persian or Hebrew line comes out as it looks on screen: its letters in reverse. Indexed as is,
 * no word of it can be found. Here such a line is turned around; numbers and Latin words inside it keep
 * their own left-to-right order, a vowel mark stays on its letter, and brackets are mirrored back.
 * Tesseract already gives reading order and does not go through this.
 */

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/gu;
/** A left-to-right run: Latin letters and digits (also Arabic-Indic digits), with . , : / - inside a number. */
const LTR_RUN =
	/[0-9A-Za-z\u00c0-\u024f\u0660-\u0669\u06f0-\u06f9]+(?:[.,:/-][0-9A-Za-z\u00c0-\u024f\u0660-\u0669\u06f0-\u06f9]+)*/gu;
const MARK = /\p{M}/u;
const MIRROR: Readonly<Record<string, string>> = {
	"(": ")",
	")": "(",
	"[": "]",
	"]": "[",
	"{": "}",
	"}": "{",
	"<": ">",
	">": "<",
	"«": "»",
	"»": "«",
};

/** A line written right to left: at least two right-to-left letters, and at least 30% of its letters. */
export const isRtlLine = (line: string): boolean => {
	const n = line.match(RTL)?.length ?? 0;
	return n >= 2 && n >= 0.3 * line.replace(/\s/gu, "").length;
};

/** One line from the order on screen to reading order (a left-to-right line is returned as it is). */
export const toLogical = (line: string): string => {
	if (!isRtlLine(line)) return line;
	// Each letter with the marks printed after it stays one piece.
	const parts: string[] = [];
	for (const ch of line) {
		if (MARK.test(ch) && parts.length) parts[parts.length - 1] += ch;
		else parts.push(ch);
	}
	const turned = parts
		.reverse()
		.map((p) => MIRROR[p] ?? p)
		.join("");
	return turned.replace(LTR_RUN, (run) => [...run].reverse().join(""));
};

/** Every line of a text in reading order. */
export const textToLogical = (text: string): string => text.split("\n").map(toLogical).join("\n");

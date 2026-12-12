import { type FileUnit, type ReadContext, ReadError, type ReadFlag } from "../types";

/**
 * Text without pages cut into units a search can point at: windows of about 400 words that overlap by a
 * quarter (so words near a cut are together in one unit), at most 3,000 characters each (text without
 * spaces), each labelled with its lines. Keeps the reader's limits and deadline. Pure.
 */
export const WINDOW_WORDS = 400;
export const WINDOW_CHARS = 3000;
/** A reader's meta unit text (group labels, frame names), at most. */
export const META_CHARS = 4096;

const isSpace = (c: number): boolean =>
	c === 32 || c === 10 || c === 9 || c === 13 || c === 12 || c === 0xa0 || c === 0x3000;

/** Where the next window starts and ends, from `from`: [end, next start]. */
const cut = (text: string, from: number, words: number, chars: number): [number, number] => {
	let i = from;
	let n = 0;
	let resume = -1;
	/** Where whole words end, so neither the character cap nor the next start cuts a word in two. */
	const ends: number[] = [];
	const step = Math.floor((words * 3) / 4);
	const limit = Math.min(text.length, from + chars);
	while (i < limit) {
		while (i < limit && isSpace(text.charCodeAt(i))) i++;
		if (i >= limit) break;
		while (i < limit && !isSpace(text.charCodeAt(i))) i++;
		if (i < text.length && !isSpace(text.charCodeAt(i))) {
			// The cap fell inside a word: end at the last whole word when there is one.
			const last = ends[ends.length - 1];
			if (last !== undefined) i = last;
			break;
		}
		ends.push(i);
		n++;
		if (n === step) resume = i;
		if (n >= words) break;
	}
	if (resume > i) resume = -1;
	// A cut inside a word at the character cap (a run with no space): not inside a surrogate pair.
	if (i < text.length && i > from) {
		const c = text.charCodeAt(i - 1);
		if (c >= 0xd800 && c <= 0xdbff) i--;
	}
	if (i >= text.length) return [text.length, text.length];
	if (resume < 0 || resume <= from) {
		// Fewer words than a step (long words, or text without spaces): three quarters in, after a whole word.
		const target = from + Math.max(1, Math.floor(((i - from) * 3) / 4));
		let at = -1;
		for (const e of ends) if (e <= target && e > from) at = e;
		resume = at > from ? at : target;
	}
	const r = text.charCodeAt(resume - 1);
	if (r >= 0xd800 && r <= 0xdbff) resume--;
	return [i, Math.max(from + 1, resume)];
};

export type WindowOptions = { words?: number; chars?: number; label?: (fromLine: number, toLine: number) => string };

/** The text's windows as units numbered from 1, within the context's limits; `flags` gets "truncated" when cut short. */
export const windowUnits = (
	text: string,
	ctx: ReadContext,
	flags: ReadFlag[],
	opts: WindowOptions = {},
): FileUnit[] => {
	const words = opts.words ?? WINDOW_WORDS;
	const chars = opts.chars ?? WINDOW_CHARS;
	const label = opts.label ?? ((a, b) => (a === b ? `line ${a}` : `lines ${a}–${b}`));
	const units: FileUnit[] = [];
	let at = 0;
	let out = 0;
	// Line numbers: where each line break is, found once; a position's line by binary search.
	const breaks: number[] = [];
	for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) breaks.push(i);
	const lineOf = (i: number): number => {
		let lo = 0;
		let hi = breaks.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if ((breaks[mid] as number) < i) lo = mid + 1;
			else hi = mid;
		}
		return lo + 1;
	};
	while (at < text.length) {
		while (at < text.length && isSpace(text.charCodeAt(at))) at++;
		if (at >= text.length) break;
		if (performance.now() > ctx.deadline) {
			if (!units.length) throw new ReadError("timeout");
			flags.push("truncated");
			break;
		}
		if (units.length >= ctx.limits.maxUnits) {
			flags.push("truncated");
			break;
		}
		const [end, next] = cut(text, at, words, chars);
		let piece = text.slice(at, end);
		if (out + piece.length > ctx.limits.maxOutputChars) {
			piece = piece.slice(0, Math.max(0, ctx.limits.maxOutputChars - out));
			if (piece)
				units.push({
					n: units.length + 1,
					label: label(lineOf(at), lineOf(at + Math.max(0, piece.length - 1))),
					text: piece,
				});
			flags.push("truncated");
			break;
		}
		const unit: FileUnit = {
			n: units.length + 1,
			label: label(lineOf(at), lineOf(Math.max(at, end - 1))),
			text: piece,
		};
		units.push(unit);
		out += piece.length;
		if (ctx.onUnit?.(unit) === false) {
			flags.push("truncated");
			break;
		}
		if (end >= text.length) break;
		at = next;
	}
	return units;
};

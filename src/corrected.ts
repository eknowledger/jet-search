import { tokenize } from "./engine/analyzer";
import type { Fix } from "./engine/jet-engine";
import type { EitherChip } from "./filters/either";

/**
 * A search whose words were searched as others (a word that found nothing, tried with another first letter:
 * `bitchen` as kitchen): the line the list says it with, and the text as the names are matched again. Pure.
 */

/** A stretch of the "Searched for" line: `fix` when it is a word searched for in place of the one typed. */
export type SearchedPart = { text: string; fix?: true };

/** What a search corrected: its text as typed, and what each word that found nothing was searched as. */
export type Corrected = { text: string; fixes: readonly Fix[] };

/** The line names this many corrections of one word, then the rest as a count. */
const LINE_NAMES = 2;
/** The names are matched again this many ways at most (one correction of each corrected word a way). */
const NAME_WAYS = 8;

/** "kitten, mitten and 1 more": up to `max` named, most notes first, then the rest as a count. */
export const namedFixes = (to: readonly string[], max: number): SearchedPart[] => {
	const named = to.slice(0, max);
	const rest = to.length - named.length;
	const out: SearchedPart[] = [];
	named.forEach((w, i) => {
		if (i > 0) out.push({ text: i === named.length - 1 && !rest ? " and " : ", " });
		out.push({ text: w, fix: true });
	});
	if (rest) out.push({ text: ` and ${rest} more` });
	return out;
};

/** A letter or a figure: where a typed word is in a piece of the text (`#bitchen`, `"bitchen`). */
const WORD_RUN = /[\p{L}\p{M}\p{N}]+/u;

/**
 * The pieces of `text` (spaces kept), the corrected words marked with their correction: a piece of one word
 * keeps what is around it (`#bitchen`), a piece of several is cut into its words. The words corrected but not
 * typed in `text` (a chip's choice) are returned apart, in the query's order.
 */
const pieces = (text: string, fixes: readonly Fix[]): { parts: Array<{ text: string; fix?: Fix }>; apart: Fix[] } => {
	const byWord = new Map(fixes.map((f) => [f.word, f] as const));
	const used = new Set<string>();
	const parts: Array<{ text: string; fix?: Fix }> = [];
	for (const piece of text.split(/(\s+)/u)) {
		if (!piece) continue;
		// Spaces, and a word left out (-word), stay as typed.
		const words = /^\s|^-/u.test(piece) ? [] : tokenize(piece);
		const hit = words.map((w) => byWord.get(w));
		for (const f of hit) if (f) used.add(f.word);
		if (!hit.some(Boolean)) parts.push({ text: piece });
		else if (words.length === 1) parts.push({ text: piece, fix: hit[0] });
		else
			words.forEach((w, i) => {
				if (i) parts.push({ text: " " });
				const f = hit[i];
				parts.push(f ? { text: w, fix: f } : { text: w });
			});
	}
	return { parts, apart: fixes.filter((f) => !used.has(f.word)) };
};

/**
 * The line: what the search was for, the text as typed with each corrected word as what it was searched as
 * (`bitchen tiles` → **kitchen** tiles; several: **kitten**, **mitten** and 1 more). A chip's corrected
 * choice goes first.
 */
export const searchedFor = (text: string, fixes: readonly Fix[]): SearchedPart[] => {
	const out: SearchedPart[] = [];
	const { parts, apart } = pieces(text.trim(), fixes);
	const add = (p: SearchedPart): void => {
		const last = out.at(-1);
		// Stretches of the same kind run together (**kitchen tiles**, both corrected).
		if (last && !!last.fix === !!p.fix) last.text += p.text;
		else out.push({ ...p });
	};
	const word = (f: Fix): void => {
		for (const p of namedFixes(f.to, LINE_NAMES)) add(p);
	};
	for (const f of apart) {
		if (out.length) add({ text: " " });
		word(f);
	}
	for (const [i, p] of parts.entries()) {
		if (i === 0 && out.length) add({ text: " " });
		if (!p.fix) {
			// A space between two corrected words is part of them (**kitchen tiles**).
			const between = /^\s+$/u.test(p.text) && out.at(-1)?.fix && parts[i + 1]?.fix;
			add(between ? { text: p.text, fix: true } : { text: p.text });
			continue;
		}
		// The piece around the word (#, a quote) as typed, the corrections in its place.
		const m = WORD_RUN.exec(p.text);
		const [before, after] = m ? [p.text.slice(0, m.index), p.text.slice(m.index + m[0].length)] : ["", ""];
		if (before) add({ text: before });
		word(p.fix);
		if (after) add({ text: after });
	}
	return out;
};

/**
 * The line for a list whose rows hold the corrections `held`: the corrections no row holds are left out, and a
 * word none of whose corrections a row holds reads as typed. Null when the rows hold none.
 */
export const heldLine = (c: Corrected, held: ReadonlySet<string>): SearchedPart[] | null => {
	const fixes = c.fixes
		.map((f) => ({ word: f.word, to: f.to.filter((t) => held.has(t)) }))
		.filter((f) => f.to.length);
	return fixes.length ? searchedFor(c.text, fixes) : null;
};

/** The text as the names are matched again, as `correctedWays` makes it (the texts alone). */
export const correctedTexts = (text: string, fixes: readonly Fix[], ways = NAME_WAYS): string[] =>
	correctedWays(text, fixes, ways).map((w) => w.text);

/**
 * The text as the names are matched again: each corrected word replaced by one of what it was searched as,
 * the corrections in the most notes first, as many ways as `ways` allows (each corrected word once at least),
 * each with the corrections it holds (`to`).
 */
export const correctedWays = (
	text: string,
	fixes: readonly Fix[],
	ways = NAME_WAYS,
): Array<{ text: string; to: string[] }> => {
	const { parts } = pieces(text, fixes);
	const words = [...new Set(parts.flatMap((p) => (p.fix ? [p.fix] : [])))];
	if (!words.length) return [];
	// How many corrections of each word: one each, then one more to each in turn while the ways allow.
	const take = words.map(() => 1);
	for (let grew = true; grew;) {
		grew = false;
		for (const [i, f] of words.entries()) {
			const n = take[i] as number;
			const product = take.reduce((a, b) => a * b, 1);
			if (n === f.to.length || (product / n) * (n + 1) > ways) continue;
			take[i] = n + 1;
			grew = true;
		}
	}
	let choices: Array<Map<string, string>> = [new Map<string, string>()];
	for (const [i, f] of words.entries())
		choices = choices.flatMap((m) =>
			f.to.slice(0, take[i]).map((t) => new Map<string, string>([...m, [f.word, t]])),
		);
	return choices.map((m) => ({
		text: parts
			.map((p) => (p.fix ? p.text.replace(WORD_RUN, () => m.get(p.fix?.word ?? "") ?? "") : p.text))
			.join(""),
		to: [...new Set(m.values())],
	}));
};

/**
 * An either-or chip with each corrected choice word as its correction in the most notes (for the names), and
 * those corrections (`to`).
 */
export const correctedChip = (chip: EitherChip, fixes: readonly Fix[]): { chip: EitherChip; to: string[] } => {
	const to: string[] = [];
	const choices = chip.choices.map((c) => {
		const words = "text" in c ? c.text : "all" in c ? c.words : undefined;
		if (!words) return c;
		const way = correctedWays(words, fixes, 1)[0];
		if (!way) return c;
		to.push(...way.to);
		return "text" in c ? { ...c, text: way.text } : { ...c, words: way.text };
	});
	return { chip: { ...chip, choices }, to };
};

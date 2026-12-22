/**
 * A date in the box, read over its words, pure: the longest run of them that is a date (`dates.ts` says which
 * are), or a miss. The grammar is closed: after a date's key a value that does not read is never searched as
 * words. A near miss (`past 2024`, `until 2024`, `older than 3 months`) offers the form that reads.
 */
import { MONTH_WORDS, monthOf, readWhen, readWords, type When, whenWords } from "../filters/dates";

/** The most words a date takes: `between 14 Jan 2025 and 3 Mar 2026`. */
export const MAX_WORDS = 8;

/** A reading: how many words it took, what it reads as, and the longest shorter reading before it. */
export type DateRead = { ok: true; n: number; when: When; shorter?: { n: number; when: When } };
/** A miss: the words it covers, and, for a near miss, the words its fix replaces and what it writes. */
export type DateMiss = { ok: false; n: number; fix?: { n: number; text: string } };

/** Words that bound a date: one more word after them is part of a miss. */
const BOUNDS = new Set([
	"before",
	"after",
	"over",
	"since",
	"past",
	"between",
	"up",
	"from",
	"until",
	"till",
	"older",
	"newer",
	"in",
]);

/** The words a date is made of, and the near misses' words: a word that starts one may still become a date. */
const VOCAB = [
	...BOUNDS,
	...MONTH_WORDS,
	"–",
	"to",
	"than",
	"and",
	"ago",
	"a",
	"an",
	"today",
	"yesterday",
	"this",
	"last",
	"day",
	"days",
	"week",
	"weeks",
	"wk",
	"wks",
	"month",
	"months",
	"mo",
	"mos",
	"year",
	"years",
	"yr",
	"yrs",
];

/** Whether the word may still become part of a date as it is typed (`3`, `mon`, `befo`). */
export const datey = (word: string): boolean => {
	const w = word.toLowerCase();
	return /^[<>]?\d[\d.,-]*[a-z]*$/u.test(w) || VOCAB.some((v) => v.startsWith(w));
};

/** Only a value whose first word starts so, or names a month (`jan`, `>jan`), is read past its first word. */
const SEVERAL =
	/^(?:[<>]?\d|\.\.|[<>]?(?:today|yesterday|this|last)|past|before|after|between|over|since|up|an?$|[<>](?:past|an?$))/u;

/** Of the words after the first `skip`, the longest run that reads once `make` writes it; with how many it took. */
const longest = (
	words: readonly string[],
	skip: number,
	make: (rest: string) => string,
	ok: (w: When) => boolean,
): { n: number; text: string } | null => {
	for (let k = Math.min(words.length - skip, MAX_WORDS); k >= 1; k--) {
		const rest = words.slice(skip, skip + k).join(" ");
		const w = readWhen(make(rest));
		if (w && ok(w)) return { n: skip + k, text: make(rest) };
	}
	return null;
};

const isMark = (w: When): boolean => w.t === "at";

/** The near miss the words start with, and its fix; null when they are none. */
const nearMiss = (words: readonly string[]): { n: number; text: string } | null => {
	const lead = words[0]?.toLowerCase();
	const than = words[1]?.toLowerCase() === "than";
	switch (lead) {
		case "past":
			return longest(
				words,
				1,
				(r) => `after ${r}`,
				(w) => w.t === "after",
			);
		case "from":
			return longest(
				words,
				1,
				(r) => `since ${r}`,
				() => true,
			);
		case "until":
		case "till":
			return longest(
				words,
				1,
				(r) => `up to ${r}`,
				() => true,
			);
		case "older":
			return than
				? longest(
						words,
						2,
						(r) => `over ${r} ago`,
						(w) => w.t === "older",
					)
				: null;
		case "newer":
			return than
				? longest(
						words,
						2,
						(r) => `past ${r}`,
						(w) => w.t === "back",
					)
				: null;
		case "in":
			return longest(words, 1, (r) => r, isMark);
		default:
			return null;
	}
};

/** How many words a miss covers: a word that bounds a date takes the next one (and `up to`, `older than` theirs). */
const missWords = (words: readonly string[]): number => {
	const lead = words[0]?.toLowerCase() ?? "";
	if (!BOUNDS.has(lead)) return 1;
	const second = words[1]?.toLowerCase();
	if (lead === "between" && (words[2]?.toLowerCase() === "and" || words[2] === ",")) return Math.min(words.length, 4);
	const joined = (lead === "up" && second === "to") || ((lead === "older" || lead === "newer") && second === "than");
	return Math.min(words.length, joined ? 3 : 2);
};

/**
 * A date value over `words` (the first is what follows the key: `edited:last` → `last`), at most the words a
 * date can take. Always a reading or a miss: the caller has seen a date's key.
 */
export const readDateWords = (words: readonly string[]): DateRead | DateMiss => {
	const first = words[0]?.toLowerCase() ?? "";
	const bare = first.startsWith("<") || first.startsWith(">") ? first.slice(1) : first;
	const several = SEVERAL.test(first) || monthOf(bare) !== undefined;
	const most = several ? Math.min(words.length, MAX_WORDS) : Math.min(words.length, 1);
	// Each word is lowered and split once; its first `k` are then read as the value they make.
	const all: string[] = [];
	let best: DateRead | null = null;
	for (let k = 1; k <= most; k++) {
		all.push(...whenWords(words[k - 1] ?? ""));
		const when = readWords(all);
		if (!when) continue;
		best = best ? { ok: true, n: k, when, shorter: { n: best.n, when: best.when } } : { ok: true, n: k, when };
	}
	if (best) return best;
	const near = words.length ? nearMiss(words) : null;
	if (near) return { ok: false, n: near.n, fix: near };
	return { ok: false, n: Math.max(1, missWords(words)) };
};

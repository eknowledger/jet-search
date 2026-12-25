/**
 * The value of a `created:` or `edited:` filter, pure: read from what was typed (`5w`, `3 months`, `last week`,
 * `2026-03`, `2026-01..2026-03`, `between 2026-01 and 2026-03`, `before 3 months`, and what a chip says:
 * `over 3 months ago`, `past week`, `since Jan 2026`, `Jan – Mar 2026`, `before 14 Mar 2026`) and as said aloud (`5 weeks ago`), written back as one word
 * (`5w`, `last-week`, `2026-01..2026-03`, `<3m`), said in plain words, and worked out into the times it keeps
 * for a given now and first day of the week; and the month form a value being typed begins (`s` → *since Jan
 * 2026*). Words like *today* are kept as words and worked out again on every search. Local time, by calendar
 * day, so a change of clocks moves nothing.
 */

export type Unit = "d" | "w" | "m" | "y";
export type Period =
	| "today"
	| "yesterday"
	| "this-week"
	| "last-week"
	| "this-month"
	| "last-month"
	| "this-year"
	| "last-year";
/** A stretch of days: a day, a month or a year by its digits (month and day from 1), or a calendar period. */
export type Mark = { y: number; m?: number; d?: number } | { p: Period };
/** A time back from now: since the start of the same day that many units ago. */
export type Back = { n: number; unit: Unit };
export type When =
	| { t: "back"; back: Back }
	| { t: "at"; mark: Mark }
	/** Both ends included; an end left open is null (never both). */
	| { t: "range"; from: Mark | null; to: Mark | null }
	| { t: "before"; mark: Mark }
	| { t: "after"; mark: Mark }
	/** Older than a time back: last dated before it. */
	| { t: "older"; back: Back };

/** The times a value keeps: from `lo` (included) to `hi` (left out); an open end is infinite. */
export type Span = { lo: number; hi: number };

/** Where the time comes from: now, and the first day of the week (0 Sunday … 6 Saturday). Injected for tests. */
export type Clock = { now(): number; weekStart(): number };

const UNITS: Record<string, Unit> = {
	d: "d",
	day: "d",
	days: "d",
	w: "w",
	wk: "w",
	wks: "w",
	week: "w",
	weeks: "w",
	m: "m",
	mo: "m",
	mos: "m",
	month: "m",
	months: "m",
	y: "y",
	yr: "y",
	yrs: "y",
	year: "y",
	years: "y",
};
const PERIODS = new Set<string>([
	"today",
	"yesterday",
	"this-week",
	"last-week",
	"this-month",
	"last-month",
	"this-year",
	"last-year",
]);
/**
 * The months by name, in the language chips are said in. A chip says the first three letters (`Jan`); both
 * those and the whole name read back, any case. Saying and reading share this list, so they never disagree.
 */
const MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];
const MONTHS = MONTH_NAMES.map((n) => n.slice(0, 3));
const MONTH_OF: ReadonlyMap<string, number> = new Map(
	MONTH_NAMES.flatMap((n, i) => [
		[n.toLowerCase(), i + 1],
		[n.slice(0, 3).toLowerCase(), i + 1],
	]),
);

/** The month a word in lower case names, short or long (`mar`, `march` → 3), or undefined. */
export const monthOf = (word: string): number | undefined => MONTH_OF.get(word);

/** The months' whole names in lower case: what a word being typed may start. */
export const MONTH_WORDS: readonly string[] = MONTH_NAMES.map((n) => n.toLowerCase());

// ── Reading ────────────────────────────────────────

/** `5w`, `5 weeks`, `a week`, `last 5 weeks`, `past 5 weeks`, `past week` (one); null for anything else. */
const backOf = (w: readonly string[]): Back | null => {
	// One unit back, as a chip says it; `last week` is the calendar week.
	if (w.length === 2 && w[0] === "past" && /^[a-z]+$/u.test(w[1] ?? "")) {
		const u = UNITS[w[1] ?? ""];
		return u ? { n: 1, unit: u } : null;
	}
	const t = w[0] === "last" || w[0] === "past" ? w.slice(1) : w;
	// `a week`, `past a month`: one unit back.
	if (w[0] !== "last" && t.length === 2 && (t[0] === "a" || t[0] === "an")) {
		const u = UNITS[t[1] ?? ""];
		return u ? { n: 1, unit: u } : null;
	}
	let num: string | undefined;
	let unit: string | undefined;
	if (t.length === 1) [, num, unit] = /^(\d{1,4})([a-z]+)$/u.exec(t[0] ?? "") ?? [];
	// Spaced, four digits are a year (`2026 year review` is 2026 and a word), never a count.
	else if (t.length === 2 && /^\d{1,3}$/u.test(t[0] ?? "")) [num, unit] = t;
	const u = unit === undefined ? undefined : UNITS[unit];
	const n = Number(num);
	// A time back of nothing keeps nothing: it stays text.
	return u && n > 0 ? { n, unit: u } : null;
};

/** The days in a month (`m` from 1). */
const daysIn = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** A year by its four digits, from 1000 on, or null. */
const yearOf = (s: string): number | null => (/^\d{4}$/u.test(s) && Number(s) >= 1000 ? Number(s) : null);

/** A month by name in year `y`, a day before it or not (`mar`, `14 mar`), as a chip says it; null if not one. */
const named = (w: readonly string[], y: number): Mark | null => {
	const m = monthOf(w.at(-1) ?? "");
	if (m === undefined || w.length > 2) return null;
	if (w.length === 1) return { y, m };
	const d = /^\d{1,2}$/u.test(w[0] ?? "") ? Number(w[0]) : 0;
	return d >= 1 && d <= daysIn(y, m) ? { y, m, d } : null;
};

/**
 * `2026-03-14`, `2026-03`, `2026`, as a chip says them (`14 Mar 2026`, `Mar 2026`), `today`, `last week`,
 * `last-week`; null for anything else.
 */
const markOf = (w: readonly string[]): Mark | null => {
	// A month by name ends on its year; `2026 03` is not a month.
	if (w.length === 2 || w.length === 3) {
		const y = yearOf(w.at(-1) ?? "");
		if (y !== null) return named(w.slice(0, -1), y);
	}
	// Else only a period is two words (`this week`).
	if (w.length === 2) return w[0] === "this" || w[0] === "last" ? markOf([`${w[0]}-${w[1]}`]) : null;
	if (w.length !== 1) return null;
	const s = w[0] ?? "";
	if (PERIODS.has(s)) return { p: s as Period };
	const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/u.exec(s);
	const y = m ? yearOf(m[1] ?? "") : null;
	if (!m || y === null) return null;
	if (m[2] === undefined) return { y };
	const mo = Number(m[2]);
	if (mo < 1 || mo > 12) return null;
	if (m[3] === undefined) return { y, m: mo };
	const d = Number(m[3]);
	return d >= 1 && d <= daysIn(y, mo) ? { y, m: mo, d } : null;
};

/** Where a mark starts, as a number to order absolute marks by (periods are null: they move with now). */
const order = (k: Mark): number | null => ("p" in k ? null : k.y * 10_000 + (k.m ?? 1) * 100 + (k.d ?? 1));

const range = (a: Mark | null, b: Mark | null): When | null => {
	if (!a && !b) return null;
	// Written backwards: read in date order.
	const oa = a && order(a);
	const ob = b && order(b);
	if (oa != null && ob != null && oa > ob) return { t: "range", from: b, to: a };
	return { t: "range", from: a, to: b };
};

/** A range as a chip says it (`Jan – Mar 2026`): a first end with no year, a month or a day, takes the last's. */
const dashed = (a: readonly string[], b: readonly string[]): When | null => {
	const to = markOf(b);
	if (!to) return null;
	const from = markOf(a) ?? ("p" in to ? null : named(a, to.y));
	return from ? range(from, to) : null;
};

/** A word that bounds a value: `before`, `<`, `over`, `after`, `>`, `since`, `up to`. */
type Bound = "before" | "<" | "over" | "after" | ">" | "since" | "up-to";

/**
 * A time back after a word that bounds it, as a chip says it too: `3 months`, `3 months ago`, `a month ago`.
 * `ago` is optional after a word, never after `<` or `>` (a kept search writes `<3m`, and a word `ago` typed
 * after it stays a word), and needed after `up to` (`up to 3 months` could be either side of it).
 */
const boundBack = (bound: Bound, w: readonly string[]): Back | null => {
	const ago = w.at(-1) === "ago";
	if (ago && (bound === "<" || bound === ">")) return null;
	if (bound === "up-to" && !ago) return null;
	return backOf(ago ? w.slice(0, -1) : w);
};

/** A mark or a time back after a word that bounds it; `over` a mark is before it (`over 2025`). */
const bounded = (bound: Bound, w: readonly string[]): When | null => {
	const back = boundBack(bound, w);
	// After a time back is the time back itself; before it is older than it.
	if (back)
		return bound === "after" || bound === ">" || bound === "since" ? { t: "back", back } : { t: "older", back };
	const mark = markOf(w);
	if (!mark) return null;
	switch (bound) {
		case "before":
		case "<":
		case "over":
			return { t: "before", mark };
		case "after":
		case ">":
			return { t: "after", mark };
		// The day named is kept, as `2026-01..` keeps it.
		case "since":
			return range(mark, null);
		default:
			return range(null, mark);
	}
};

/** A value's words as they are read: lower case, a comma a word of its own, no empty word. */
export const whenWords = (value: string): string[] =>
	value
		.toLowerCase()
		.replace(/,/gu, " , ")
		.split(/\s+/u)
		.filter((x) => x !== "");

/** A whole value as typed, any case, or null when it is not a date (it stays text). */
export const readWhen = (value: string): When | null => readWords(whenWords(value));

/** A value's words (`whenWords`), or null when they are not a date. */
export const readWords = (w: readonly string[]): When | null => {
	const [first = "", ...rest] = w;
	if (first === "between") {
		const at = rest.findIndex((x) => x === "and" || x === ",");
		if (at < 0) return null;
		const a = markOf(rest.slice(0, at));
		const b = markOf(rest.slice(at + 1));
		return a && b ? range(a, b) : null;
	}
	if (w.includes(",")) return null;
	const dash = w.indexOf("–");
	if (dash >= 0) return dashed(w.slice(0, dash), w.slice(dash + 1));
	if (first === "before" || first === "after" || first === "over" || first === "since") return bounded(first, rest);
	if (first === "up") return rest[0] === "to" ? bounded("up-to", rest.slice(1)) : null;
	if (first.startsWith("<") || first.startsWith(">"))
		return first.length > 1 ? bounded(first.startsWith(">") ? ">" : "<", [first.slice(1), ...rest]) : null;
	if (w.length === 1 && first.includes("..")) {
		const parts = first.split("..");
		if (parts.length !== 2) return null;
		const [a = "", b = ""] = parts;
		const from = a ? markOf([a]) : null;
		const to = b ? markOf([b]) : null;
		if ((a && !from) || (b && !to)) return null;
		return range(from, to);
	}
	// `5 weeks ago`, as said aloud: the time back itself, so `ago` is never left over as a word to search.
	const back = backOf(w.length > 1 && w.at(-1) === "ago" ? w.slice(0, -1) : w);
	if (back) return { t: "back", back };
	const mark = markOf(w);
	return mark ? { t: "at", mark } : null;
};

// ── Writing back ────────────────────────────────────

const pad = (n: number): string => String(n).padStart(2, "0");
const markText = (k: Mark): string =>
	"p" in k ? k.p : `${k.y}${k.m === undefined ? "" : `-${pad(k.m)}`}${k.d === undefined ? "" : `-${pad(k.d)}`}`;
const backText = (b: Back): string => `${b.n}${b.unit}`;

/** The value as one word, as a chip writes it back (`5w`, `last-week`, `2026-01..2026-03`, `<3m`). */
export const whenText = (w: When): string => {
	switch (w.t) {
		case "back":
			return backText(w.back);
		case "at":
			return markText(w.mark);
		case "range":
			return `${w.from ? markText(w.from) : ""}..${w.to ? markText(w.to) : ""}`;
		case "before":
			return `<${markText(w.mark)}`;
		case "after":
			return `>${markText(w.mark)}`;
		case "older":
			return `<${backText(w.back)}`;
	}
};

// ── Working out ─────────────────────────────────────

/** Local midnight of a calendar day; the month and day may run over (day 0 is the last of the month before). */
const midnight = (y: number, m: number, d: number): number => {
	const t = new Date(2000, 0, 1);
	t.setFullYear(y, m, d);
	t.setHours(0, 0, 0, 0);
	return t.getTime();
};

/** Since when a time back keeps: the start of the same calendar day that many units ago (a month-end clamped). */
const backStart = (b: Back, now: number): number => {
	const t = new Date(now);
	const y = t.getFullYear();
	const m = t.getMonth();
	const d = t.getDate();
	if (b.unit === "d") return midnight(y, m, d - b.n);
	if (b.unit === "w") return midnight(y, m, d - 7 * b.n);
	const [ty, tm] = b.unit === "m" ? [y, m - b.n] : [y - b.n, m];
	// 31 Mar back a month is 28 Feb, not 3 Mar.
	const last = new Date(midnight(ty, tm + 1, 0)).getDate();
	return midnight(ty, tm, Math.min(d, last));
};

const markSpan = (k: Mark, now: number, weekStart: number): Span => {
	if (!("p" in k)) {
		if (k.m === undefined) return { lo: midnight(k.y, 0, 1), hi: midnight(k.y + 1, 0, 1) };
		if (k.d === undefined) return { lo: midnight(k.y, k.m - 1, 1), hi: midnight(k.y, k.m, 1) };
		return { lo: midnight(k.y, k.m - 1, k.d), hi: midnight(k.y, k.m - 1, k.d + 1) };
	}
	const t = new Date(now);
	const y = t.getFullYear();
	const m = t.getMonth();
	const d = t.getDate();
	const week = d - ((t.getDay() - weekStart + 7) % 7);
	switch (k.p) {
		case "today":
			return { lo: midnight(y, m, d), hi: midnight(y, m, d + 1) };
		case "yesterday":
			return { lo: midnight(y, m, d - 1), hi: midnight(y, m, d) };
		case "this-week":
			return { lo: midnight(y, m, week), hi: midnight(y, m, week + 7) };
		case "last-week":
			return { lo: midnight(y, m, week - 7), hi: midnight(y, m, week) };
		case "this-month":
			return { lo: midnight(y, m, 1), hi: midnight(y, m + 1, 1) };
		case "last-month":
			return { lo: midnight(y, m - 1, 1), hi: midnight(y, m, 1) };
		case "this-year":
			return { lo: midnight(y, 0, 1), hi: midnight(y + 1, 0, 1) };
		case "last-year":
			return { lo: midnight(y - 1, 0, 1), hi: midnight(y, 0, 1) };
	}
};

/** The local day `now` is in: every span is made of whole days, so it holds until this day ends. */
export const dayOf = (now: number): Span => markSpan({ p: "today" }, now, 0);

/** The times a value keeps now: worked out once per search, so a note is two comparisons. */
export const spanOf = (w: When, now: number, weekStart: number): Span => {
	switch (w.t) {
		case "back":
			return { lo: backStart(w.back, now), hi: Infinity };
		case "older":
			return { lo: -Infinity, hi: backStart(w.back, now) };
		case "at":
			return markSpan(w.mark, now, weekStart);
		case "before":
			return { lo: -Infinity, hi: markSpan(w.mark, now, weekStart).lo };
		case "after":
			return { lo: markSpan(w.mark, now, weekStart).hi, hi: Infinity };
		case "range": {
			const a = w.from ? markSpan(w.from, now, weekStart) : null;
			const b = w.to ? markSpan(w.to, now, weekStart) : null;
			// Periods are put in date order here, as dates are when read.
			if (a && b) return { lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) };
			return { lo: a ? a.lo : -Infinity, hi: b ? b.hi : Infinity };
		}
	}
};

// ── Saying ──────────────────────────────────────────

const UNIT_WORDS: Record<Unit, string> = { d: "day", w: "week", m: "month", y: "year" };

/** A mark in words; `year: false` leaves the year out (the other end of a range says it). */
const markWords = (k: Mark, year = true): string => {
	if ("p" in k) return k.p.replace("-", " ");
	const y = year ? ` ${k.y}` : "";
	if (k.m === undefined) return String(k.y);
	const mon = MONTHS[k.m - 1] ?? "";
	return k.d === undefined ? `${mon}${y}` : `${k.d} ${mon}${y}`;
};

const units = (b: Back): string => `${b.n} ${UNIT_WORDS[b.unit]}${b.n === 1 ? "" : "s"}`;

/** What a chip says after `created` or `edited`: *past 5 weeks*, *last week*, *Jan – Mar 2026*, *over 3 months ago*. */
export const whenLabel = (w: When): string => {
	switch (w.t) {
		case "back":
			return w.back.n === 1 ? `past ${UNIT_WORDS[w.back.unit]}` : `past ${units(w.back)}`;
		case "older":
			return w.back.n === 1 ? `over a ${UNIT_WORDS[w.back.unit]} ago` : `over ${units(w.back)} ago`;
		case "at":
			return markWords(w.mark);
		case "before":
			return `before ${markWords(w.mark)}`;
		case "after":
			return `after ${markWords(w.mark)}`;
		case "range": {
			const { from, to } = w;
			if (!from) return `up to ${markWords(to as Mark)}`;
			if (!to) return `since ${markWords(from)}`;
			// Within one year (and months or days, not the years themselves), the year is said once.
			const sameYear = !("p" in from) && !("p" in to) && from.y === to.y && from.m !== undefined;
			return `${markWords(from, !sameYear)} – ${markWords(to)}`;
		}
	}
};

/**
 * The bounds a chip says before a month, in the order a value's first letters pick one (`s` since, `a` after);
 * `ended`: the month must be over for the bound to find a note (after this month is still to come).
 */
const MONTH_BOUNDS: ReadonlyArray<readonly [words: string, make: (mark: Mark) => When, ended: boolean]> = [
	["since", (mark) => ({ t: "range", from: mark, to: null }), false],
	["up to", (mark) => ({ t: "range", from: null, to: mark }), false],
	["before", (mark) => ({ t: "before", mark }), false],
	["after", (mark) => ({ t: "after", mark }), true],
];

/**
 * One month form a value being typed begins (`s` → *since Dec 2025*, `ma` → *Mar 2026*, `since j` → *since Jan
 * 2026*), in a chip's words, so that it finds notes: a month is its latest that has begun, and a bound with no month
 * yet takes this month a year back. Undefined before a value begins, and for a value no month form starts with.
 */
export const monthExample = (value: string, now: number): string | undefined => {
	const v = value.toLowerCase().replace(/\s+/gu, " ").trimStart();
	if (!v) return undefined;
	const today = new Date(now);
	const year = today.getFullYear();
	const month = today.getMonth() + 1;
	/** The latest month whose name begins `w` that has begun (with `ended`, that is over): this year's, else last year's. */
	const latest = (w: string, ended = false): Mark | null => {
		const i = MONTH_WORDS.findIndex((n) => n.startsWith(w));
		if (i < 0) return null;
		const ahead = ended ? i + 1 >= month : i + 1 > month;
		return { y: ahead ? year - 1 : year, m: i + 1 };
	};
	const word = v.trimEnd();
	for (const [words, make, ended] of MONTH_BOUNDS) {
		if (words.startsWith(word)) return whenLabel(make({ y: year - 1, m: month }));
		if (!v.startsWith(`${words} `)) continue;
		const rest = v.slice(words.length + 1).trimEnd();
		const mark = rest ? latest(rest, ended) : { y: year - 1, m: month };
		return mark ? whenLabel(make(mark)) : undefined;
	}
	const mark = latest(word);
	return mark ? whenLabel({ t: "at", mark }) : undefined;
};

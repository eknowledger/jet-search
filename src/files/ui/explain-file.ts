/**
 * Explain, for a file: why it is listed (its best page, how many of the words it has, its scores), or
 * why a file you expected is not (not searchable, and why; left out; not holding the words). Pure: it
 * never shows page text, only counts and the reason in words.
 */
import type { View } from "../../explain/view";
import { limitText, type NeverRule, reasonOf } from "./api";
import { REASONS } from "./skipped";
import { unitLabel } from "./kinds";

export type FileFacts = {
	path: string;
	/** Its place among the rows listed (1 is the first), and how many are listed. */
	rank: number;
	of: number;
	/** The search's words, and how many of them the file has. */
	words: number;
	matched: number;
	pages: number;
	score: number;
	/** Its best pages, best first. */
	units: ReadonlyArray<{ n: number; score: number }>;
	/** The listed files' best score and best page score: scores are said against them (1 is the best). */
	top: { score: number; unit: number };
	/** Each page's own label, once its line came ("lines 40–80", "sheet Plan · rows 1–24"). */
	labels?: Readonly<Record<number, string>>;
};

/** A file view's own action buttons (beside Report issue). */
export type FileAction = { id: "never" | "anyway" | "again" | "retry"; label: string; cta?: boolean };

const ordinal = (n: number): string => {
	const s =
		n % 100 >= 11 && n % 100 <= 13
			? "th"
			: (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th");
	return `${n}${s}`;
};
const nameOf = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const list = (xs: string[]): string =>
	xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
const fixed = (x: number): string => x.toFixed(2);

/** How the search was set, for a file. */
export const fileSetup = (meaning: boolean): Array<[string, string]> => [
	["Look in", "Notes and files"],
	["By", meaning ? "Meaning" : "Words"],
	["Word forms", "Notes only"],
];

/** Why this file is in the list. */
export const listedView = (f: FileFacts): View => {
	const best = f.units.find((u) => u.n > 0);
	const label = best ? (f.labels?.[best.n] ?? unitLabel(f.path, best.n, f.pages)) : "";
	const where = best ? label.replace(/ of \d[\d,]*$/u, "") : "its name";
	const all = f.matched >= f.words;
	const words =
		f.words === 1
			? "the word is"
			: f.words === 2
				? "both words are"
				: `all ${f.words === 3 ? "three" : f.words} words are`;
	const head = all
		? `Ranked ${ordinal(f.rank)}: ${words} ${best ? `on ${where}` : "in its name"}`
		: `Ranked ${ordinal(f.rank)}: ${f.matched} of ${f.words} words, best on ${where}`;
	const rest = f.units.filter((u) => u.n > 0 && u !== best);
	// Pages in a PDF, slides in a deck, parts elsewhere (a text file's windows, a sheet's blocks).
	const noun = /\.pdf$/iu.test(f.path) ? "page" : /\.(pptx?|odp|key)$/iu.test(f.path) ? "slide" : "part";
	const others = rest.map((u) => String(u.n));
	// Pages by number; other kinds by their own labels when known ("lines 40–80").
	const named = !/\.pdf$/iu.test(f.path) && rest.every((u) => f.labels?.[u.n]);
	const what = named
		? list(rest.map((u) => f.labels?.[u.n] ?? "")).replace(/^./u, (c) => c.toUpperCase())
		: `${others.length === 1 ? "Page" : "Pages"} ${list(others)}`;
	const detail = !others.length
		? null
		: named
			? `Some of them are also in ${what.replace(/^./u, (c) => c.toLowerCase())}.`
			: `${what} ${others.length === 1 ? "holds" : "hold"} some of them.`;
	const rows = [
		...(best ? [[{ text: `Best ${noun} (${best.n})` }, { text: fixed(best.score / (f.top.unit || 1)) }]] : []),
		...(others.length ? [[{ text: `Other ${noun}s with the words` }, { text: String(others.length) }]] : []),
		[{ text: "Together" }, { text: fixed(f.score / (f.top.score || 1)) }],
	];
	return {
		tone: "ok",
		head,
		detail,
		tables: [
			{
				title: "How it was read",
				head: [],
				rows: [
					[
						{ text: "Text" },
						{ text: f.pages > 1 ? `${f.pages.toLocaleString()} ${noun}s` : "read", pill: "ok" },
					],
					[{ text: "Rank" }, { text: `${f.rank.toLocaleString()} of ${f.of.toLocaleString()} files listed` }],
				],
			},
			{ title: "Why this rank", head: ["", "Score"], rows },
		],
		notes: [],
		setup: fileSetup(false),
	};
};

/** Why a file you expected is not listed, and what you can do. */
export const missingView = (
	path: string,
	state: { state: string; code?: string; size: number } | null,
	never: NeverRule | null,
	maxMB: number,
): { view: View; actions: FileAction[] } => {
	const name = nameOf(path);
	const base: Pick<View, "tables" | "notes" | "setup"> = { tables: [], notes: [], setup: fileSetup(false) };
	if (never) {
		const when = new Date(never.at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
		return {
			view: {
				...base,
				tone: "warn",
				head: `${name} is never indexed`,
				detail: `Left out on ${when}. Its name is searchable.`,
			},
			actions: [{ id: "again", label: "Search again", cta: true }],
		};
	}
	if (!state)
		return {
			view: {
				...base,
				tone: "warn",
				head: `${name} is not in the files index yet`,
				detail: "Jet reads it soon; its name is searchable once it is listed.",
			},
			actions: [],
		};
	if (state.state === "queued" || state.state === "reading")
		return {
			view: {
				...base,
				tone: "warn",
				head: `${name} is still being read`,
				detail: "Its name is searchable now; its text when it is read.",
			},
			actions: [],
		};
	if (state.state === "skipped" || state.state === "failed") {
		const reason = reasonOf(state.code ?? "");
		const big = reason === "limit" && maxMB > 0 && state.size > maxMB * 1024 * 1024;
		const why = big
			? `It is over the size limit (${limitText(maxMB)}).`
			: `${REASONS.find((r) => r.id === reason)?.name ?? "Not read"}.`;
		return {
			view: {
				...base,
				tone: "warn",
				head: `${name} is not searchable`,
				detail: `${why} Its name is searchable.`,
			},
			actions:
				reason === "limit"
					? [
							{ id: "never", label: "Never index" },
							{ id: "anyway", label: "Index anyway", cta: true },
						]
					: [
							{ id: "never", label: "Never index" },
							{ id: "retry", label: "Retry", cta: true },
						],
		};
	}
	return {
		view: {
			...base,
			tone: "warn",
			head: `${name} is searchable, but not for this search`,
			detail: "It does not hold the words, or other files rank higher than the last one listed.",
		},
		actions: [],
	};
};

/** The lines a report gets: counts and reasons, never the file's name or text. */
export const fileLines = (v: View): string[] => [
	`file: ${v.tone === "ok" ? "listed" : "not listed"}`,
	...v.tables.flatMap((t) => t.rows.map((r) => r.map((c) => c.text).join(": "))),
];

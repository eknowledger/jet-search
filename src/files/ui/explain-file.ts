/**
 * Explain, for a file: why it is listed (its best page, how many of the words it has, its scores), or
 * why a file you expected is not (not searchable, and why; left out; not holding the words). Pure: it
 * never shows page text, only counts and the reason in words.
 */
import { filteredNote, filtersAlone } from "../../explain/filtered";
import { type Context, realNames, titleOnlyView, type View } from "../../explain/view";
import type { DocMeaningInfo, DocMeaningMark } from "../meaning/types";
import { limitText, type NeverRule, MOST_TEXT, overMost, READ_LIMITS, reasonOf, remedyOf } from "./api";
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
	units: ReadonlyArray<{ n: number; score: number; props?: true }>;
	/** The listed files' best score and best page score: scores are said against them (1 is the best). */
	top: { score: number; unit: number };
	/** Each page's own label, once its line came ("lines 40–80", "sheet Plan · rows 1–24"). */
	labels?: Readonly<Record<number, string>>;
	/** When the search went by meaning: how this file was found, and the answer's part of meaning. */
	meaning?: DocMeaningMark;
	info?: DocMeaningInfo;
	/** When its text was last read (ms since 1970). */
	readAt?: number;
	/** Listed by filters alone, no word typed: kept by them, not ranked by words. */
	listed?: true;
};

/** "Mar 3, 10:12": a read time as the Explain table says it. */
const when = (ms: number): string =>
	new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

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
	["Word forms", "Notes and files"],
];

/** How a search that went by meaning too was set: by meaning (this file), or words and meaning fused. */
const meaningSetup = (alone: boolean): Array<[string, string]> => [
	["Look in", "Notes and files"],
	["By", alone ? "Meaning" : "Words and meaning"],
	["Files by meaning", "On"],
];

/** What a page is called in this file: a page in a PDF, a slide in a deck, a part elsewhere. */
const nounOf = (path: string): string =>
	/\.pdf$/iu.test(path) ? "page" : /\.(pptx?|odp|key)$/iu.test(path) ? "slide" : "part";

/** Why a file found by meaning alone is listed: its closest page and block, and what the search scored. */
const meaningView = (f: FileFacts, m: DocMeaningMark, info: Extract<DocMeaningInfo, { used: true }>): View => {
	const noun = nounOf(f.path);
	const where =
		m.page !== null
			? `Best ${noun} ${m.page.toLocaleString()} of ${f.pages.toLocaleString()}${
					m.block !== null ? `, block ${m.block + 1}${m.ofBlocks ? ` of ${m.ofBlocks}` : ""}` : ""
				}.`
			: "";
	const close =
		m.closeness !== null
			? ` Closeness ${fixed(m.closeness)}${info.lastCloseness !== null ? `; the last listed is ${fixed(info.lastCloseness)}` : ""}.`
			: "";
	return {
		tone: "ok",
		head: `Ranked ${f.rank.toLocaleString()} of ${f.of.toLocaleString()}, close in meaning`,
		detail: `${where}${close}`.trim() || null,
		tables: [
			{
				title: "How it was found",
				head: [],
				rows: [
					[{ text: "Searched" }, { text: "By meaning, files included" }],
					[
						{ text: "Pages with a meaning" },
						{ text: `${info.pages.toLocaleString()} of ${info.allPages.toLocaleString()}` },
					],
					[{ text: "Blocks scored" }, { text: info.blocks.toLocaleString() }],
					[
						{ text: "Words" },
						{
							text: f.matched
								? `${f.matched} of the question's words ${f.matched === 1 ? "is" : "are"} in this file`
								: `None of the question's words is on this ${noun}`,
						},
					],
					[{ text: "Model" }, { text: info.model }],
				],
			},
		],
		notes: [],
		setup: meaningSetup(true),
	};
};

/** Why this file is in the list. */
export const listedView = (f: FileFacts): View => {
	const fused = f.info?.used ? f.info : null;
	if (fused && f.meaning?.by === "meaning") return meaningView(f, f.meaning, fused);
	const best = f.units.find((u) => u.n > 0);
	const label = best ? (f.labels?.[best.n] ?? unitLabel(f.path, best.n, f.pages)) : "";
	// No page: its name and title, or its properties (an author named عبيد الله).
	const zero = f.units[0]?.props ? "its properties (author, subject or keywords)" : "its name";
	const where = best ? label.replace(/ of \d[\d,]*$/u, "") : zero;
	const all = f.matched >= f.words;
	const words =
		f.words === 1
			? "the word is"
			: f.words === 2
				? "both words are"
				: `all ${f.words === 3 ? "three" : f.words} words are`;
	const head = all
		? `Ranked ${ordinal(f.rank)}: ${words} ${best ? `on ${where}` : `in ${zero}`}`
		: `Ranked ${ordinal(f.rank)}: ${f.matched} of ${f.words} words, best on ${where}`;
	const rest = f.units.filter((u) => u.n > 0 && u !== best);
	// Pages in a PDF, slides in a deck, parts elsewhere (a text file's windows, a sheet's blocks).
	const noun = nounOf(f.path);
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
					...(f.readAt ? [[{ text: "Last read" }, { text: when(f.readAt) }]] : []),
					[{ text: "Rank" }, { text: `${f.rank.toLocaleString()} of ${f.of.toLocaleString()} files listed` }],
				],
			},
			{ title: "Why this rank", head: ["", "Score"], rows },
		],
		notes: [],
		setup: fused ? meaningSetup(false) : fileSetup(false),
	};
};

/**
 * Why a file listed by filters alone (no word typed) is listed: they keep it, in the scope when one is chosen, the
 * last edited first for Best match, else in the order chosen; as a note they keep is. With Title only alone (no
 * filter that keeps it), what Title only says of a note listed with it.
 */
export const filteredView = (c: Context): View =>
	filtersAlone(c)
		? { ...filteredNote(c, { excluded: false }, true, realNames), tables: [], setup: fileSetup(false) }
		: // Title only alone keeps no file by a filter: what it says of a note listed with it.
			{ ...titleOnlyView(c, null), setup: fileSetup(false) };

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
		const code = state.code ?? "";
		const reason = reasonOf(code);
		// Only what can help it: past the most Jet reads, or a page or unzip limit, nothing would.
		const remedy = remedyOf({ reason, code, size: state.size });
		const why =
			reason === "size" && overMost(state.size)
				? `It is over ${MOST_TEXT}.`
				: reason === "size" && state.size > maxMB * 1024 * 1024
					? `It is over the size limit (${limitText(maxMB)}).`
					: reason === "reading"
						? code === "timeout"
							? "Reading it took too long."
							: `It holds more than Jet reads of one file, such as over ${READ_LIMITS.pages} or ${READ_LIMITS.unzipped}.`
						: `${REASONS.find((r) => r.id === reason)?.name ?? "Not read"}.`;
		return {
			view: {
				...base,
				tone: "warn",
				head: `${name} is not searchable`,
				detail: `${why} Its name is searchable.`,
			},
			actions: remedy
				? [
						{ id: "never", label: "Never index" },
						remedy === "anyway"
							? { id: "anyway", label: "Index anyway", cta: true }
							: { id: "retry", label: "Retry", cta: true },
					]
				: [{ id: "never", label: "Never index", cta: true }],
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

import type { WordFact, WordKind, WordsExplanation } from "../engine/explain";
import type { MeaningExplanation } from "../meaning/explain";
import { parseQuery } from "../engine/query";
import { deletedSaid, joinNames, noneHeld } from "../scopes/where";
import { filteredNote, filtersAlone } from "./filtered";
import { NOT_INDEXED_YET, type Recent, recentNote } from "./recent";

/**
 * What the window and the report say about a search: plain sentences and small tables made from the
 * facts the worker found. Pure. Every word of the search and every note name goes through a `Namer`, so the
 * report can show tags (`word#1`, `note#1`) where the screen shows the words.
 */
export type Namer = {
	word(w: string): string;
	note(name: string): string;
	scope(name: string): string;
	/** A folder's name (a folder that ranks its notes lower). */
	folder(name: string): string;
	/** A filter as said with its values, or without when they are the vault's own words. */
	filter(f: FilterWords): string;
};

/** What a filter says: with its values (`text`), and without (`hidden`: "tag", "edited past 30 days"). */
export type FilterWords = { text: string; hidden: string };

export const realNames: Namer = {
	word: (w) => w,
	note: (n) => n,
	scope: (n) => n,
	folder: (n) => n,
	filter: (f) => f.text,
};

/** Words and notes by tag, numbered in the order they first appear. */
export const tagNames = (): Namer => {
	const words = new Map<string, number>();
	const notes = new Map<string, number>();
	const scopes = new Map<string, number>();
	const folders = new Map<string, number>();
	const tag = (m: Map<string, number>, key: string, label: string): string => {
		let i = m.get(key);
		if (i === undefined) m.set(key, (i = m.size + 1));
		return `${label}#${i}`;
	};
	return {
		word: (w) => tag(words, w, "word"),
		note: (n) => tag(notes, n, "note"),
		scope: (n) => tag(scopes, n, "scope"),
		folder: (n) => tag(folders, n, "folder"),
		filter: (f) => f.hidden,
	};
};

/** What the dialog knows that the worker does not. */
export type Context = {
	text: string;
	mode: "words" | "meaning";
	scoped: boolean;
	/** The names of the scopes searched in. */
	scopeNames: string[];
	/** Several scopes joined by "and": the notes in all of them (else in any). */
	all?: boolean;
	filters: number;
	/** The filters, each as it is said (the title-only switch is not one of them). */
	filterItems: FilterWords[];
	titleOnly: boolean;
	/** What the search lists, notes and files, with Search files on (absent: notes only). */
	lists?: { notes: boolean; files: boolean };
	/** The window lists nothing. */
	none?: boolean;
	/** The order, as the window names it ("Best match"). */
	sort: string;
	/** The window lists by relevance (else by the sort above, and a rank is still the relevance rank). */
	byRelevance: boolean;
	/** What the window lists. */
	limit: number;
	/** The index is being built: how far (else null). */
	building: { done: number; total: number } | null;
	/** Either-or chips: each one's choices, a word as typed or a filter as said. */
	either?: Array<Array<{ word: string } | { filter: FilterWords }>>;
	/** The scope holds no note (several: none is in any of them, or in all of them when joined by "and"). */
	scopeEmpty?: boolean;
	/** Scopes joined by "and" that were deleted since the search was set: said after the names. */
	scopesGone?: number;
};

export type NoteContext = {
	/** The note's name as shown. */
	name: string;
	/** An exclude rule in Jet's settings leaves it out. */
	excluded: boolean;
	/** Inside the chosen scope (null: no scope). */
	inScope: boolean | null;
	/** Kept by the filters (null: no filters). */
	passesFilters: boolean | null;
	/** Holds the quoted phrases of the search (null: none were quoted). */
	phrase: boolean | null;
	/** The window lists it, under this heading (a name match comes before the text matches); null: not listed. */
	shown: string | null;
	/** Pinned, or ranked lower by itself (`lower` null) or by the folder named; absent: neither. */
	rank?: { pinned: true } | { lower: string | null };
	/** Listed as one of the scope's recents, nothing typed: one you opened, or one by its last edit; absent: not one. */
	recent?: Recent;
};

/** Why a pin or a lower rank puts the note where it is: first in its section, or in Ranked lower at the end. */
const rankNote = (nc: NoteContext, n: Namer): string | null => {
	const r = nc.rank;
	if (!r) return null;
	if ("pinned" in r) return "Pinned: it comes first in its section.";
	return r.lower === null
		? "Ranked lower: it is listed at the end, after every other result."
		: `In ${n.folder(r.lower)}, ranked lower: it is listed at the end, after every other result.`;
};

/** `note` is said beside the text, in smaller type ("last word"). */
export type Cell = { text: string; pill?: "ok" | "no"; note?: string };
/** `cards`: each row is drawn as a card, the first cell as its title and the others under their head. */
export type Table = { title: string; head: string[]; rows: Cell[][]; cards?: boolean };
export type View = {
	tone: "ok" | "warn";
	head: string;
	detail: string | null;
	tables: Table[];
	notes: string[];
	/** How the search was set, one fact to a line: what, where, which filters, in what order. */
	setup: Array<[label: string, value: string]>;
	/** Buttons of its own beside Report issue (a file: Never index, Index anyway, Search again). */
	actions?: ReadonlyArray<{ id: string; label: string; cta?: boolean }>;
};

const num = (n: number): string => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;
const quoted = (n: Namer, w: string): string => `"${n.word(w)}"`;
const list = (items: string[]): string =>
	items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const fixed = (x: number): string => x.toFixed(2);

const days = (d: number): string =>
	d < 1 ? "today" : d < 2 ? "yesterday" : d < 60 ? `${Math.round(d)} days ago` : `${Math.round(d / 30)} months ago`;

/**
 * The scopes searched in, joined the way the list takes them: "Health or Half Marathon", "… and …" for all, with
 * the ones deleted from an "and" join said after the names ("Health and a deleted scope").
 */
const scopesOf = (c: Context, n: Namer): string =>
	joinNames([...c.scopeNames.map((x) => n.scope(x)), ...(c.scopesGone ? [deletedSaid(c.scopesGone)] : [])], c.all);

/** How the search was set, as lines for the report: the vault's own names only through the namer. */
const setupOf = (c: Context, n: Namer): Array<[string, string]> => [
	["Searched", `${c.mode === "words" ? "by words" : "by meaning"}${c.titleOnly ? ", note names only" : ""}`],
	["Where", c.scopeNames.length ? `in ${scopesOf(c, n)}` : c.scoped ? "in a scope" : "everywhere"],
	["Filters", c.filterItems.length ? c.filterItems.map((f) => n.filter(f)).join(", ") : "none"],
	["Order", `${orderOf(c)}, top ${c.limit} listed`],
];

/**
 * The order the window lists in. With nothing typed, no scope and no filter it lists the notes opened last; a
 * scope alone lists its recents whatever the sort, and Best match has no word to rank by, so the notes come by
 * last edit.
 */
const orderOf = (c: Context): string => {
	if (c.text.trim()) return c.sort.toLowerCase();
	if (!c.scoped && !c.filters) return "opened last first";
	if (!c.filters) return "opened or edited last first";
	return c.byRelevance ? "edited last first" : c.sort.toLowerCase();
};

/** "kitten, mitten, witten and 2 more": up to `max` named, the rest as a count. */
const named = (items: string[], max: number): string =>
	items.length <= max ? list(items) : `${items.slice(0, max).join(", ")} and ${items.length - max} more`;

/** The word as the tables name it: with what it was searched as, when its first letter was tried. */
const wordCell = (w: WordFact, n: Namer): string =>
	w.fixed?.length
		? `${n.word(w.word)} → ${named(
				w.fixed.map((x) => n.word(x)),
				3,
			)}`
		: n.word(w.word);

/** The word quoted as the search had it: what it was searched as, for one searched with another first letter. */
const quotedAs = (w: WordFact, n: Namer): string =>
	w.fixed?.length
		? named(
				w.fixed.map((x) => quoted(n, x)),
				3,
			)
		: quoted(n, w.word);

const typosText = (w: WordFact): string => {
	if (w.fixed?.length) return `${plural(w.notes.first, "note")}, by its first letter`;
	if (!w.typos) return "not tried, found";
	return w.notes.typo ? plural(w.notes.typo, "note") : "tried, none";
};

const readTable = (words: WordFact[], n: Namer): Table => ({
	title: "How each word was read",
	head: ["Word", "Exact", "As a prefix", "Other forms", "Typos"],
	cards: true,
	rows: words.map((w) => [
		w.prefix ? { text: wordCell(w, n), note: "last word" } : { text: wordCell(w, n) },
		{ text: plural(w.notes.exact, "note") },
		{ text: w.prefix ? String(w.notes.prefix) : "not a prefix" },
		{ text: String(w.notes.form) },
		{ text: typosText(w) },
	]),
});

const where = (w: WordFact): string => {
	const i = w.inNote;
	if (!i) return "";
	const parts = [i.name ? "name" : null, i.fields ? "other fields" : null, i.body ? `body x${i.body}` : null].filter(
		(x): x is string => x !== null,
	);
	// A typo of its first letter is said under the cell.
	const how = i.kinds.filter((k) => k !== "exact" && k !== "first");
	const kinds: Record<WordKind, string> = {
		exact: "",
		prefix: "as a prefix",
		form: "as another form",
		typo: "as a typo",
		first: "",
	};
	return `${parts.join(", ")}${how.length ? ` (${how.map((k) => kinds[k]).join(", ")})` : ""}`;
};

const inNoteTable = (x: WordsExplanation, n: Namer): Table => ({
	title: "Where each word is in this note",
	head: ["Word", "In this note"],
	rows: x.words.map((w) => [
		{ text: wordCell(w, n) },
		w.inNote
			? {
					text: where(w),
					pill: "ok" as const,
					...(w.inNote.kinds.includes("first") ? { note: "a typo of its first letter" } : {}),
				}
			: { text: "not found", pill: "no" as const },
	]),
});

const factorRows = (x: WordsExplanation): Cell[][] => {
	const f = x.note?.factors;
	if (!f) return [];
	const rows: Cell[][] = [];
	const times = (v: number): string => `x ${v.toFixed(2)}`;
	if (f.name === "exact") rows.push([{ text: "The name is the search" }, { text: times(f.nameFactor) }]);
	else if (f.name === "start")
		rows.push([{ text: "The name starts with the search" }, { text: times(f.nameFactor) }]);
	else if (f.name === "all") rows.push([{ text: "The name has every word" }, { text: times(f.nameFactor) }]);
	if (f.recency > 1.005) rows.push([{ text: `Edited ${days(f.days)}` }, { text: times(f.recency) }]);
	if (f.links > 1.005)
		rows.push([
			{ text: `${plural(f.inLinks, "note")} link${f.inLinks === 1 ? "s" : ""} to it` },
			{ text: times(f.links) },
		]);
	if (f.partial < 0.999) rows.push([{ text: "Only some of the words" }, { text: times(f.partial) }]);
	return rows;
};

/** What the search lists: "notes", "files", or "notes and files". */
const listedKinds = (c: Context): string => (!c.lists?.files ? "notes" : c.lists.notes ? "notes and files" : "files");

const base = (c: Context, n: Namer): Pick<View, "tables" | "notes" | "setup"> => ({
	tables: [],
	notes: [],
	setup: setupOf(c, n),
});

/**
 * Nothing typed, but a scope or filters chose the list: what is listed, in the order the window lists it.
 * A scope alone lists its recents (the notes opened last, then the ones edited last), whatever the sort;
 * filters list the notes they keep in the sort chosen, the last edited first for Best match.
 */
const emptyBox = (c: Context, n: Namer): View => {
	const out: View = { tone: "ok", head: "", detail: null, ...base(c, n) };
	const filters = c.filterItems.length;
	const scope = c.scopeNames.length ? `in ${scopesOf(c, n)}` : "in the chosen scope";
	const keep = filters === 1 ? "this filter keeps" : "these filters keep";
	if (!filters) {
		out.head = `No word typed: the notes ${scope} are listed.`;
		out.detail = "The ones you opened last come first, then the ones edited last.";
		return out;
	}
	const what = listedKinds(c);
	if (c.none) {
		const one = what === "notes" ? "note" : what === "files" ? "file" : "note or file";
		const where = c.scoped ? ` ${scope}` : "";
		out.head = `No word typed: ${filters === 1 ? "this filter keeps" : "these filters keep"} no ${one}${where}, so nothing is listed.`;
		return out;
	}
	out.head = c.scoped
		? `No word typed: the ${what} ${scope} that ${keep} are listed.`
		: `No word typed: the ${what} ${keep} are listed.`;
	out.detail = c.byRelevance
		? "With no word to rank by, the ones edited last come first."
		: `In the order you chose: ${c.sort}.`;
	return out;
};

/**
 * A scope with no note in it, said as the list takes the scopes: none in any of them, or none in all of them at
 * once. With nothing typed nothing is listed. With words typed no note is: the files a scope's folders hold may
 * still be, except for scopes joined by "and", where the list says only that no note is in all of them.
 */
const noneListed = (c: Context, n: Namer): string => {
	const names = c.scopeNames.map((x) => n.scope(x));
	const gone = c.scopesGone ?? 0;
	if (!c.text.trim() && !c.either?.length)
		return `No word typed: ${noneHeld(names, c.all, false, gone)}, so nothing is listed.`;
	return `${noneHeld(names, c.all, true, gone)}, so ${c.all ? "nothing" : "no note"} is listed.`;
};

/** The search in a scope that holds no note: nothing was looked for in it, so it says only that, as a search that is fine. */
const noneInScope = (c: Context, n: Namer): View => ({
	tone: "ok",
	head: noneListed(c, n),
	detail: null,
	...base(c, n),
});

/** The search alone: how it was read, and the rule that decided what is listed. */
export const searchView = (c: Context, r: WordsExplanation | MeaningExplanation, n: Namer = realNames): View => {
	if (c.scopeEmpty) return noneInScope(c, n);
	if (r.kind === "meaning") return meaningSearch(c, r, n);
	if (!r.words.length && !c.text.trim() && (c.scoped || c.filterItems.length)) return emptyBox(c, n);
	const { list: l } = r;
	const out: View = { tone: "ok", head: "", detail: null, ...base(c, n), tables: [readTable(r.words, n)], notes: [] };
	if (!r.words.length) {
		out.tone = "warn";
		out.head = "There is no word to look for in this search.";
	} else if (!l.total) {
		out.tone = "warn";
		out.head = "No note holds these words.";
		const lacking = r.words.filter(
			(w) => !w.notes.exact && !w.notes.prefix && !w.notes.form && !w.notes.typo && !w.notes.first,
		);
		out.detail = lacking.length
			? `No note has ${list(lacking.map((w) => quoted(n, w.word)))}, even as a longer word, another form or a typo.`
			: "Each word is in some notes, but no note has the words together.";
	} else if (l.question) {
		out.head = "A question: notes with any of its words are listed, more of them counting more.";
		out.detail =
			"Question words such as what, how and the are left out, as the note that answers rarely holds them.";
	} else if (l.relaxed) {
		out.head = "No note holds every word, so notes with some of them are listed.";
		out.detail = `${plural(l.total, "note")} listed, the ones with more of the words first.`;
	} else if (r.either?.length && !parseQuery(c.text).words.length) {
		// Chips alone, nothing typed beside them.
		out.head = `${plural(l.withAll, "note")} hold${l.withAll === 1 ? "s" : ""} ${r.either.length === 1 ? "one of the choices" : "a choice of each chip"}.`;
		out.detail = l.total > l.limit ? `Jet lists the best ${l.limit}.` : null;
	} else if (r.either?.length) {
		out.head = `${plural(l.withAll, "note")} hold${l.withAll === 1 ? "s" : ""} every word and a choice of each chip, so only ${l.withAll === 1 ? "that one is" : "those are"} listed.`;
		out.detail = "Notes with only some of them are listed only when no note holds them all.";
	} else if (r.words.length === 1) {
		const w = r.words[0];
		out.head = `${plural(l.total, "note")} hold${l.total === 1 ? "s" : ""} ${w ? quotedAs(w, n) : '""'}.`;
		out.detail = l.total > l.limit ? `Jet lists the best ${l.limit}.` : null;
	} else {
		out.head = `${plural(l.withAll, "note")} hold${l.withAll === 1 ? "s" : ""} every word, so only ${l.withAll === 1 ? "that one is" : "those are"} listed.`;
		out.detail = "Notes with only some of the words are listed only when no note holds them all.";
	}
	// A word that found nothing, searched with another first letter: what it was searched as.
	for (const w of r.words)
		if (w.fixed?.length)
			out.notes.push(
				`${n.word(w.word)} found nothing as typed, so its first letter was tried: ${named(
					w.fixed.map((x) => n.word(x)),
					3,
				)}.`,
			);
	// Each chip: its choices, each with the notes it finds on its own.
	(r.either ?? []).forEach((counts, i) => {
		const said = c.either?.[i];
		if (!said) return;
		const words = said.every((x) => "word" in x);
		const items = said.map(
			(x, k) => `${"word" in x ? n.word(x.word) : n.filter(x.filter)} (${plural(counts[k] ?? 0, "note")})`,
		);
		out.notes.push(`Either${words ? " word" : ""}: ${items.join(" · ")}`);
	});
	if (r.excluded.length) out.notes.push(`Notes with ${list(r.excluded.map((w) => `-${n.word(w)}`))} are left out.`);
	if (c.titleOnly)
		out.notes.push(`${titleOnlyHead(c).slice(0, -1)}, so the text of ${listedKinds(c)} is not looked at.`);
	return out;
};

const meaningSearch = (c: Context, r: MeaningExplanation, n: Namer): View => {
	const out: View = { tone: "ok", head: "", detail: null, ...base(c, n), tables: [], notes: [] };
	if (!r.on) {
		out.tone = "warn";
		out.head = "Search by meaning is not ready.";
		out.detail = "Meaning is off, or its model is not installed.";
		return out;
	}
	if (!r.understood) {
		out.tone = "warn";
		out.head = "The model knows none of the words of this search.";
		out.detail = "It cannot tell which notes are near, so nothing is listed by meaning.";
	} else {
		out.head = `${plural(Math.min(r.list.scored, r.list.k), "note")} listed, the closest first.`;
		out.detail =
			r.list.best !== null
				? `The closest is at ${fixed(r.list.best)}${r.list.cut !== null ? `, the last listed at ${fixed(r.list.cut)}` : ""}.`
				: null;
	}
	out.tables.push({
		title: "The model",
		head: ["", ""],
		rows: [
			[{ text: "Model" }, { text: r.model ?? "none" }],
			[{ text: "Notes with a meaning" }, { text: `${num(r.vectors.have)} of ${num(r.vectors.indexed)}` }],
			[{ text: "Notes compared" }, { text: num(r.list.scored) }],
		],
	});
	return out;
};

/** The first thing wrong with a note that is not listed, as a sentence, or null when it is not one of these. */
const reasonOut = (c: Context, nc: NoteContext, indexed: boolean, allowed: boolean): [string, string | null] | null => {
	if (nc.excluded)
		return [
			"Left out: an exclude rule in Jet's settings leaves out this note.",
			"Notes it matches are never indexed or searched.",
		];
	// A note the window lists (by its name, or as a recent note) is not left out for being new to the index.
	if (!indexed && !nc.shown)
		return [
			"Left out: Jet has not indexed this note yet.",
			c.building
				? `The index is still being built (${num(c.building.done)} of ${num(c.building.total)} notes). It will be found when its turn comes.`
				: "It is new or changed, or its text could not be read. Jet indexes notes as Obsidian tells it about them.",
		];
	if (nc.inScope === false) return ["Left out: this note is outside the scope you searched in.", null];
	if (nc.passesFilters === false) return ["Left out: your filters do not keep this note.", null];
	if (!allowed) return ["Left out: this note is outside the scope or filters.", null];
	return null;
};

/** One note in the search: where it stands, or the first reason it is not listed. */
export const noteView = (
	c: Context,
	r: WordsExplanation | MeaningExplanation,
	nc: NoteContext,
	n: Namer = realNames,
): View => {
	const out: View = { tone: "warn", head: "", detail: null, ...base(c, n), tables: [], notes: [] };
	if (!r.note) return { ...out, head: "Pick a note to explain." };
	if (r.kind === "meaning") return meaningNote(c, r, nc, n);
	const note = r.note;
	// Listed as a recent note: listed, whatever the index or an exclude rule says of it.
	if (nc.recent) return { ...out, ...recentNote(c, nc.recent, nc, note.indexed, n) };
	// Listed by filters alone, nothing typed: listed because they keep it, whatever the index says of it.
	if (nc.shown && filtersAlone(c)) return listedRank({ ...out, ...filteredNote(c, nc, note.indexed, n) }, nc, n);
	const outside = reasonOut(c, nc, note.indexed, note.allowed);
	if (outside) {
		out.head = outside[0];
		out.detail = outside[1];
		return out;
	}
	const total = r.words.length;
	// A note the index does not have yet (listed by its name): no text to find the words in.
	if (note.indexed) out.tables.push(inNoteTable(r, n));
	if (note.holdsExcluded.length) {
		out.head = `Left out: it has ${list(note.holdsExcluded.map((w) => quoted(n, w)))}, which the search excludes.`;
		out.detail = "A note with an excluded word is dropped, whatever else it holds.";
	} else if (nc.shown && (note.rank === null || note.rank > r.list.limit)) {
		// Listed by its name: under the text's cut (ranked lower, say) it is still on screen.
		out.tone = "ok";
		out.head = `Listed under "${nc.shown}", not by the text.`;
		out.detail =
			nc.shown === "Titles"
				? "Notes whose name matches the words are listed first, before the notes whose text holds them."
				: "That part of the list is made another way than by the words of the search, for example by the answers to a question.";
	} else if (note.rank !== null && nc.phrase === false) {
		out.head = "Left out: it does not hold the quoted phrase.";
		out.detail = "Jet lists notes that hold the phrase exactly, once the words are found.";
	} else if (note.rank !== null && note.rank <= r.list.limit) {
		out.tone = "ok";
		out.head = `Ranked ${num(note.rank)} of ${num(r.list.total)}.`;
		out.detail =
			total && note.matched === total
				? "It holds every word."
				: `It holds ${note.matched} of the ${total} words.`;
		const rows = factorRows(r);
		if (rows.length) out.tables.push({ title: "What moved it", head: ["", ""], rows });
		if (!c.byRelevance)
			out.notes.push(
				`The window lists by "${c.sort}", so this is its rank by relevance, not its place in the list.`,
			);
	} else if (note.rank !== null) {
		out.head = `Below the cut: ranked ${num(note.rank)}, and Jet lists the top ${r.list.limit}.`;
		out.detail = "Narrow the search, or add a word, to bring it up.";
	} else if (note.matched === 0) {
		out.head = "Left out: it holds none of the words.";
		out.detail = "Not as typed, as the start of a longer word, as another form, or as a typo.";
	} else if (note.matched < total && r.list.withAll > 0) {
		const has = r.words.filter((w) => w.inNote).map((w) => quoted(n, w.word));
		const lacks = r.words.filter((w) => !w.inNote).map((w) => quoted(n, w.word));
		out.head = `Left out: it has ${list(has)} but not ${list(lacks)}.`;
		out.detail = `${plural(r.list.withAll, "note")} hold${r.list.withAll === 1 ? "s" : ""} every word, so notes with only some are dropped.`;
	} else {
		out.head = "Not listed, and the reason is not one of Jet's rules.";
		out.detail = "Check that the note is saved. If this looks wrong, use Report issue to report it.";
	}
	if (!note.indexed) out.notes.push(NOT_INDEXED_YET);
	else if (note.rank === null) out.notes.push("The note is indexed and not excluded.");
	return listedRank(out, nc, n);
};

/** A listed note that is pinned or ranked lower: said first under the verdict. */
const listedRank = (out: View, nc: NoteContext, n: Namer): View => {
	const why = out.tone === "ok" ? rankNote(nc, n) : null;
	if (why) out.notes.unshift(why);
	return out;
};

/** What Title only searches: the names of the notes, files, or both the search lists. */
const titleOnlyHead = (c: Context): string => {
	const what = listedKinds(c);
	const names = what === "notes" ? "note names" : what === "files" ? "file names" : "the names of notes and files";
	return `Title only is on: only ${names} are searched.`;
};
const titleOnlyDetail = (c: Context): string =>
	`Jet looks at the names of ${listedKinds(c)}, not their text, so there is no reading of the text to explain. Turn Title only off to see how the text is read.`;

/** A Title only search: the text index is not asked, so the answer says that, and what the main thread knows still holds. */
export const titleOnlyView = (c: Context, nc: NoteContext | null, n: Namer = realNames): View => {
	const out: View = {
		tone: "warn",
		head: titleOnlyHead(c),
		detail: titleOnlyDetail(c),
		...base(c, n),
		tables: [],
		notes: [],
	};
	// A scope with no note: nothing in it to read the names of, whatever is typed.
	if (!nc && c.scopeEmpty) return noneInScope(c, n);
	// Filters beside it and nothing typed: the list is the notes they keep, as without Title only.
	if (filtersAlone(c)) {
		if (!nc) return emptyBox(c, n);
		if (nc.shown) return listedRank({ ...out, ...filteredNote(c, nc, true, n) }, nc, n);
	}
	if (!nc) return out;
	const outside = reasonOut(c, nc, true, true);
	if (outside) {
		out.head = outside[0];
		out.detail = outside[1];
	}
	return out;
};

const meaningNote = (c: Context, r: MeaningExplanation, nc: NoteContext, n: Namer): View => {
	const out: View = { tone: "warn", head: "", detail: null, ...base(c, n), tables: [], notes: [] };
	const note = r.note;
	if (!note) return { ...out, head: "Pick a note to explain." };
	if (!r.on) {
		out.head = "Search by meaning is not ready.";
		out.detail = "Meaning is off, or its model is not installed.";
		return out;
	}
	const outside = reasonOut(c, nc, note.indexed, note.allowed);
	if (outside) {
		out.head = outside[0];
		out.detail = outside[1];
		return out;
	}
	if (note.vector === "waiting") {
		out.head = "Not listed: its meaning has not been read yet.";
		out.detail = `${plural(Math.max(0, r.vectors.indexed - r.vectors.have), "note")} still wait for it. Jet reads them in the background.`;
	} else if (note.vector === "none") {
		out.head = "Not listed: the model knows no word of this note.";
		out.detail = "A note it cannot read has no meaning to be near anything.";
	} else if (!r.understood) {
		out.head = "The model knows none of the words of this search.";
		out.detail = "It cannot tell which notes are near, so nothing is listed.";
	} else if (note.rank !== null && note.rank <= r.list.k) {
		out.tone = "ok";
		out.head = `Ranked ${num(note.rank)} of ${num(r.list.k)}, close in meaning.`;
		out.detail = `Its closeness is ${fixed(note.score ?? 0)}; the last listed is at ${fixed(r.list.cut ?? 0)}.`;
	} else if (note.rank !== null) {
		out.head = "Not listed: it is too far from the question.";
		out.detail = `Ranked ${num(note.rank)}. Its closeness is ${fixed(note.score ?? 0)}; the last listed is at ${fixed(r.list.cut ?? 0)}. Jet lists the nearest ${r.list.k}.`;
	} else {
		out.head = "Not listed, and the reason is not one of Jet's rules.";
		out.detail = "If this looks wrong, use Report issue to report it.";
	}
	return listedRank(out, nc, n);
};

/** The view as the lines of a report: the verdict, then each table row on a line. */
export const viewLines = (v: View): string[] => [
	v.head,
	...(v.detail ? [v.detail] : []),
	...v.tables.flatMap((t) => [
		`${t.title}:`,
		...t.rows.map(
			(r) =>
				`  ${r
					.map((x) => (x.note ? `${x.text} (${x.note})` : x.text))
					.filter(Boolean)
					.join(" | ")}`,
		),
	]),
	...v.notes,
	...v.setup.map(([k, x]) => `${k}: ${x}`),
];

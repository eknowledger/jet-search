/**
 * What help for the search syntax says, as data: the tabs, their rows and their notes. A row is what you
 * type, what Jet makes of it and what it keeps. Only syntax this version has is here, so help never promises
 * a missing feature: a later feature adds its rows to these lists, not code. The two rows that use your own
 * notes (a property key, your scopes) are made from facts Jet already holds. Pure.
 */
import type { KeyAction } from "../keys/keymap";

export type HelpTab = "words" | "filters" | "dates" | "keys";

/** The tabs, in order: 1–4 switch to them. */
export const HELP_TABS: ReadonlyArray<{ id: HelpTab; name: string; icon: string }> = [
	{ id: "words", name: "Words", icon: "text" },
	{ id: "filters", name: "Filters", icon: "filter" },
	{ id: "dates", name: "Dates", icon: "calendar" },
	{ id: "keys", name: "Keys", icon: "keyboard" },
];

/** A piece of what you type: plain text, or the syntax itself (drawn in the accent). */
export type Part = string | { op: string };

/** What a row's example becomes, drawn as Jet draws it: the filter chip it makes once a space follows, or the scope chips. */
export type Makes = "filter" | "scopes";

export type Row = {
	/** What you type. */
	typed: Part[];
	/** Another way to write the same kind of filter, after a muted "or" (`ext:docx`). */
	alt?: Part[];
	/** What ↵ Try puts in the box at the caret. */
	insert: string;
	/** The example is still open (`area:`): no space after it, and the box takes the keys, for its value list. */
	open?: true;
	/** A key you press after it, drawn before what it makes. */
	key?: KeyAction;
	makes?: Makes;
	/** What it keeps. `{accept}` is that key as you set it. Rows of one line (dates) may have none. */
	meaning?: string;
};

/** A line under a tab's rows: a key, then words, then a typed example. */
export type Note = { kbd?: string; text: string; typed?: Part[] };

export type Group = { name?: string; rows: Row[] };

export type TabContent = { groups: Group[]; note: Note; oneLine?: boolean };

/** What the rows that use your notes need, read from what Jet already holds. */
export type HelpFacts = {
	/** A property key your notes use, or null (then `status`). */
	property: string | null;
	/** Your scopes' names, the first ones first; none: no scope rows. */
	scopes: readonly string[];
	/** Files are searched: the rows for files show. */
	files: boolean;
	/** Search by meaning can answer: its key shows. */
	meaning: boolean;
	/** The number keys as the hints write them (⌃1–9), under Open; null or absent while they are not set. */
	nth?: string | null;
};

/** A row made from your notes; null leaves it out. */
type RowOf = Row | ((f: HelpFacts) => Row | null);

/** Write a value as the box needs it (quoted when it holds a space). */
const quoted = (v: string): string => (/\s/u.test(v) ? `"${v}"` : v);

/** The property row: `status:draft`, or a key your notes have, whose values Jet lists once it is typed. */
const property = (f: HelpFacts): Row => {
	const key = f.property ?? "status";
	if (key.toLowerCase() === "status")
		return {
			typed: [{ op: `${key}:` }, "draft"],
			insert: `${key}:draft`,
			makes: "filter",
			meaning: "A property of your notes.",
		};
	return {
		typed: [{ op: `${key}:` }],
		insert: `${key}:`,
		open: true,
		meaning: "A property of your notes. Try it: Jet lists its values.",
	};
};

/** A scope's name as typed after @ (quoted when it holds a space). */
const at = (name: string): string => `@${quoted(name)}`;

const WORDS: RowOf[] = [
	{ typed: ["kitchen tiles"], insert: "kitchen tiles", meaning: "Every word. The last one counts as you type it." },
	{
		typed: [{ op: '"' }, "floor tiles", { op: '"' }],
		insert: '"floor tiles"',
		meaning: "These words together, in this order.",
	},
	{ typed: [{ op: "-" }, "draft"], insert: "-draft", meaning: "Leaves out notes with the word." },
	{
		typed: [{ op: "(" }, "invoice ", { op: "or" }, " receipt", { op: ")" }],
		insert: "(invoice or receipt)",
		meaning: "Either word. Between words alone, or is a word until {accept} writes the brackets.",
	},
];

const FILTERS: RowOf[] = [
	{ typed: [{ op: "#" }, "recipe"], insert: "#recipe", makes: "filter", meaning: "A tag, and the tags under it." },
	property,
	{ typed: [{ op: "path:" }, "Projects"], insert: "path:Projects", makes: "filter", meaning: "In a folder." },
	{
		typed: [{ op: "edited:" }, "7d"],
		alt: [{ op: "created:" }, "2w"],
		insert: "edited:7d",
		makes: "filter",
		meaning: "Edited, or made, in a time back. More under Dates.",
	},
	{
		typed: [{ op: "links:" }, "[[Budget tracker]]"],
		insert: "links:[[Budget tracker]]",
		makes: "filter",
		meaning: "Notes that link to a note.",
	},
	{
		typed: [{ op: "has:" }, "links"],
		insert: "has:links",
		makes: "filter",
		meaning: "Notes with at least one link.",
	},
	{
		typed: [{ op: "#" }, "garden ", { op: "or" }, " ", { op: "#" }, "home"],
		insert: "#garden or #home",
		meaning: "Either filter. and and or join where you type them; and goes first, brackets group.",
	},
	(f) =>
		f.files
			? {
					typed: [{ op: "kind:" }, "pdf"],
					alt: [{ op: "ext:" }, "docx"],
					insert: "kind:pdf",
					makes: "filter",
					meaning: "Files of one kind, or with one extension.",
				}
			: null,
	(f) => {
		const s = f.scopes[0];
		return s
			? {
					typed: [{ op: "@" }, quoted(s)],
					insert: at(s),
					makes: "scopes",
					meaning: "Only the notes of one of your scopes.",
				}
			: null;
	},
	(f) => {
		const [a, b] = f.scopes;
		return a && b
			? {
					typed: [{ op: "@" }, `${quoted(a)} `, { op: "and" }, " ", { op: "@" }, quoted(b)],
					insert: `${at(a)} and ${at(b)}`,
					makes: "scopes",
					meaning: "Notes in both scopes; or: in either.",
				}
			: null;
	},
];

const DATES: Array<{ name: string; rows: RowOf[] }> = [
	{
		name: "Time back",
		rows: [
			{ typed: [{ op: "edited:" }, "3d"], insert: "edited:3d", makes: "filter" },
			{ typed: [{ op: "created:" }, "2w"], insert: "created:2w", makes: "filter" },
		],
	},
	{
		name: "Before and after",
		rows: [
			{
				typed: [{ op: "date>" }, "2026-03-14"],
				insert: "date>2026-03-14",
				makes: "filter",
				meaning: "By the note's date property, else the day it was made.",
			},
			{ typed: [{ op: "date<" }, "2026-01-01"], insert: "date<2026-01-01", makes: "filter" },
		],
	},
];

/** The Keys tab: your keys in four small groups, each action with its short name; `meaning`: only while it can answer. */
export const KEY_GROUPS: ReadonlyArray<{
	name: string;
	keys: ReadonlyArray<readonly [KeyAction, string, "meaning"?]>;
}> = [
	{
		name: "Open",
		keys: [
			["open", "Open"],
			["openOther", "In a new tab"],
			["split", "To the right"],
		],
	},
	{
		name: "Look",
		keys: [
			["preview", "Preview"],
			["nextHit", "Next hit"],
			["meaning", "Words or meaning", "meaning"],
			["filters", "Filters"],
			["sort", "Sort"],
		],
	},
	{
		name: "Act",
		keys: [
			["actions", "Actions"],
			["copyLink", "Copy link"],
			["create", "Create a note"],
			["insertLink", "Insert a link"],
		],
	},
	{ name: "Explain", keys: [["explain", "Why these results"]] },
];

const made = (rows: readonly RowOf[], f: HelpFacts): Row[] =>
	rows.flatMap((r) => (typeof r === "function" ? (r(f) ?? []) : [r]));

/** A tab's rows and note, with your notes' facts. The Keys tab has no rows (see `KEY_GROUPS`). */
export const tabContent = (tab: HelpTab, f: HelpFacts): TabContent => {
	switch (tab) {
		case "words":
			return {
				groups: [{ rows: made(WORDS, f) }],
				note: { text: "Mix them:", typed: ["kitchen ", { op: "-" }, "draft ", { op: "#" }, "recipe"] },
			};
		case "filters":
			return {
				groups: [{ rows: made(FILTERS, f) }],
				note: { kbd: "Space", text: "after a filter makes it a chip." },
			};
		case "dates":
			return {
				groups: DATES.map((g) => ({ name: g.name, rows: made(g.rows, f) })),
				note: { text: "Units: d day, w week, m month, y year. A number always needs one." },
				oneLine: true,
			};
		case "keys":
			return { groups: [], note: { text: "Your own keys. Change them in Settings › Keys in Jet." } };
	}
};

/** Keys the syntax gives its own meaning, and keys no example should use: never the property row's key. */
const NOT_A_PROPERTY = new Set([
	"tag",
	"tags",
	"alias",
	"aliases",
	"cssclass",
	"cssclasses",
	"path",
	"edited",
	"created",
	"date",
	"links",
	"has",
	"title",
	"kind",
	"ext",
	"in",
	"publish",
	"permalink",
]);

/**
 * The property row's key: `status` when your notes have it, else the key most of your notes have (not one
 * the syntax already means), else null.
 */
export const pickProperty = (keys: Iterable<{ name: string; notes: number }>): string | null => {
	let best: { name: string; notes: number } | null = null;
	for (const k of keys) {
		const low = k.name.toLowerCase();
		if (low === "status") return k.name;
		if (NOT_A_PROPERTY.has(low) || !/^[\p{L}\p{N}_-]+$/u.test(k.name)) continue;
		if (!best || k.notes > best.notes) best = k;
	}
	return best?.name ?? null;
};

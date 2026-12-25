/**
 * The tip under the list: what the piece of syntax at the caret does, in one line. The piece is read as
 * the autocomplete reads it (`pieceAt`), then looked up in one table by its kind. A date is read by the box's
 * own reader, over the piece and the words a date may take after it, and said as its chip says it. A plain
 * word, or nothing typed, has no tip, and is told apart before any lookup (`mayTip`). Pure.
 */
import { type Piece, pieceAt } from "../filters/complete";
import { type When, whenLabel, readWhen } from "../filters/dates";
import { type Filter, findFilters, isWhen } from "../filters/filter";
import type { KeyAction } from "../keys/keymap";
import { MAX_WORDS } from "../query/dates";
import { readPieces } from "../query/pieces";
import { scopeTable } from "../query/scopes";
import { tokenize } from "../query/tokens";
import type { Part } from "./syntax";

/** A tip's words: plain, a word in bold, or a key as you set it. */
export type Said = Array<string | { b: string } | { kbd: KeyAction }>;

export type Tip = { from: number; to: number; piece: Part[]; said: Said };

export type TipFacts = {
	/** A property key your notes use (from what Jet holds). */
	known(key: string): boolean;
	/** Where a word joining scopes is in the text (it is tinted in the box), if one is. */
	scopeOp?: readonly [number, number] | null;
};

type Kind =
	| "tag"
	| "path"
	| "edited"
	| "created"
	| "links"
	| "has"
	| "kind"
	| "ext"
	| "scope"
	| "prop"
	| "date>"
	| "date<";

/** The keys with a meaning of their own. */
const KEYS: Record<string, Kind> = {
	tag: "tag",
	tags: "tag",
	path: "path",
	edited: "edited",
	created: "created",
	links: "links",
	has: "has",
	kind: "kind",
	ext: "ext",
	in: "scope",
};

/** What each kind of filter does: `v` is the value typed, `f` the filter it makes, `key` as typed. */
const SAYS: Record<Kind, (v: string, f: Filter | null, key: string) => Said> = {
	tag: (v) =>
		v ? ["notes with the tag ", { b: `#${v}` }, ", and the tags under it"] : ["a tag, and the tags under it"],
	path: (v) => (v ? ["notes in the folder ", { b: v }] : ["notes in a folder"]),
	// A date that reads is said by `dated`: these are for a value still being typed, or one that is no date.
	edited: () => ["notes edited lately: d day, w week, m month, y year"],
	created: () => ["notes made lately: d day, w week, m month, y year"],
	links: (_v, f) => (f?.kind === "links" ? ["notes that link to ", { b: f.name }] : ["notes that link to a note"]),
	has: () => ["notes with at least one link"],
	kind: (v) => (v ? ["files of the kind ", { b: v }] : ["files of one kind"]),
	ext: (v) => (v ? ["files with the extension ", { b: v }] : ["files with one extension"]),
	scope: () => ["only the notes of a scope"],
	prop: (v, _f, key) => (v ? ["notes whose ", { b: key }, " is ", { b: v }] : ["a property of your notes"]),
	"date>": () => ["notes made after a day: date>2026-03-14"],
	"date<": () => ["notes made before a day: date<2026-01-01"],
};

/** A piece the box may read as a date: a date's key and its colon, or `date>` / `date<`. */
const DATE_PIECE = /^(edited|created|date)(:|[<>])/iu;

/** Whether the tip for this piece reads the words after it too: a date may take several (`edited:past 3 weeks`). */
export const readsOn = (piece: string): boolean => DATE_PIECE.test(piece);

/** No scopes: reading a date never stops at a scope's name (`upToOwn`), so a date reads the same with or without them. */
const NO_SCOPES = scopeTable([]);

/** A date in a sentence, in its chip's words: in the past 3 weeks, in 2025, on 14 Mar 2026, last week. */
const dated = (kind: "edited" | "created", w: When): Said => {
	const pre =
		w.t === "back" ? "in the " : w.t === "at" && !("p" in w.mark) ? (w.mark.d === undefined ? "in " : "on ") : "";
	return [`notes ${kind === "edited" ? "edited" : "made"} ${pre}`, { b: whenLabel(w) }];
};

/**
 * A date piece's tip, read as the box reads it: the piece and at most the words a date takes after it (one more
 * for a key spaced from its value, `edited: past 3 weeks`). A date that reads covers its words; one still being
 * typed, or no date, has the key's own tip. Null when the box reads no date here (`date:` and a property's value).
 */
const dateTip = (text: string, at: Piece, known: (key: string) => boolean): Tip | null => {
	const lead = DATE_PIECE.exec(at.piece);
	if (!lead) return null;
	const rest = text.slice(at.from);
	const first = readPieces(rest, tokenize(rest).slice(0, MAX_WORDS + 1), { known, table: NO_SCOPES }).tokens[0];
	if (first?.t !== "piece" || first.from !== 0) return null;
	const op = lead[0];
	const read = first.read;
	if (read.t === "filter" && isWhen(read.filter)) {
		const when = readWhen(read.filter.when);
		const value = rest.slice(op.length, first.to);
		if (when)
			return {
				from: at.from,
				to: at.from + first.to,
				piece: [{ op }, ...(value ? [value] : [])],
				said: dated(read.filter.kind, when),
			};
	}
	if (read.t !== "miss" || read.of !== "date") return null;
	const key = (lead[1] ?? "").toLowerCase();
	const kind: Kind = lead[2] === ">" ? "date>" : lead[2] === "<" ? "date<" : key === "edited" ? "edited" : "created";
	const value = at.piece.slice(op.length);
	return { from: at.from, to: at.to, piece: [{ op }, ...(value ? [value] : [])], said: SAYS[kind]("", null, key) };
};

const KEY_PIECE = /^([^\s:"[\]#@]+):(.*)$/su;

/** The value without its quotes or brackets, as the chip says it. */
const bare = (v: string): string =>
	v
		.replace(/^"|"$/gu, "")
		.replace(/^\[\[|\]\]$/gu, "")
		.trim();

/** A filter piece's tip (`#tag`, `key:value`, `@scope`, `date>…`), or null. */
const filterTip = (piece: string, known: (key: string) => boolean): { op: string; kind: Kind; rest: string } | null => {
	if (piece.startsWith("#")) return { op: "#", kind: "tag", rest: piece.slice(1) };
	if (piece.startsWith("@")) return { op: "@", kind: "scope", rest: piece.slice(1) };
	const date = /^date([<>])/u.exec(piece);
	if (date) return { op: date[0], kind: date[1] === ">" ? "date>" : "date<", rest: piece.slice(5) };
	const m = KEY_PIECE.exec(piece);
	if (!m) return null;
	const key = m[1] ?? "";
	const kind = KEYS[key.toLowerCase()] ?? (known(key) ? "prop" : null);
	return kind ? { op: `${key}:`, kind, rest: m[2] ?? "" } : null;
};

/** The quoted phrase around the caret (a quote that opens a filter's value is not one), or null. */
const phraseAt = (text: string, caret: number): [number, number] | null => {
	let open = -1;
	for (let i = 0; i < text.length; i++) {
		if (text[i] !== '"') continue;
		if (open < 0) {
			// `key:"…"` is a value: skipped to its closing quote.
			if (text[i - 1] === ":") {
				const close = text.indexOf('"', i + 1);
				if (close < 0) return null;
				i = close;
				continue;
			}
			open = i;
		} else {
			if (caret > open && caret <= i) return [open, i + 1];
			open = -1;
		}
		if (open > caret) return null;
	}
	return open >= 0 && caret > open ? [open, text.length] : null;
};

/**
 * Whether the piece at the caret can have a tip at all. A plain word, the piece most typed, cannot: it is told
 * apart by its first letters, before anything is looked up.
 */
export const mayTip = (piece: string, text: string): boolean => {
	if (!piece) return false;
	const c = piece[0];
	if (c === "#" || c === "@" || c === "-" || piece.includes(":") || text.includes('"')) return true;
	if (piece.startsWith("date<") || piece.startsWith("date>")) return true;
	if (piece.length > 3) return false;
	const w = piece.toLowerCase();
	return w === "or" || w === "and";
};

/**
 * What the piece of syntax at the caret does, or null for a plain word or nothing. `at` is the piece as the
 * window already read it, if it did.
 */
export const tipAt = (text: string, caret: number, facts: TipFacts, at: Piece = pieceAt(text, caret)): Tip | null => {
	const { from, to, piece } = at;
	if (!mayTip(piece, text)) return null;
	const date = dateTip(text, at, (k) => facts.known(k));
	if (date) return date;
	const f = filterTip(piece, (k) => facts.known(k));
	if (f) {
		const filter = findFilters(`${piece} `, (k) => KEYS[k.toLowerCase()] !== undefined || facts.known(k))[0];
		const said = SAYS[f.kind](bare(f.rest), filter?.filter ?? null, f.op.slice(0, -1));
		return { from, to, piece: [{ op: f.op }, ...(f.rest ? [f.rest] : [])], said };
	}
	const phrase = phraseAt(text, caret);
	if (phrase) {
		const [a, b] = phrase;
		const inner = text.slice(a + 1, text[b - 1] === '"' && b - 1 > a ? b - 1 : b);
		const closed = text[b - 1] === '"' && b - 1 > a;
		return {
			from: a,
			to: b,
			piece: [{ op: '"' }, inner, ...(closed ? [{ op: '"' }] : [])],
			said: ["these words together, in this order"],
		};
	}
	if (piece.length > 1 && piece.startsWith("-") && piece[1] !== "-") {
		const word = bare(piece.slice(1));
		return {
			from,
			to,
			piece: [{ op: "-" }, piece.slice(1)],
			said: ["leaves out notes with the word ", { b: word }],
		};
	}
	const word = piece.toLowerCase();
	const op = facts.scopeOp;
	if ((word === "and" || word === "or") && op && from < op[1] && to > op[0])
		return {
			from,
			to,
			piece: [{ op: piece }],
			said: [word === "and" ? "notes in both scopes" : "notes in either scope"],
		};
	if (word === "or")
		return {
			from,
			to,
			piece: [{ op: piece }],
			said: ["either side; between words alone, ", { kbd: "accept" }, " writes the brackets"],
		};
	return null;
};

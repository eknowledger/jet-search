/**
 * What the reader makes of the search box's text: its tokens in text order, and the tree they join into.
 */
import type { Filter } from "../filters/filter";
import type { ScopeName } from "./scopes";

/** A stretch of the text, `from` included, `to` left out. */
export type Span = { from: number; to: number };

/** What a finished piece keeps: a filter's notes, or a scope's (`in:` and `@` typed, or an Auto scope's name). */
export type Reading =
	| { t: "filter"; filter: Filter }
	| {
			t: "scope";
			scopes: readonly ScopeName[];
			how: "in" | "name";
			/** It names one scope, and another scope has its name: its chip says its kind too. */
			shared?: true;
	  };

/** A date that does not read, or an `in:` that names no scope; a near miss's fix replaces `from`–`to`. */
export type Miss = { t: "miss"; of: "date" | "scope"; fix?: { from: number; to: number; text: string } };

/**
 * How an `and` or `or` acts: `on` joins what is on either side; `offer` stays a word (between plain words at the
 * top, until ⇥ writes the brackets); `dangling` has nothing to join on one side and is left out.
 */
export type JoinState = "on" | "offer" | "dangling";

/** Where a token is, and how deep in brackets (a bracket counts at the depth outside it). */
type At = { from: number; to: number; depth: number };

export type Token =
	/** A word as typed: a quoted phrase with its quotes, a left-out `-word`. */
	| (At & { t: "word"; text: string })
	/**
	 * A filter or scope, or a miss. `finished`: not being typed (a filter being typed is not searched yet; a scope being typed is, as its words). `head`: while a
	 * longer date is typed, the part of it already read.
	 */
	| (At & { t: "piece"; read: Reading | Miss; finished: boolean; head?: { to: number; read: Reading } })
	| (At & { t: "join"; op: "and" | "or"; state: JoinState })
	| (At & { t: "open" })
	/** `stray`: it closes no `(` before it, and is left out. */
	| (At & { t: "close"; stray?: true });

/** A Suggest scope's name among the words: ⇥ would make it a scope. */
export type Suggestion = { from: number; to: number; scopes: readonly ScopeName[] };

/**
 * The search as a tree: `and` binds closer than `or`, brackets group. `offer`: a joiner read as a word. `scopes`:
 * scopes side by side merged, as the setting joins them.
 */
export type Node =
	/** A word as typed, an offered joiner, or a finished miss (searched as the text it is). */
	| { t: "word"; text: string; from: number; to: number; offer?: true }
	| { t: "piece"; read: Reading; from: number; to: number }
	| { t: "and"; all: Node[] }
	| { t: "or"; alts: Node[]; scopes?: true }
	| { t: "group"; e: Node };

export type Read = {
	text: string;
	tokens: Token[];
	tree: Node | null;
	suggest: Suggestion[];
	/** A piece is being typed. */
	typing: boolean;
	/** The first `)` that closes no `(`, or null: said on the line, and left out of the search. */
	stray: Span | null;
};

/**
 * The search box's reader, pure and without state: the text, the vault's keys and scopes, and the span being
 * typed in, to the tokens and the tree. It runs once per change of the text. The context is made once, when the
 * keys, scopes or settings change, so a keystroke never builds a table.
 */
import { settle } from "./joins";
import { readPieces } from "./pieces";
import { type ScopeName, type ScopeTable, scopeTable } from "./scopes";
import { tokenize } from "./tokens";
import { treeOf } from "./tree";
import type { Read, Span, Token } from "./types";

export type ReaderSetup = {
	/** Whether your notes use a property key (`status:draft` is a filter only then). */
	known: (key: string) => boolean;
	scopes: readonly ScopeName[];
	/** How scopes side by side, with no joiner typed between them, join. */
	scopeJoin: "any" | "all";
};

export type ReaderContext = {
	readonly known: (key: string) => boolean;
	readonly table: ScopeTable;
	readonly scopeJoin: "any" | "all";
};

export const readerContext = (s: ReaderSetup): ReaderContext => ({
	known: s.known,
	table: scopeTable(s.scopes),
	scopeJoin: s.scopeJoin,
});

/** `open`: the piece under the caret, still being typed (the editor says which); it is not searched yet. */
export const readSearch = (text: string, ctx: ReaderContext, open?: Span): Read => {
	const { tokens, suggest } = readPieces(text, tokenize(text), ctx, open);
	settle(tokens);
	let typing = false;
	let misses = 0;
	for (const t of tokens)
		if (t.t === "piece") {
			if (!t.finished) typing = true;
			else if (t.read.t === "miss") misses++;
		}
	const stray = strayClose(tokens);
	if (stray) misses++;
	return { text, tokens, tree: treeOf(text, tokens, ctx.scopeJoin), suggest, typing, misses, stray };
};

/** The first `)` that closes no `(` before it. A `(` still open reads to the end, as it does while typed. */
const strayClose = (tokens: readonly Token[]): Span | null => {
	let depth = 0;
	for (const t of tokens)
		if (t.t === "open") depth++;
		else if (t.t === "close") {
			if (depth === 0) return { from: t.from, to: t.to };
			depth--;
		}
	return null;
};

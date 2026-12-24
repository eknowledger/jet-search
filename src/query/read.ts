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
	const typing = tokens.some((t) => t.t === "piece" && !t.finished);
	return { text, tokens, tree: treeOf(text, tokens, ctx.scopeJoin), suggest, typing, stray: strayClose(tokens) };
};

/** The first `)` that closes no `(` before it (`settle` marks them). A `(` still open reads to the end, as while typed. */
const strayClose = (tokens: readonly Token[]): Span | null => {
	const t = tokens.find((x) => x.t === "close" && x.stray);
	return t ? { from: t.from, to: t.to } : null;
};

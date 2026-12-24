/**
 * What the window's scope keys write into the search's text, pure: each is one change of the text, and the reading
 * of the text says the rest (the chips, where the search runs, what the line says). ⇥ on the Suggest scopes'
 * names, a scope written at the end (the bar's In menu, the empty state's row), the next scope of a name several
 * share, Keep as a word, and widen. With Switch on, a scope Jet writes takes the scopes the search was in out, in
 * the same change.
 */
import { compact } from "../scopes/names";
import { adding, applyAll, type Edit, naming, replacing, scopeText, topScopes, withoutScopes } from "./edit";
import type { ReaderContext } from "./read";
import type { ScopeName } from "./scopes";
import type { Node, Read, Token } from "./types";

type Piece = Extract<Token, { t: "piece" }>;

/** An edit that ends the text gets a space after what it writes, so what is typed next is not part of it. */
const ended = (r: Read, e: Edit | null): Edit | null =>
	e && e.to === r.text.length ? { ...e, insert: `${e.insert} ` } : e;

const isScope = (t: Token): t is Piece => t.t === "piece" && t.finished && t.read.t === "scope";

/** The scopes the search is in, taken out: what Switch does when Jet writes another. */
const switched = (r: Read, ctx: ReaderContext): Edit[] => withoutScopes(r, ctx, (_p, top) => top);

/**
 * ⇥ on the names: `in:Name` in place of each; `swap`, the scopes the search was in go in the same change. A name the
 * text ends with once they are out gets a space after it, so what is typed next is not part of it.
 */
export const namesWritten = (r: Read, ctx: ReaderContext, swap: boolean): Edit[] => {
	const names = naming(r, ctx);
	const out = swap ? switched(r, ctx) : [];
	const last = names.at(-1);
	if (!out.length || !last || /\s$/u.test(last.insert)) return [...out, ...names];
	const text = applyAll(r.text, [...out, ...names]);
	const ends = text.endsWith(last.insert);
	return [...out, ...names.slice(0, -1), ends ? { ...last, insert: `${last.insert} ` } : last];
};

/**
 * A scope written at the end, finished (the bar's In menu, the empty state's row, ⇥ on the open note's scope);
 * `swap`, the scopes the search was in go in the same change. One of several scopes that share a name is written
 * with its kind, so the one picked is the one searched, as the `@` list writes it.
 */
export const scopeWritten = (
	r: Read | null,
	s: { name: string; kind: string },
	ctx: ReaderContext,
	swap: boolean,
): Edit[] => {
	const text = r?.text ?? "";
	const out = swap && r ? switched(r, ctx) : [];
	const add = adding(applyAll(text, out), scopeText(s, named(ctx, s.name).length > 1));
	return [...out, { from: text.length, to: text.length, insert: add.insert }];
};

/** A scope chip whose name other scopes share: every scope of that name, and which one it names now (-1: all). */
export type Shared = { piece: Piece; name: string; all: readonly ScopeName[]; at: number };

/** The scopes named exactly `name` (not by an alias), in the order the scopes are listed. */
const named = (ctx: ReaderContext, name: string): ScopeName[] => {
	const key = compact(name);
	return (ctx.table.explicit.get(key) ?? []).filter((s) => compact(s.name) === key);
};

/**
 * The scope chip ⇥ moves through the scopes of its name: the last one before the caret, else the first. Null when
 * no chip's name is shared.
 */
export const sharedAt = (r: Read, ctx: ReaderContext, caret: number): Shared | null => {
	let found: Shared | null = null;
	for (const t of r.tokens) {
		if (!isScope(t) || t.read.t !== "scope") continue;
		const first = t.read.scopes[0];
		if (!first) continue;
		const all = named(ctx, first.name);
		if (all.length < 2) continue;
		const one = t.read.scopes.length === 1;
		const s: Shared = { piece: t, name: first.name, all, at: one ? all.indexOf(first) : -1 };
		if (!found || t.from < caret) found = s;
		if (t.from >= caret) break;
	}
	return found;
};

/** Where `step` goes from the scope the chip names now: all of them, then each in turn, then all again. */
const nextOf = (s: Shared, step: number): number => {
	const n = s.all.length + 1;
	return ((((s.at + 1 + step) % n) + n) % n) - 1;
};

/** ⇥ (or ⇧⇥, `step` -1) on a shared name: the next scope of it, written in the chip's place. */
export const cycled = (r: Read, s: Shared, step: number): Edit | null => {
	const next = nextOf(s, step);
	const to = next < 0 ? null : (s.all[next] ?? null);
	return ended(r, replacing(r, s.piece.from, to ? scopeText(to, true) : scopeText({ name: s.name, kind: "" })));
};

/** What ⇥ on a shared name makes: `Only Photography (Area)`, the kind as the line says it, or every scope again. */
export const cycleSaid = (s: Shared, step = 1): string => {
	const next = s.all[nextOf(s, step)];
	return next ? `Only ${next.name}${next.kind ? ` (${next.kind})` : ""}` : `Any ${s.name}`;
};

/** ⌫ on a selected chip of an Auto scope's name: the name as a quoted word in its place (no scope). */
export const keptAsWord = (r: Read, from: number): Edit | null => {
	const t = r.tokens.find((x) => x.t === "piece" && x.from === from);
	if (!t || !isScope(t) || t.read.t !== "scope" || t.read.how !== "name") return null;
	return ended(r, { from: t.from, to: t.to, insert: `"${r.text.slice(t.from, t.to).replace(/"/gu, "")}"` });
};

/** The chip at `from` is an Auto scope's name (⌫ on it, selected, keeps it as a word). */
export const autoChip = (r: Read | null, from: number | null): boolean => {
	const t = from === null ? undefined : r?.tokens.find((x) => x.t === "piece" && x.from === from);
	return !!t && isScope(t) && t.read.t === "scope" && t.read.how === "name";
};

/** ⇧⇧: every scope piece out, with its joiner, in one change; null when the text holds none. */
export const widened = (r: Read, ctx: ReaderContext): Edit[] | null =>
	r.tokens.some(isScope) ? withoutScopes(r, ctx, () => true) : null;

/** The scopes the whole search is in, as the reader has them (each piece's first scope), first typed first. */
export const scopesIn = (r: Read | null): ScopeName[] =>
	r ? topScopes(r).flatMap((t) => (t.read.t === "scope" && t.read.scopes[0] ? [t.read.scopes[0]] : [])) : [];

/** The scopes of a reading in words, its other parts left out: `in Atlas or Amber Studio`; null with none. */
export const scopesSaid = (r: Read | null): string | null => {
	/** A part's scopes, and the joiner they are joined by at its top (none: one scope). */
	const say = (n: Node): { text: string; op?: "and" | "or" } | null => {
		switch (n.t) {
			case "word":
				return null;
			case "piece":
				return n.read.t === "scope" && n.read.scopes[0] ? { text: n.read.scopes[0].name } : null;
			case "group":
				return say(n.e);
			case "and":
			case "or": {
				const op = n.t;
				const parts = (op === "and" ? n.all : n.alts).map(say).filter((x) => !!x);
				if (parts.length < 2) return parts[0] ?? null;
				// An and inside an or, or an or inside an and, in brackets.
				const text = parts.map((x) => (x.op && x.op !== op ? `(${x.text})` : x.text)).join(` ${op} `);
				return { text, op };
			}
		}
	};
	const s = r?.tree ? say(r.tree) : null;
	return s ? `in ${s.text}` : null;
};

/** The `and` or `or` at `[from, to)` joins two scopes (the tip says so). */
export const scopeJoinAt = (r: Read | null, at: number): readonly [number, number] | null => {
	const ts = r?.tokens ?? [];
	const k = ts.findIndex((t) => t.t === "join" && t.from <= at && at <= t.to);
	const j = ts[k];
	const before = ts[k - 1];
	const after = ts[k + 1];
	return j && before && after && isScope(before) && isScope(after) ? [j.from, j.to] : null;
};

/**
 * Edits of the search's text, pure: what a button, a chip's ×, or a key writes. Each keeps what is left reading
 * as it did: a piece goes with the joiner that joined it, and brackets left empty go too.
 */
import { beside } from "./joins";
import { type ReaderContext, readSearch } from "./read";
import { explicitAt } from "./scopes";
import { tokenize } from "./tokens";
import type { Node, Read, Token } from "./types";

/** Replace `from`–`to` with `insert`. */
export type Edit = { from: number; to: number; insert: string };

export const apply = (text: string, e: Edit): string => text.slice(0, e.from) + e.insert + text.slice(e.to);

/** Takes out the piece that starts at `from`, with its joiner; null when no piece starts there. */
export const removing = (r: Read, from: number): Edit | null => {
	const ts = r.tokens;
	const i = ts.findIndex((t) => t.t === "piece" && t.from === from);
	if (i < 0) return null;
	// Brackets around it alone (however many) go with it; then the joiner that joined them.
	let i0 = i;
	let i1 = i;
	while (ts[i0 - 1]?.t === "open" && ts[i1 + 1]?.t === "close") {
		i0--;
		i1++;
	}
	// The joiner beside it, past a `)` that closes nothing (it reads as nothing, and goes with the joiner).
	const prev = beside(ts, i0, -1);
	const next = beside(ts, i1, 1);
	const text = r.text;
	let a = ts[i0]?.from ?? from;
	let b = ts[i1]?.to ?? from;
	if (prev?.t === "join") a = prev.from;
	else if (next?.t === "join") b = next.to;
	// One space goes with it: the one after it, or the one before it at the end of the text or of a bracket.
	if (text[b] === " ") b++;
	else if (b === text.length) while (a > 0 && text[a - 1] === " ") a--;
	else if (text[b] === ")" && text[a - 1] === " ") a--;
	return { from: a, to: b, insert: "" };
};

/**
 * Adds `piece` at the end, after a space; a space after it too, so it is finished, unless `open` (a key whose
 * value list is to come next).
 */
export const adding = (text: string, piece: string, open = false): Edit => {
	const lead = text && !/\s$/u.test(text) ? " " : "";
	return { from: text.length, to: text.length, insert: `${lead}${piece}${open ? "" : " "}` };
};

/** Writes `piece` in place of the piece that starts at `from`; null when no piece starts there. */
export const replacing = (r: Read, from: number, piece: string): Edit | null => {
	const t = r.tokens.find((x) => x.t === "piece" && x.from === from);
	return t ? { from: t.from, to: t.to, insert: piece } : null;
};

const hasPiece = (n: Node): boolean =>
	n.t === "piece" ||
	(n.t === "group" ? hasPiece(n.e) : n.t === "and" ? n.all.some(hasPiece) : n.t === "or" && n.alts.some(hasPiece));

const isScope = (n: Node | undefined): boolean => n?.t === "piece" && n.read.t === "scope";

/** Where a part of the tree starts in the text. */
const startOf = (n: Node): number =>
	n.t === "word" || n.t === "piece"
		? n.from
		: n.t === "group"
			? startOf(n.e)
			: Math.min(...(n.t === "and" ? n.all : n.alts).map(startOf));

/** A part of the tree written back as text: a space for `and` (written where two scopes meet), brackets for groups. */
const written = (text: string, n: Node): string => {
	switch (n.t) {
		case "word": {
			// A quote left open is closed (a phrase's, or a value's: `in:"Cobalt Re`), so a bracket written after it
			// is not read as part of it.
			const w = text.slice(n.from, n.to);
			return (w.split('"').length - 1) % 2 ? `${w}"` : w;
		}
		case "piece":
			return text.slice(n.from, n.to);
		case "group":
			return `(${written(text, n.e)})`;
		case "or":
			return n.alts.map((a) => written(text, a)).join(n.scopes ? " " : " or ");
		case "and": {
			// Each part where it was typed: scopes merged into one choice (side by side, no and typed between them)
			// go back to their own places, so what stood between them still does. A scope after another it was not
			// merged with gets its and written.
			const out: Array<{ n: Node; and: boolean }> = [];
			let seen = false;
			for (const a of n.all) {
				const group = a.t === "or" && a.scopes ? a.alts : isScope(a) ? [a] : null;
				if (!group) out.push({ n: a, and: false });
				else group.forEach((g, i) => out.push({ n: g, and: i === 0 && seen }));
				seen ||= !!group;
			}
			out.sort((x, y) => startOf(x.n) - startOf(y.n));
			return out.map((x) => (x.and ? "and " : "") + written(text, x.n)).join(" ");
		}
	}
};

/**
 * The search's filters as text, the words that only rank left out: what "Persist filters" keeps. What a note must
 * have stays as written, a choice or a group with its words too; a piece being typed goes, and a miss, which is
 * text, goes with the words at the top.
 */
export const filtersOnly = (r: Read): string => {
	const t = r.tree;
	if (!t) return "";
	// An or of words alone joins only beside a bracket or a filter: kept alone, it is written in brackets.
	if (t.t === "or" && !hasPiece(t)) return written(r.text, { t: "group", e: t });
	const parts = (t.t === "and" ? t.all : [t]).filter((n) => n.t !== "word");
	return written(r.text, { t: "and", all: parts });
};

/**
 * A scope as Jet writes it: `in:` and its own name, in quotes when the name holds a space, a quote, a bracket or a
 * colon (a quote in a name is dropped), or when `closed` says the words after it must not be read as part of it.
 * `shared`: another scope has its name, so it is written `"Name Kind"`, which names this one alone.
 */
export const scopeText = (s: { name: string; kind: string }, shared = false, closed = false): string => {
	const name = (shared && s.kind ? `${s.name} ${s.kind}` : s.name).replace(/"/gu, "").trim();
	return closed || /[\s():]/u.test(name) ? `in:"${name}"` : `in:${name}`;
};

/** The edits applied in order of place: each `from`–`to` is in the text before any of them. */
export const applyAll = (text: string, edits: readonly Edit[]): string => {
	let out = "";
	let at = 0;
	for (const e of [...edits].sort((a, b) => a.from - b.from)) {
		out += text.slice(at, e.from) + e.insert;
		at = e.to;
	}
	return out + text.slice(at);
};

/**
 * ⇥ on the Suggest scopes' names among the words: `in:Name` in place of each, as one change. A name several scopes
 * share is written once, and names them all, as Auto would read it there. Quoted when the words after it would
 * otherwise be read as part of the name (`in:"Photography" area`, with a scope Photography Area).
 */
export const naming = (r: Read, ctx: ReaderContext): Edit[] =>
	r.suggest.map((s) => {
		const names = [...new Set(s.scopes.map((x) => x.name))];
		// Scopes sharing an alias but not a name: the alias as typed names them all.
		const name = names.length === 1 ? (names[0] as string) : r.text.slice(s.from, s.to);
		const open = scopeText({ name, kind: "" });
		const after = followWords(r.text, s.to);
		// The longest run of words naming a scope is read after `in:`: one taken would make it another scope.
		const takes = (explicitAt(ctx.table, open.slice(3), after)?.n ?? 0) > 0;
		return { from: s.from, to: s.to, insert: takes ? scopeText({ name, kind: "" }, false, true) : open };
	});

/** The words after `at`, up to a bracket, as typed. */
const followWords = (text: string, at: number): string[] => {
	const out: string[] = [];
	for (const r of tokenize(text.slice(at))) {
		if (r.t !== "word") break;
		out.push(text.slice(at + r.from, at + r.to));
	}
	return out;
};

/**
 * The scope pieces `which` picks, taken out of the text with their joiners, as each ⌘⌫ would take one (brackets left
 * empty go too), in one change: the text is read again after each, and the edits are given in the places of the text
 * before any of them. `which` gets each piece and whether it is at the top (a scope the whole search is in).
 */
export const withoutScopes = (
	r: Read,
	ctx: ReaderContext,
	which: (p: Extract<Token, { t: "piece" }>, top: boolean) => boolean,
): Edit[] => {
	// What has gone, in the places of the first text: sorted, apart.
	let gone: Array<[number, number]> = [];
	const first = (pos: number): number => {
		let o = pos;
		for (const [a, b] of gone) if (a <= o) o += b - a;
		return o;
	};
	const tops = new Set(topScopes(r).map((t) => t.from));
	// The pieces picked, by where they are in the first text.
	const picked = new Set(
		r.tokens.flatMap((t) =>
			t.t === "piece" && t.read.t === "scope" && which(t, tops.has(t.from)) ? [t.from] : [],
		),
	);
	let now = r;
	for (;;) {
		const t = [...now.tokens].reverse().find((x) => x.t === "piece" && picked.has(first(x.from)));
		const e = t && removing(now, t.from);
		if (!t || !e) break;
		picked.delete(first(t.from));
		const [a, b] = [first(e.from), first(e.to)];
		gone = merge([...gone, [a, b]]);
		now = readSearch(apply(now.text, e), ctx);
	}
	return gone.map(([from, to]) => ({ from, to, insert: "" }));
};

/** Ranges joined where they touch or overlap, in order. */
const merge = (xs: Array<[number, number]>): Array<[number, number]> => {
	const out: Array<[number, number]> = [];
	for (const [a, b] of [...xs].sort((x, y) => x[0] - y[0])) {
		const last = out.at(-1);
		if (last && a <= last[1]) last[1] = Math.max(last[1], b);
		else out.push([a, b]);
	}
	return out;
};

/**
 * The scope pieces the whole search is in: at the top, alone or side by side, or in brackets of scopes alone; not
 * one side of an or with something else.
 */
export const topScopes = (r: Read): Array<Extract<Token, { t: "piece" }>> => {
	const t = r.tree;
	if (!t) return [];
	const at = new Set<number>();
	const part = (n: Node): boolean =>
		n.t === "piece"
			? n.read.t === "scope"
			: n.t === "group"
				? part(n.e)
				: n.t === "or"
					? n.alts.every(part)
					: n.t === "and" && n.all.every(part);
	const take = (n: Node): void => {
		if (n.t === "piece") at.add(n.from);
		else if (n.t === "group") take(n.e);
		else for (const x of n.t === "or" ? n.alts : n.t === "and" ? n.all : []) take(x);
	};
	for (const n of t.t === "and" ? t.all : [t]) if (part(n)) take(n);
	return r.tokens.filter((x): x is Extract<Token, { t: "piece" }> => x.t === "piece" && at.has(x.from));
};

/**
 * The scopes the whole search is in, joined by `op`, as one change: written side by side where the first of them
 * was, with `op` between each two (`in:Atlas and in:Cobalt`); an or beside other parts of the search goes in
 * brackets, so it stays one choice (`(in:Atlas or in:Cobalt) tiles`). The rest of the text stays as it is. None
 * with fewer than two such scopes.
 */
export const scopesJoined = (r: Read, op: "and" | "or", ctx: ReaderContext): Edit[] => {
	const tops = topScopes(r);
	const first = tops[0];
	if (!first || tops.length < 2) return [];
	const keep = new Set(tops.map((t) => t.from));
	const out = withoutScopes(r, ctx, (p) => keep.has(p.from));
	const left = applyAll(r.text, out);
	// Where the first one was, in the text left: before it, the text that is not gone.
	const lead = out.filter((e) => e.to <= first.from).reduce((n, e) => n + e.to - e.from, 0);
	const gone = out.find((e) => e.from <= first.from && first.from < e.to);
	const at = Math.min(left.length, (gone ? gone.from : first.from) - lead);
	const joined = tops.map((t) => r.text.slice(t.from, t.to)).join(` ${op} `);
	const rest = left.trim().length > 0;
	const piece = op === "or" && rest ? `(${joined})` : joined;
	const before = at > 0 && !/\s$/u.test(left.slice(0, at)) ? " " : "";
	const after = at < left.length && !/^\s/u.test(left.slice(at)) ? " " : "";
	return [diff(r.text, left.slice(0, at) + before + piece + after + left.slice(at))];
};

/** One edit from `a` to `b`: what differs between what they start and end with. */
const diff = (a: string, b: string): Edit => {
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	let j = 0;
	while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
	return { from: i, to: a.length - j, insert: b.slice(i, b.length - j) };
};

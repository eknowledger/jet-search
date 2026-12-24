/**
 * Edits of the search's text, pure: what a button, a chip's ×, or a key writes. Each keeps what is left reading
 * as it did: a piece goes with the joiner that joined it, and brackets left empty go too.
 */
import { beside } from "./joins";
import type { Node, Read } from "./types";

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

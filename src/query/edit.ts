/**
 * Edits of the search's text, pure: what a button, a chip's ×, or a key writes. Each keeps what is left reading
 * as it did: a piece goes with the joiner that joined it, and brackets left empty go too.
 */
import type { Node, Read } from "./types";

/** Replace `from`–`to` with `insert`. */
export type Edit = { from: number; to: number; insert: string };

export const apply = (text: string, e: Edit): string => text.slice(0, e.from) + e.insert + text.slice(e.to);

/** Takes out the piece that starts at `from`, with its joiner; null when no piece starts there. */
export const removing = (r: Read, from: number): Edit | null => {
	const i = r.tokens.findIndex((t) => t.t === "piece" && t.from === from);
	const t = r.tokens[i];
	if (!t) return null;
	const prev = r.tokens[i - 1];
	const next = r.tokens[i + 1];
	const text = r.text;
	let a = t.from;
	let b = t.to;
	if (prev?.t === "open" && next?.t === "close") {
		// Brackets around it alone go with it.
		a = prev.from;
		b = next.to;
	} else if (prev?.t === "join") a = prev.from;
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

const isScope = (n: Node | undefined): boolean => n?.t === "piece" && n.read.t === "scope";

/** A part of the tree written back as text: a space for `and` (written where two scopes meet), brackets for groups. */
const written = (text: string, n: Node): string => {
	switch (n.t) {
		case "word":
		case "piece":
			return text.slice(n.from, n.to);
		case "group":
			return `(${written(text, n.e)})`;
		case "or":
			return n.alts.map((a) => written(text, a)).join(n.scopes ? " " : " or ");
		case "and":
			return n.all
				.map((a, i) => (i && isScope(a) && isScope(n.all[i - 1]) ? "and " : "") + written(text, a))
				.join(" ");
	}
};

/**
 * The search's filters as text, the words that only rank left out: what "Persist filters" keeps. What a note must
 * have stays as written, a choice or a group with its words too; a miss and a piece being typed go.
 */
export const filtersOnly = (r: Read): string => {
	const t = r.tree;
	if (!t) return "";
	const parts = (t.t === "and" ? t.all : [t]).filter((n) => n.t !== "word");
	return written(r.text, { t: "and", all: parts });
};

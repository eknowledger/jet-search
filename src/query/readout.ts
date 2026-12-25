/**
 * How Jet reads the search, for the line under the box, pure: what must hold, then the words that only rank. One
 * model for both styles of the line, the icons and the sentence, so they always agree; the sentence is drawn
 * here, the icons by the box. Also the words alone, for search by meaning and the preview.
 */
import { filterLabel } from "../filters/filter";
import type { Node, Read, Reading } from "./types";

/** The kinds of term, each with its own icon. */
export type TermKind = "scope" | "tag" | "date" | "property" | "word" | "path" | "link" | "title" | "kind" | "ext";

/**
 * One term: its kind, the key word the sentence says (`tagged`, `in`, `edited`, `status`), and its value. An icon
 * says the kind; `keyOnIcon`: the key is still needed beside it (edited or created, which property).
 */
export type Term = {
	t: "term";
	kind: TermKind;
	key: string;
	value: string;
	keyOnIcon: boolean;
	/** A word as typed: a phrase keeps its quotes here, not in `value`. */
	text?: string;
	phrase?: true;
	/** A left-out word (`-draft`): it keeps notes out; `value` is the word without its minus. */
	out?: true;
	/** An `and`/`or` read as a word, until ⇥ joins with it. */
	offer?: true;
	/** A scope's kind, beside its name where another scope has that name too. */
	sub?: string;
};

export type Say = Term | { t: "and" | "or"; items: Say[] };

/**
 * `must`: what a note must have, joined by and; `ranked`: the words at the top, which only rank. `whole`: the search
 * is one or-choice or group, so `must` is a single part not joined to anything.
 */
export type Readout = { must: Say[]; ranked: Term[]; whole: boolean };

export const termOf = (r: Reading): Term => {
	if (r.t === "scope") {
		const sub = r.shared ? r.scopes[0]?.kind : "";
		return {
			t: "term",
			kind: "scope",
			key: "in",
			value: r.scopes[0]?.name ?? "",
			keyOnIcon: false,
			...(sub ? { sub } : {}),
		};
	}
	const f = r.filter;
	const [head, value] = filterLabel(f);
	switch (f.kind) {
		case "tag":
			return { t: "term", kind: "tag", key: "tagged", value, keyOnIcon: false };
		case "edited":
		case "created":
			return { t: "term", kind: "date", key: head, value, keyOnIcon: true };
		case "prop":
			return { t: "term", kind: "property", key: head, value, keyOnIcon: true };
		case "path":
			return { t: "term", kind: "path", key: head, value, keyOnIcon: false };
		case "links":
		case "haslink":
			return { t: "term", kind: "link", key: head, value, keyOnIcon: false };
		case "title":
			return { t: "term", kind: "title", key: head, value, keyOnIcon: false };
		case "kind":
		case "ext":
			return { t: "term", kind: f.kind, key: head, value, keyOnIcon: false };
		default:
			return { t: "term", kind: "property", key: head, value, keyOnIcon: true };
	}
};

/**
 * A left-out word, as the search reads one: `-draft`. A lone `-` is one not typed yet, no word at all; before a
 * quote (`-"floor tiles"`) the minus is dropped and the phrase searched.
 */
export const leftOut = (w: string): boolean => w.length > 1 && w.startsWith("-") && w[1] !== '"';

const wordTerm = (n: Extract<Node, { t: "word" }>): Term => {
	const out = leftOut(n.text);
	const phrase = n.text.startsWith('"');
	return {
		t: "term",
		kind: "word",
		key: "",
		value: out ? n.text.slice(1) : phrase ? n.text.replace(/^"|"$/gu, "") : n.text,
		keyOnIcon: false,
		text: n.text,
		...(phrase ? { phrase: true as const } : {}),
		...(out ? { out: true as const } : {}),
		...(n.offer ? { offer: true as const } : {}),
	};
};

const sayOf = (n: Node): Say => {
	switch (n.t) {
		case "word":
			return wordTerm(n);
		case "piece":
			return termOf(n.read);
		case "group":
			return sayOf(n.e);
		case "and":
			return { t: "and", items: n.all.map(sayOf) };
		case "or":
			return { t: "or", items: n.alts.map(sayOf) };
	}
};

export const readout = (r: Read): Readout | null => {
	const tree = r.tree;
	if (!tree) return null;
	if (tree.t === "or" || tree.t === "group") return { must: [sayOf(tree)], ranked: [], whole: true };
	const must: Say[] = [];
	const ranked: Term[] = [];
	for (const n of tree.t === "and" ? tree.all : [tree]) {
		// A left-out word ranks nothing: a note with it is not listed, so it is what must hold.
		if (n.t === "word" && !leftOut(n.text)) ranked.push(wordTerm(n));
		else must.push(sayOf(n));
	}
	return { must, ranked, whole: false };
};

/** A term in words, its key and value; a scope's kind in brackets, where the sentence's `·` would part it. */
export const termWords = (t: Term): string => `${t.key} ${t.value}${t.sub ? ` (${t.sub})` : ""}`.trim();

/** A part in words; inside an and an or is in brackets, and inside an or an and. */
const words = (s: Say, within?: "and" | "or"): string => {
	if (s.t === "term") return s.kind === "word" ? `${s.out ? "without " : ""}“${s.value}”` : termWords(s);
	const joined = s.items.map((x) => words(x, s.t)).join(` ${s.t} `);
	return within && within !== s.t ? `(${joined})` : joined;
};

/**
 * The fix ⇥ writes, when there is one: the first finished miss's (the one the line says), else the near miss
 * being typed (`date:past 2024 `, its words maybe still coming); the words it replaces, and what it writes.
 */
export const dateFixOf = (r: Read): { from: number; to: number; text: string } | null => {
	const misses = r.tokens.filter((x) => x.t === "piece" && x.read.t === "miss");
	// The first finished miss; else the one being typed, which waits for its words but is offered its fix.
	const t = misses.find((x) => x.t === "piece" && x.finished) ?? misses.find((x) => x.t === "piece" && !x.finished);
	return t?.t === "piece" && t.read.t === "miss" ? (t.read.fix ?? null) : null;
};

/** What the first finished miss says, and the fix ⇥ would write. */
export const missOf = (r: Read): { says: string; fix?: string } | null => {
	if (r.stray) return { says: "A “)” closes no “(” before it" };
	for (const t of r.tokens) {
		if (t.t !== "piece" || !t.finished || t.read.t !== "miss") continue;
		const typed = r.text.slice(t.from, t.to).replace(/\s+/gu, " ");
		const says = t.read.of === "scope" ? `“${typed}” isn't a scope` : `“${typed}” isn't a date Jet reads`;
		return t.read.fix ? { says, fix: t.read.fix.text } : { says };
	}
	return null;
};

/**
 * The line in words: *Reads as tagged #home and (status draft or edited 2025) · the words tiles*, with *typing…*
 * while a piece is typed; a miss instead, when there is one. Null when there is nothing to say.
 */
export const sentence = (r: Read): string | null => {
	const miss = missOf(r);
	if (miss) return miss.says;
	const o = readout(r);
	const parts: string[] = [];
	if (o?.must.length) parts.push(o.must.map((s) => words(s, o.whole ? undefined : "and")).join(" and "));
	if (o?.ranked.length) parts.push(`the words ${o.ranked.map((t) => t.text ?? t.value).join(" ")}`);
	const typing = r.typing ? "typing…" : "";
	if (!parts.length) return typing || null;
	return `Reads as ${parts.join(" · ")}${typing ? ` · ${typing}` : ""}`;
};

/** The words of the search in the order typed, for a note made from it and the key hints: no pieces, no joiners. */
export const searchWords = (r: Read): string => {
	const out: string[] = [];
	const walk = (n: Node): void => {
		if (n.t === "word") out.push(n.text);
		else if (n.t === "group") walk(n.e);
		else if (n.t === "and") n.all.forEach(walk);
		else if (n.t === "or") n.alts.forEach(walk);
	};
	if (r.tree) walk(r.tree);
	return out.join(" ");
};

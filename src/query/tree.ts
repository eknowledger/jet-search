/**
 * The tokens joined into a tree, pure. `and` binds closer than `or`, and a space is `and`: everything before an
 * `or`, back to a bracket or the start, is one side, and everything after it, up to a bracket or the end, the
 * other. Brackets group, and an unclosed one runs to the end. An offered joiner is a word, and so is a finished
 * miss: what reads as no filter is searched as text, and so is a scope being typed (a scope's value, quoted or
 * not, as plain words, never a phrase). A dangling joiner, a filter
 * being typed and a `)` that closes no `(` are left out. Scopes side by side with no `and` typed between them
 * (words may be) join as the setting says: any of them (merged into one choice), or all.
 */
import type { Miss, Node, Reading, Token } from "./types";

/** A scope, or an `in:` that names none yet: while it is typed, it is searched as the words it is made of. */
const typedScope = (read: Reading | Miss): boolean => read.t === "scope" || (read.t === "miss" && read.of === "scope");

/** A miss as the words it is searched by: one space between them, and a key's colon beside its value, as read. */
const missWords = (typed: string): string => typed.replace(/\s+/gu, " ").replace(/^([^\s:]+:) /u, "$1");

/**
 * A scope's value as the words it is searched by: its quotes, typed by hand around a name, left out, so a name being
 * typed (`in:"Photography Ar`) or one that names no scope is plain words, not a phrase no note holds.
 */
const scopeWords = (typed: string): string => missWords(typed.replace(/"/gu, ""));

const isScope = (n: Node): boolean => n.t === "piece" && n.read.t === "scope";

export const treeOf = (text: string, tokens: readonly Token[], scopeJoin: "any" | "all"): Node | null => {
	let k = 0;

	const atom = (): Node | null => {
		const t = tokens[k] as Token;
		k++;
		switch (t.t) {
			case "open": {
				const e = orExpr(true);
				if (tokens[k]?.t === "close") k++;
				return e && { t: "group", e };
			}
			case "piece":
				if (!t.finished)
					return typedScope(t.read)
						? { t: "word", text: scopeWords(text.slice(t.from, t.to)), from: t.from, to: t.to }
						: null;
				if (t.read.t !== "miss") return { t: "piece", read: t.read, from: t.from, to: t.to };
				return {
					t: "word",
					text: (t.read.of === "scope" ? scopeWords : missWords)(text.slice(t.from, t.to)),
					from: t.from,
					to: t.to,
				};
			case "word":
				return { t: "word", text: t.text, from: t.from, to: t.to };
			case "join":
				return t.state === "offer"
					? { t: "word", text: text.slice(t.from, t.to), from: t.from, to: t.to, offer: true }
					: null;
			default:
				return null;
		}
	};

	const andList = (inner: boolean): Node[] => {
		const parts: Node[] = [];
		let typedAnd = false;
		let scopeAt = -1;
		while (k < tokens.length) {
			const t = tokens[k] as Token;
			if (t.t === "close") {
				if (inner) break;
				k++;
				continue;
			}
			if (t.t === "join" && t.state !== "offer") {
				if (t.state === "on" && t.op === "or") break;
				if (t.state === "on") typedAnd = true;
				k++;
				continue;
			}
			const a = atom();
			if (!a) continue;
			const prev = parts[scopeAt];
			if (scopeJoin === "any" && !typedAnd && prev && isScope(a)) {
				if (prev.t === "or" && prev.scopes) prev.alts.push(a);
				else parts[scopeAt] = { t: "or", alts: [prev, a], scopes: true };
			} else {
				parts.push(a);
				if (isScope(a)) scopeAt = parts.length - 1;
			}
			// An and typed anywhere between two scopes joins them by and.
			if (isScope(a)) typedAnd = false;
		}
		return parts;
	};

	const orExpr = (inner: boolean): Node | null => {
		const alts: Node[] = [];
		for (;;) {
			const parts = andList(inner);
			if (parts.length) alts.push(parts.length === 1 ? (parts[0] as Node) : { t: "and", all: parts });
			const t = tokens[k];
			if (t?.t !== "join" || t.op !== "or" || t.state !== "on") break;
			k++;
		}
		if (!alts.length) return null;
		return alts.length === 1 ? (alts[0] as Node) : { t: "or", alts };
	};

	return orExpr(false);
};

/**
 * How deep each token sits in brackets, and how each `and`/`or` acts, pure. A joiner joins at once inside
 * brackets, and at the top when a filter, scope or bracket group is there too; between plain words only it stays
 * a word, offered (natural text such as *to be or not to be* stays whole until ⇥ writes the brackets). With
 * nothing to join on one side it dangles. A left-out word (`-draft`) is something to join: `(a or -b)` asks for
 * notes with a, or without b. A miss is text: something to join, as a word is, and it turns no joiner on. A `)`
 * that closes no `(` is left out: a joiner's sides are the tokens beyond it.
 */
import type { Token } from "./types";

/** A word a joiner may take: any but a lone `-`, which is a left-out word not typed yet. */
const side = (t: Token): boolean => t.t === "piece" || (t.t === "word" && t.text !== "-");
/** What a joiner may take on its left: a piece, a word, the end of a group. */
const leftOk = (t: Token | undefined): boolean => !!t && (t.t === "close" || side(t));
/** What a joiner may take on its right: a piece, a word, the start of a group. */
const rightOk = (t: Token | undefined): boolean => !!t && (t.t === "open" || side(t));

/** The token beside `k` (`step` -1 before it, 1 after it), past any `)` that closes nothing. */
export const beside = (tokens: readonly Token[], k: number, step: -1 | 1): Token | undefined => {
	let j = k + step;
	for (;;) {
		const t = tokens[j];
		if (t?.t !== "close" || !t.stray) return t;
		j += step;
	}
};

/** Sets each token's depth, each joiner's state, and marks a `)` that closes nothing, in place. */
export const settle = (tokens: Token[]): void => {
	let depth = 0;
	let structured = false;
	for (const t of tokens) {
		if (t.t === "close") {
			if (depth === 0) t.stray = true;
			else depth--;
		}
		t.depth = depth;
		// A piece still being typed is nothing yet, and a miss is text: neither turns a joiner on.
		if (depth === 0 && ((t.t === "piece" && t.finished && t.read.t !== "miss") || t.t === "open"))
			structured = true;
		if (t.t === "open") depth++;
	}
	for (let k = 0; k < tokens.length; k++) {
		const t = tokens[k] as Token;
		if (t.t !== "join") continue;
		if (!leftOk(beside(tokens, k, -1)) || !rightOk(beside(tokens, k, 1))) t.state = "dangling";
		else t.state = t.depth > 0 || structured ? "on" : "offer";
	}
};

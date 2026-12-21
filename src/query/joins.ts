/**
 * How deep each token sits in brackets, and how each `and`/`or` acts, pure. A joiner joins at once inside
 * brackets, and at the top when a filter, scope or bracket group is there too; between plain words only it stays
 * a word, offered (natural text such as *to be or not to be* stays whole until ⇥ writes the brackets). With
 * nothing to join on one side it dangles.
 */
import type { Token } from "./types";

/** What a joiner may take on its left: a piece, a word (not a left-out one), the end of a group. */
const leftOk = (t: Token | undefined): boolean =>
	!!t && (t.t === "piece" || t.t === "close" || (t.t === "word" && !t.text.startsWith("-")));
/** What a joiner may take on its right: a piece, a word (not a left-out one), the start of a group. */
const rightOk = (t: Token | undefined): boolean =>
	!!t && (t.t === "piece" || t.t === "open" || (t.t === "word" && !t.text.startsWith("-")));

/** Sets each token's depth and each joiner's state, in place. */
export const settle = (tokens: Token[]): void => {
	let depth = 0;
	let structured = false;
	for (const t of tokens) {
		if (t.t === "close") depth = Math.max(0, depth - 1);
		t.depth = depth;
		if (depth === 0 && (t.t === "piece" || t.t === "open")) structured = true;
		if (t.t === "open") depth++;
	}
	for (let k = 0; k < tokens.length; k++) {
		const t = tokens[k] as Token;
		if (t.t !== "join") continue;
		if (!leftOk(tokens[k - 1]) || !rightOk(tokens[k + 1])) t.state = "dangling";
		else t.state = t.depth > 0 || structured ? "on" : "offer";
	}
};

import { noneHeld } from "../scopes/where";
import type { Entry } from "./jet-modal";

/**
 * A search in scopes that hold no note: said so (neither the words nor the filters were the problem), as the
 * list names the scopes, with Why? as on every list that finds nothing. Scopes joined by "and" with no note in
 * all of them (one of them deleted meanwhile, `gone`, counts) get the window's own line, with the key that makes
 * it "or", and nothing else. Otherwise a notice whose line names only what the cards below it offer (`offers`):
 * searching everywhere, and creating the note, in the first scope when there is one; none offered, no line. No
 * scope's name (a scope gone meanwhile): the chosen scope. Pure.
 */
export const emptyScopes = (
	names: readonly string[],
	all: boolean,
	offers: { widen?: boolean; create?: boolean } = {},
	gone = 0,
): Extract<Entry, { type: "notice" | "join-empty" }> => {
	// A scope deleted from the "and" join (`goneFrom`) counts: no note is in it, so none is in all of them.
	if (all && names.length + gone > 1) return { type: "join-empty", names: [...names], ...(gone ? { gone } : {}) };
	const where = names.length > 1 ? ` in ${names[0]}` : names.length ? " in it" : "";
	const ways = [offers.widen ? "search everywhere" : "", offers.create ? `create the note${where}` : ""];
	const line = ways.filter(Boolean).join(", or ");
	return {
		type: "notice",
		title: noneHeld(names, all, true),
		...(line ? { detail: `${line.charAt(0).toUpperCase()}${line.slice(1)}.` } : {}),
	};
};

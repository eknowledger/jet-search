import type { JetData } from "../data";
import { nothingTyped } from "../empty-box";
import type { Filter } from "../filters/filter";
import { joinNames, type Where, whereIds } from "../scopes/where";
import type { Context, Namer, NoteContext, View } from "./view";

/**
 * A scope's recent notes, explained: with a scope and nothing to search for, the window lists the notes you
 * opened, the last first, then the others by their last edit. Explain asks, nothing else; pure.
 */

/** Listed as one of the scope's recents: one you opened, or one listed by its last edit (after the opened ones). */
export type Recent = "opened" | "edited";

/** The row asked about, as the window listed it. */
type Row = {
	text: string;
	scope?: Where;
	filters: readonly Filter[];
	path: string | null;
	shown: string | null;
};

/**
 * How a listed note is one of its scope's recents, as the host lists them: a scope, and nothing to search for (an
 * unfinished filter is not searched for, so it lists them too). Absent: the row is not one of them.
 */
export const recentOf = (r: Row, opened: JetData["opened"]): { recent?: Recent } => {
	if (!r.path || r.shown === null || !whereIds(r.scope).length || !nothingTyped(r.text, r.filters)) return {};
	return { recent: opened[r.path]?.[1] === undefined ? "edited" : "opened" };
};

export const NOT_INDEXED_YET = "Jet has not indexed it yet: a search for its words finds it once it is indexed.";

/** A listed note an exclude rule leaves out of the index: listed all the same. */
export const EXCLUDED_LISTED =
	"An exclude rule in Jet's settings leaves it out of the index: a search for its words never finds it.";

/**
 * Why a recent note of the scope is listed, and in what order; beside it, a pin or a lower rank it keeps its place
 * despite, and what the index or an exclude rule says of it.
 */
export const recentNote = (
	c: Context,
	recent: Recent,
	nc: NoteContext,
	indexed: boolean,
	n: Namer,
): Pick<View, "tone" | "head" | "detail" | "notes"> => {
	// One note: in any of the scopes, or in all of them.
	const names = c.scopeNames.map((x) => n.scope(x));
	const scope = names.length ? `in ${joinNames(names, c.all)}` : "in the chosen scope";
	return {
		tone: "ok",
		// Listed by its last edit, it may be an old note: not said to be edited lately.
		head: `Listed as a recent note ${scope}${recent === "opened" ? ": one you opened." : ", by its last edit."}`,
		detail: "No word typed: the ones you opened last come first, then the ones edited last.",
		notes: [...rankKept(nc, n), ...(nc.excluded ? [EXCLUDED_LISTED] : indexed ? [] : [NOT_INDEXED_YET])],
	};
};

const KEPT = "with nothing typed it keeps its place among the recent notes";

/**
 * Pinned, or ranked lower: the recents are not ranked by them, so the note keeps its place; said with where a
 * search puts it.
 */
const rankKept = (nc: NoteContext, n: Namer): string[] => {
	const r = nc.rank;
	if (!r) return [];
	if ("pinned" in r) return [`Pinned: ${KEPT}, and comes first in its section once you search.`];
	const who = r.lower === null ? "Ranked lower" : `In ${n.folder(r.lower)}, ranked lower`;
	return [`${who}: ${KEPT}, and is listed at the end once you search.`];
};

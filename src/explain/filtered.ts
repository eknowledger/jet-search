import { joinNames } from "../scopes/where";
import { EXCLUDED_LISTED, NOT_INDEXED_YET } from "./recent";
import type { Context, Namer, NoteContext, View } from "./view";

/**
 * A note listed by filters alone, explained: with filters and no word, the window lists the notes they keep (in
 * the scope, when one is chosen), the last edited first for Best match, else in the order chosen. Pure.
 */

/** Filters, and no word: no text typed and no chip with a word. The list is the notes the filters keep. */
export const filtersAlone = (c: Context): boolean => c.filterItems.length > 0 && !c.text.trim() && !c.either?.length;

/** Why a note the filters keep is listed, and in what order; beside it, what the index or an exclude rule says of it. */
export const filteredNote = (
	c: Context,
	nc: Pick<NoteContext, "excluded">,
	indexed: boolean,
	n: Namer,
): Pick<View, "tone" | "head" | "detail" | "notes"> => {
	const keep = c.filterItems.length === 1 ? "this filter keeps it" : "these filters keep it";
	const names = c.scopeNames.map((x) => n.scope(x));
	const scope = names.length ? joinNames(names, c.all) : "the chosen scope";
	return {
		tone: "ok",
		head: c.scoped ? `Listed: it is in ${scope}, and ${keep}.` : `Listed: ${keep}.`,
		detail: c.byRelevance
			? "No word typed: with no word to rank by, the ones edited last come first."
			: `No word typed: listed in the order you chose, ${c.sort}.`,
		notes: nc.excluded ? [EXCLUDED_LISTED] : indexed ? [] : [NOT_INDEXED_YET],
	};
};

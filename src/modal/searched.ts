import type { SearchedPart } from "../corrected";
import type { Entry } from "./jet-modal";

/**
 * The "Searched for" line of a list whose words were searched as others: on the first header, after its note,
 * muted, the words searched for in normal text. It takes the header's room only, so no row moves for it.
 */

/** The line the list came with, on whichever header the search put it. */
export const searchedOf = (entries: readonly Entry[]): readonly SearchedPart[] | undefined => {
	for (const e of entries) if (e.type === "header" && e.searched) return e.searched;
	return undefined;
};

/** The line on the first header that takes a note (an order or a layout may have made another first). */
export const withSearched = (entries: Entry[], searched: readonly SearchedPart[] | undefined): Entry[] => {
	if (!searched) return entries;
	const at = entries.findIndex((e) => e.type === "header" && !e.plain);
	return entries.map((e, i) => {
		if (e.type !== "header") return e;
		if (i === at) return { ...e, searched };
		if (!e.searched) return e;
		const { searched: _gone, ...rest } = e;
		return rest;
	});
};

/** "· Searched for **kitchen** tiles", cut with "…" before the sort control and the count. */
export const drawSearched = (el: HTMLElement, searched: readonly SearchedPart[]): void => {
	const line = el.createSpan({ cls: "jet-hfix", text: "· Searched for " });
	for (const p of searched)
		if (p.fix) line.createSpan({ cls: "jet-hfix-w", text: p.text });
		else line.appendText(p.text);
};

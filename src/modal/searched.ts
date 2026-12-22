import { type Corrected, heldLine, type SearchedPart } from "../corrected";
import type { Entry } from "./jet-modal";

/**
 * The "Searched for" line of a list whose words were searched as others: on the first header, after its note,
 * muted, the words searched for in normal text. It names only the corrections the rows listed hold, so a row
 * that goes (a guess beside a word found as typed, a file that holds the word) takes its correction with it. It
 * takes the header's room only, so no row moves for it.
 */

/** The search's corrections, on whichever header the search, or a layout, put them. */
export const correctedOf = (entries: readonly Entry[]): Corrected | undefined => {
	for (const e of entries) if (e.type === "header" && e.corrected) return e.corrected;
	return undefined;
};

/** The line for the list: what it searched for, as far as its rows hold it (none: no line). */
export const searchedOf = (entries: readonly Entry[]): readonly SearchedPart[] | undefined => {
	const c = correctedOf(entries);
	if (!c) return undefined;
	const held = new Set<string>();
	for (const e of entries) if (e.type === "item" && !e.dim) for (const f of e.fixes ?? []) held.add(f);
	return heldLine(c, held) ?? undefined;
};

/** The search's corrections on the first header (a header that went for want of rows took them with it). */
export const withCorrected = (entries: Entry[], corrected: Corrected | undefined): Entry[] => {
	if (!corrected) return entries;
	const at = entries.findIndex((e) => e.type === "header" && !e.plain);
	return entries.map((e, i) => {
		if (e.type !== "header") return e;
		if (i === at) return e.corrected === corrected ? e : { ...e, corrected };
		if (!e.corrected) return e;
		const { corrected: _moved, ...rest } = e;
		return rest;
	});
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

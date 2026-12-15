import type { Filter } from "./filters/filter";

/**
 * Nothing to search for: no word once the unfinished filters are left out of the text, and no filter. The host
 * then lists the recents, and the window keeps their own order; both ask this, so they agree. Pure.
 */
export const nothingTyped = (text: string, filters: readonly Filter[]): boolean => !text.trim() && !filters.length;

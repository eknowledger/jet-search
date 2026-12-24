/**
 * What ⇥ does, in one ordered list: the first row that applies wins. Each row says when it applies from facts the
 * window holds; the window does the row's work. A Suggest scope's name in the text goes before what its words could
 * also be.
 */

/** What the window knows when ⇥ is pressed. */
export type TabFacts = {
	/** The value list is open. */
	values: boolean;
	/** The explain pane is shown. */
	explain: boolean;
	/** A finished date that does not read, and the form that does (`past 2024` → `after 2024`). */
	dateFix: boolean;
	/** The text holds a Suggest scope's name, read as words: ⇥ makes it the scope. */
	names: boolean;
	/** An and/or between plain words only, dotted: ⇥ writes brackets round the search. */
	brackets: boolean;
	/** A misspelt key and the key used in the vault. */
	keyFix: boolean;
	/** The selected row is a file with other pages that hold the words. */
	pages: boolean;
	/** A scope in the text whose name another scope shares: ⇥ writes the next of them. */
	cycle: boolean;
	/** Nothing typed, and the empty state offers the open note's scope. */
	here: boolean;
};

export type TabRow = "value" | "explain" | "pages" | "date-fix" | "names" | "brackets" | "key-fix" | "cycle" | "here";

/** The rows in order; a scope's name offered goes before what its words could also be. */
export const TAB_ORDER: ReadonlyArray<readonly [TabRow, (f: TabFacts) => boolean]> = [
	["value", (f) => f.values],
	["explain", (f) => f.explain],
	["pages", (f) => f.pages && !f.names],
	["date-fix", (f) => f.dateFix],
	// Before the brackets: with `atlas or amber studio`, ⇥ makes two scopes joined by or, not brackets round words.
	["names", (f) => f.names],
	["brackets", (f) => f.brackets && !f.names],
	["key-fix", (f) => f.keyFix && !f.names],
	["cycle", (f) => f.cycle],
	["here", (f) => f.here],
];

/** The row ⇥ takes; null: ⇥ does nothing here. */
export const tabRow = (f: TabFacts): TabRow | null => TAB_ORDER.find(([, when]) => when(f))?.[0] ?? null;

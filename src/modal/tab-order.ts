/**
 * What ⇥ does, in one ordered list: the first row that applies wins. Each row says when it applies from facts the
 * window holds; the window does the row's work. Rows that read the text a scope's name may hold wait for it.
 */

/** What the window knows when ⇥ is pressed. */
export type TabFacts = {
	/** The value list is open. */
	values: boolean;
	/** The explain pane is shown. */
	explain: boolean;
	/** A finished date that does not read, and the form that does (`past 2024` → `after 2024`). */
	dateFix: boolean;
	/** Two scope names joined by a word. */
	pair: boolean;
	/** An and/or between plain words only, dotted: ⇥ writes brackets round the search. */
	brackets: boolean;
	/** A misspelt key and the key used in the vault. */
	keyFix: boolean;
	/** The selected row is a file with other pages that hold the words. */
	pages: boolean;
	/** A scope is on. */
	scopeOn: boolean;
	/** A scope's name typed, offered as a scope. */
	suggest: boolean;
	/** A scope hinted for what is typed. */
	hint: boolean;
	/** Nothing typed, and the empty state offers the open note's scope. */
	here: boolean;
};

export type TabRow =
	| "value"
	| "explain"
	| "date-fix"
	| "scope-pair"
	| "brackets"
	| "key-fix"
	| "pages"
	| "cycle-scope"
	| "here"
	| "suggest"
	| "hint";

/** The rows in order; a scope's name offered or hinted goes before what its words could also be. */
export const TAB_ORDER: ReadonlyArray<readonly [TabRow, (f: TabFacts) => boolean]> = [
	["value", (f) => f.values],
	["explain", (f) => f.explain],
	["pages", (f) => f.pages && !f.suggest && !f.hint],
	["date-fix", (f) => f.dateFix],
	// Before the brackets while the reader holds no scopes: a pair's joining word reads as an or between words.
	["scope-pair", (f) => f.pair],
	["brackets", (f) => f.brackets && !f.suggest && !f.hint],
	["key-fix", (f) => f.keyFix && !f.suggest],
	["cycle-scope", (f) => f.scopeOn && !f.suggest && !f.hint],
	["here", (f) => f.here],
	["suggest", (f) => f.suggest],
	["hint", (f) => f.hint],
];

/** The row ⇥ takes; null: ⇥ does nothing here. */
export const tabRow = (f: TabFacts): TabRow | null => TAB_ORDER.find(([, when]) => when(f))?.[0] ?? null;

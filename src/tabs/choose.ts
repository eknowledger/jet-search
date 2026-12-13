/**
 * Which open tab ↵ goes to, and which results are open in a tab. Pure: it works on facts about the
 * tabs, read from the workspace by ./leaves when Jet's window opens and on a layout change.
 */

/** One tab as the chooser sees it; `L` is the workspace leaf (a string in tests). */
export type TabFact<L> = {
	leaf: L;
	/** The note or file it shows. */
	path: string;
	/** In a sidebar: never counted, never chosen. */
	side: boolean;
	/** Its window (the main one or a pop-out), compared by identity. */
	win: unknown;
	/** When it was last active, in ms (0: not known). */
	at: number;
};

/** The tab you are in (none in an empty workspace) and its window. */
export type Here<L> = { leaf: L | null; win: unknown };

/** How a result is being opened: ↵, ⌘↵ or ⌘⌥↵. */
export type OpenKind = "default" | "other" | "split";

/**
 * The tab ↵ goes to for `path`, or null to open as usual: the current tab when it shows the note,
 * else one in the current window before one in a pop-out, the most recently used first. Sidebars are
 * left out. ⌘↵ and ⌘⌥↵ ask for another view, so they never switch; nor does anything with `on` false.
 */
export const chooseTab = <L>(
	tabs: readonly TabFact<L>[],
	path: string,
	here: Here<L>,
	how: OpenKind,
	on: boolean,
): L | null => {
	if (!on || how !== "default") return null;
	let best: TabFact<L> | null = null;
	for (const t of tabs) {
		if (t.side || t.path !== path) continue;
		if (here.leaf !== null && t.leaf === here.leaf) return t.leaf;
		if (!best || better(t, best, here.win)) best = t;
	}
	return best?.leaf ?? null;
};

/** `a` beats `b`: in the current window when `b` is not, else used more recently. */
const better = <L>(a: TabFact<L>, b: TabFact<L>, win: unknown): boolean => {
	const aHere = a.win === win;
	const bHere = b.win === win;
	if (aHere !== bHere) return aHere;
	return a.at > b.at;
};

/** The open tabs as the result list needs them: how many tabs show each path, and the current tab's. */
export type OpenSnapshot = { counts: ReadonlyMap<string, number>; here: string | null };

export const EMPTY_SNAPSHOT: OpenSnapshot = { counts: new Map(), here: null };

export const openSnapshot = <L>(tabs: readonly TabFact<L>[], current: L | null): OpenSnapshot => {
	const counts = new Map<string, number>();
	let here: string | null = null;
	for (const t of tabs) {
		if (t.side) continue;
		counts.set(t.path, (counts.get(t.path) ?? 0) + 1);
		if (current !== null && t.leaf === current) here = t.path;
	}
	return { counts, here };
};

/** ↵ on `path` brings another tab forward: it is open, and not in the tab you are in. */
export const switches = (s: OpenSnapshot, path: string): boolean => s.here !== path && s.counts.has(path);

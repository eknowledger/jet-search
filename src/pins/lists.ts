/**
 * Changes to the pin and lower rank lists, as new lists (the same object when nothing changed, so a
 * caller saves and tells the workers only on a real change). Pure.
 */
import type { RankLists } from "./ranks";

export const NO_LISTS: RankLists = { pinned: [], notes: [], folders: [] };

/** A folder as saved: no slash at either end; "" is the vault's root. */
const clean = (folder: string): string => folder.replace(/^\/+|\/+$/gu, "");

const under = (path: string, folder: string): boolean => path.startsWith(`${folder}/`);

const without = (xs: readonly string[], x: string): readonly string[] =>
	xs.includes(x) ? xs.filter((y) => y !== x) : xs;

const same = (a: RankLists, b: RankLists): boolean =>
	a.pinned === b.pinned && a.notes === b.notes && a.folders === b.folders;

const keep = (was: RankLists, next: RankLists): RankLists => (same(was, next) ? was : next);

/** A note pinned (last in the list) or unpinned. A pinned note is not also ranked lower by itself. */
export const pin = (l: RankLists, path: string, on: boolean): RankLists => {
	if (!on) return keep(l, { ...l, pinned: without(l.pinned, path) });
	if (l.pinned.includes(path)) return l;
	return { ...l, pinned: [...l.pinned, path], notes: without(l.notes, path) };
};

/** A note ranked lower by itself, or normally again. It is not pinned then. */
export const lowerNote = (l: RankLists, path: string, on: boolean): RankLists => {
	if (!on) return keep(l, { ...l, notes: without(l.notes, path) });
	if (l.notes.includes(path)) return l;
	return { ...l, notes: [...l.notes, path], pinned: without(l.pinned, path) };
};

/**
 * A folder ranked lower, or normally again. One already inside a lowered folder adds nothing; a folder
 * lowered over some already lowered takes their place. The vault's root cannot be ranked lower.
 */
export const lowerFolder = (l: RankLists, folder: string, on: boolean): RankLists => {
	const f = clean(folder);
	if (!f) return l;
	if (!on) return keep(l, { ...l, folders: without(l.folders, f) });
	if (l.folders.some((x) => x === f || under(f, x))) return l;
	return { ...l, folders: [...l.folders.filter((x) => !under(x, f)), f] };
};

/** A note or a folder renamed or moved: the entries for it, and for what is inside a folder, follow it. */
export const moved = (l: RankLists, from: string, to: string): RankLists => {
	const move = (xs: readonly string[]): readonly string[] =>
		xs.some((x) => x === from || under(x, from))
			? xs.map((x) => (x === from ? to : under(x, from) ? `${to}${x.slice(from.length)}` : x))
			: xs;
	return keep(l, { pinned: move(l.pinned), notes: move(l.notes), folders: move(l.folders) });
};

/** A note or a folder deleted: its entries go, and those of everything inside a folder. */
export const gone = (l: RankLists, path: string): RankLists => {
	const drop = (xs: readonly string[]): readonly string[] =>
		xs.some((x) => x === path || under(x, path)) ? xs.filter((x) => x !== path && !under(x, path)) : xs;
	return keep(l, { pinned: drop(l.pinned), notes: drop(l.notes), folders: drop(l.folders) });
};

/** The entries whose note or folder is still in the vault (changes made while Obsidian was closed). */
export const checked = (
	l: RankLists,
	exists: { file(path: string): boolean; folder(path: string): boolean },
): RankLists => {
	const files = (xs: readonly string[]): readonly string[] =>
		xs.every((x) => exists.file(x)) ? xs : xs.filter((x) => exists.file(x));
	const folders = l.folders.every((x) => exists.folder(x)) ? l.folders : l.folders.filter((x) => exists.folder(x));
	return keep(l, { pinned: files(l.pinned), notes: files(l.notes), folders });
};

/** Lists as saved, kept to paths: each once, no empty one, folders without slashes at their ends. */
export const validLists = (raw: unknown): RankLists => {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const paths = (v: unknown, fold: (s: string) => string = (s) => s): string[] =>
		Array.isArray(v)
			? [...new Set(v.filter((x): x is string => typeof x === "string").map(fold))].filter(Boolean)
			: [];
	return { pinned: paths(r.pinned), notes: paths(r.notes), folders: paths(r.folders, clean) };
};

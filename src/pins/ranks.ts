/**
 * Notes pinned first in Jet's results, and notes and folders ranked lower. A pin or a lower rank never
 * changes what is found, only where it sits in its section: the pinned first, then the rest, then the ones
 * ranked lower. Pure: the search worker, the files worker and the window all read results through it.
 */

/** The lists as kept in the settings: note and file paths, and folder paths (never the vault's root). */
export type RankLists = {
	readonly pinned: readonly string[];
	readonly notes: readonly string[];
	readonly folders: readonly string[];
};

/** Where pins and lower ranks apply: in every order (the default), or in Best match only. */
export type RanksApply = "every" | "best";

/**
 * Whether a search in this order (the window's sort, "best" for Best match) ranks by the pins and lower
 * ranks: always in Best match, in another order only when they apply in every order (else it gives the
 * plain results, with no groups). The workers never see the setting: a search they rank plainly says so.
 */
export const rankedIn = (order: string, apply: RanksApply): boolean => order === "best" || apply === "every";

/** A result's group in its section, in the order they are listed. */
export const PINNED = 0;
export const NORMAL = 1;
export const LOWER = 2;
export type Group = typeof PINNED | typeof NORMAL | typeof LOWER;

/** What ranks a note lower: the note itself, or a folder it is in. */
export type Lowered = { note: string } | { folder: string };

/** The folder a note is in; "" at the vault's root. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The folder at the top of a note's path; "" at the vault's root. */
export const topFolder = (path: string): string => {
	const at = path.indexOf("/");
	return at < 0 ? "" : path.slice(0, at);
};

/** A folder's own name: the last part of its path. */
export const folderName = (folder: string): string => folder.slice(folder.lastIndexOf("/") + 1);

/** A folder as saved: no slash at either end. The root is "". */
const clean = (folder: string): string => folder.replace(/^\/+|\/+$/gu, "");

export class Ranks {
	/** A note's own entry: pinned, or ranked lower by itself (a pin wins). */
	private readonly exact = new Map<string, Group>();
	/** The lowered folders, each with a slash after it, so "Archive" does not hold "Archived". */
	private readonly prefixes: string[];

	private constructor(
		private readonly lists: RankLists,
		readonly folders: readonly string[],
	) {
		for (const p of lists.notes) this.exact.set(p, LOWER);
		for (const p of lists.pinned) this.exact.set(p, PINNED);
		this.prefixes = folders.map((f) => `${f}/`);
	}

	/** The lists in force, or null when nothing is pinned or ranked lower (the order is then today's). */
	static of(lists: RankLists): Ranks | null {
		const folders = [...new Set(lists.folders.map(clean).filter(Boolean))];
		if (!lists.pinned.length && !lists.notes.length && !folders.length) return null;
		return new Ranks(lists, folders);
	}

	/** One lookup for the note, then the lowered folders (a few at most) by the start of its path. */
	group(path: string): Group {
		const g = this.exact.get(path);
		if (g !== undefined) return g;
		for (const p of this.prefixes) if (path.startsWith(p)) return LOWER;
		return NORMAL;
	}

	pinned(path: string): boolean {
		return this.exact.get(path) === PINNED;
	}

	/** Why a note is ranked lower: itself, or the first lowered folder holding it; null when it is not (or pinned). */
	lowerOf(path: string): Lowered | null {
		const g = this.exact.get(path);
		if (g === PINNED) return null;
		if (g === LOWER) return { note: path };
		const i = this.prefixes.findIndex((p) => path.startsWith(p));
		return i < 0 ? null : { folder: this.folders[i] as string };
	}

	/** The first lowered folder holding a note, pinned or not; null when none does. */
	folderHolding(path: string): string | null {
		const i = this.prefixes.findIndex((p) => path.startsWith(p));
		return i < 0 ? null : (this.folders[i] as string);
	}

	/**
	 * The lowered folders that hold everything a search can list, as `inside` says of each folder's prefix
	 * ("Archive/"): lowering all of it would change nothing, so the search ranks them normally.
	 */
	within(inside: (prefix: string) => boolean): string[] {
		return this.folders.filter((_, i) => inside(this.prefixes[i] as string));
	}

	/** The lowered folders that hold every one of these notes (none for no notes, or no limit). */
	withinNotes(notes: ReadonlySet<string> | null): string[] {
		if (!notes?.size) return [];
		return this.within((prefix) => {
			for (const p of notes) if (!p.startsWith(prefix)) return false;
			return true;
		});
	}

	/** The same with these folders ranked normally; null when nothing is left. */
	without(folders: readonly string[]): Ranks | null {
		if (!folders.length) return this;
		return Ranks.of({ ...this.lists, folders: this.folders.filter((f) => !folders.includes(f)) });
	}
}

/** The items in their groups (pinned, the rest, lower), each group in the order it came. */
export const byGroup = <T>(items: readonly T[], group: (x: T) => number): T[] => {
	const g = items.map(group);
	if (g.every((x) => x === NORMAL)) return [...items];
	return [PINNED, NORMAL, LOWER].flatMap((k) => items.filter((_, i) => g[i] === k));
};

/**
 * What a search's filters and scope keep of a file, as plain data: the window works it out from its chips
 * (`wantsOf`) and the files worker applies the same rule, so a list of the files filters alone keep is made
 * where the index is, and only its first rows cross to the window. Pure: a file is kept by its path and its
 * times alone.
 */
import { kindKeeps, type KindWant } from "./ui/kinds";

/** The times a date filter keeps: `edited` reads the last change, else the creation time; from `lo`, before `hi`. */
export type KeepSpan = { edited: boolean; lo: number; hi: number };

export type FileKeep = {
	/** `kind:` values, a file kept by any of them (notes aside); none: any kind. */
	kinds: string[];
	/** `ext:` values, lower case, a file kept by any of them; none: any extension. */
	exts: string[];
	/** `path:` prefixes, lower case: the file is under every one. */
	paths: string[];
	/** Each scope's folders, lower case: under one of any scope's, or (`all`) of every scope's; null: no scope. */
	folders: string[][] | null;
	all: boolean;
	/** The folders of each either-or choice that is a scope, lower case: under one of each. */
	scopes: string[][];
	/** The date filters: the file's time is in every span. */
	dated: KeepSpan[];
	/** Either-or chips of filters: each one keeps a file any of its choices that holds files keeps. */
	chips: FileKeep[][];
};

const under = (p: string, pre: string): boolean => p === pre || p.startsWith(`${pre.replace(/\/+$/u, "")}/`);

/** Whether `keep` keeps the file at `path`, with its times (null: none known, so no date filter keeps it). */
export const keepsFile = (keep: FileKeep, path: string, st: { mtime: number; ctime: number } | null): boolean => {
	if (keep.kinds.length && !keep.kinds.some((k) => k !== "note" && kindKeeps(k as KindWant, path))) return false;
	// The path in lower case, made only for a rule that reads it (a list reads every file of the index).
	if (keep.exts.length || keep.paths.length || keep.folders || keep.scopes.length) {
		const low = path.toLowerCase();
		const inScope = (f: readonly string[]): boolean => f.some((x) => under(low, x));
		if (keep.exts.length && !keep.exts.some((e) => low.endsWith(`.${e}`))) return false;
		if (keep.paths.length && !keep.paths.every((p) => under(low, p))) return false;
		if (keep.folders && !(keep.all ? keep.folders.every(inScope) : keep.folders.some(inScope))) return false;
		if (!keep.scopes.every(inScope)) return false;
	}
	for (const d of keep.dated) {
		if (!st) return false;
		const t = d.edited ? st.mtime : st.ctime;
		if (t < d.lo || t >= d.hi) return false;
	}
	return keep.chips.every((c) => c.some((x) => keepsFile(x, path, st)));
};

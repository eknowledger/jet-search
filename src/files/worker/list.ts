/**
 * A search with no word, filters alone: of the files the index can find, those the window's filters keep, in
 * the window's order (Best match: the last changed first), with the pinned ones first and the lowered ones
 * last when they rank, and how many there are. Only the first `limit` are kept while the files are read, so a
 * list of 20,000 files costs one pass and a few comparisons for each, and only its first rows cross to the
 * window. Pure.
 */
import { itemCompare } from "../../modal/both";
import type { Sort } from "../../modal/jet-modal";
import { type FileKeep, keepsFile } from "../keep";
import { fileTitle } from "../ui/kinds";

/** A file the index can find: its path, its times (no creation time yet: its last change stands in) and pages. */
export type Listable = { path: string; mtime: number; ctime?: number; pages: number };

export type ListAsk = {
	keep: FileKeep;
	order: Sort;
	limit: number;
	/** A file's group (pinned 0, the rest 1, lowered 2), when the pins and lower ranks rank this list. */
	group?: (path: string) => number;
};

export type Listed = { files: Array<{ path: string; pages: number }>; total: number };

type Row = { path: string; pages: number; mtime: number; ctime: number; title: string; group: number };

export const listFiles = (files: Iterable<Listable>, ask: ListAsk): Listed => {
	const by = itemCompare(ask.order === "best" ? "edited-new" : ask.order) as (a: Row, b: Row) => number;
	// Ties by path, so the same files list the same way whatever order the index holds them in.
	const cmp = (a: Row, b: Row): number =>
		a.group - b.group || by(a, b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
	const titled = ask.order === "title";
	const top: Row[] = [];
	const limit = Math.max(0, ask.limit);
	let total = 0;
	for (const f of files) {
		const ctime = f.ctime ?? f.mtime;
		if (!keepsFile(ask.keep, f.path, { mtime: f.mtime, ctime })) continue;
		total++;
		if (!limit) continue;
		const row: Row = {
			path: f.path,
			pages: f.pages,
			mtime: f.mtime,
			ctime,
			title: titled ? fileTitle(f.path) : "",
			group: ask.group?.(f.path) ?? 1,
		};
		const last = top[top.length - 1];
		if (top.length === limit && last && cmp(row, last) >= 0) continue;
		// Its place among the first ones, found by halves.
		let lo = 0;
		let hi = top.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (cmp(row, top[mid] as Row) < 0) hi = mid;
			else lo = mid + 1;
		}
		top.splice(lo, 0, row);
		if (top.length > limit) top.pop();
	}
	return { files: top.map((r) => ({ path: r.path, pages: r.pages })), total };
};

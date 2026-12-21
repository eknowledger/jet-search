/**
 * The rows in their groups: in each section (the rows between two headers) the pinned first, then the
 * rest; the ones ranked lower leave their sections for one section at the end of the list, under a quiet
 * "Ranked lower: …" line, in the order they came (so by section, then by rank). Rows that are not results
 * (more, a dimmed fix, a file's other pages) keep their places; the rows under the list (create, widen,
 * Obsidian's Search, the files hint) stay under it, after the lowered ones. Pure.
 */
import type { Entry } from "./jet-modal";
import { byGroup, folderName, LOWER, NORMAL, PINNED, type Ranks } from "../pins/ranks";

type Item = Extract<Entry, { type: "item" }>;

/** The pins and lower ranks for a row: a note's as the notes search applied them, a file's as the files search did. */
export type RankView = (file: boolean) => Ranks | null;

const ranked = (e: Entry): e is Item => e.type === "item" && !e.dim && !e.file?.sub;

/** Rows under the whole list, not in a section of results: the lowered section goes above them. */
const belowList = (e: Entry): boolean =>
	e.type === "create" ||
	e.type === "widen" ||
	e.type === "core" ||
	e.type === "files-hint" ||
	e.type === "notice" ||
	e.type === "search" ||
	e.type === "join-empty" ||
	(e.type === "item" && !!e.dim);

/**
 * The list in its groups, or (`grouped` false: In Best match only, sorted otherwise) in the order it came;
 * a pinned row is marked either way. Nothing pinned or lowered in the list: the same array back.
 */
export const rankRows = (entries: Entry[], view: RankView, grouped: boolean): Entry[] => {
	const notes = view(false);
	const files = view(true);
	if (!notes && !files) return entries;
	const ranksOf = (e: Item): Ranks | null => (e.file ? files : notes);
	if (!grouped) {
		let marked = false;
		const out = entries.map((e) => {
			if (!ranked(e) || !ranksOf(e)?.pinned(e.path)) return e;
			marked = true;
			return { ...e, pinned: true };
		});
		return marked ? out : entries;
	}
	// One pass: each row's group, and whether any result is not lowered.
	const groups: Array<number | null> = [];
	let others = false;
	let changed = false;
	entries.forEach((e, i) => {
		if (!ranked(e)) {
			groups[i] = null;
			return;
		}
		const g = ranksOf(e)?.group(e.path) ?? NORMAL;
		groups[i] = g;
		if (g !== LOWER) others = true;
		if (g !== NORMAL) changed = true;
	});
	if (!changed) return entries;
	const out: Entry[] = [];
	const low: Item[] = [];
	const names: string[] = [];
	let label: string | null = null;
	let section: Entry[] = [];
	let head: Extract<Entry, { type: "header" }> | null = null;
	let gone = 0;
	const flush = (): void => {
		if (head) {
			// A section left with no result goes (its other rows stay); one that lost rows counts those it still lists.
			if (gone && !section.some((e) => e.type === "item" || e.type === "more")) head = null;
			else if (gone && head.count !== undefined) head = { ...head, count: Math.max(0, head.count - gone) };
			if (head) out.push(head);
		}
		out.push(...pinnedFirst(section));
		section = [];
		head = null;
		gone = 0;
	};
	entries.forEach((e, i) => {
		if (e.type === "header") {
			flush();
			head = e;
			label = e.label;
			return;
		}
		const g = groups[i];
		// Every result ranked lower: no section, as lowering all of them changes nothing.
		if (g === LOWER && others) {
			const it = e as Item;
			const why = ranksOf(it)?.lowerOf(it.path);
			const name = why && "folder" in why ? folderName(why.folder) : it.title;
			if (!names.includes(name)) names.push(name);
			low.push(label ? { ...it, under: label } : it);
			gone++;
			return;
		}
		section.push(g === PINNED ? { ...(e as Item), pinned: true } : e);
	});
	flush();
	if (!low.length) return out;
	let end = out.length;
	while (end > 0 && belowList(out[end - 1] as Entry)) end--;
	out.splice(
		end,
		0,
		{ type: "header", label: `Ranked lower: ${names.join(", ")}`, plain: true, lower: true },
		...low,
	);
	return out;
};

/** A section's results with the pinned first, in the places results had; other rows keep theirs. */
const pinnedFirst = (section: Entry[]): Entry[] => {
	if (!section.some((e) => e.type === "item" && e.pinned)) return section;
	const places: number[] = [];
	const top: Entry[] = [];
	const rest: Entry[] = [];
	section.forEach((e, i) => {
		if (!ranked(e)) return;
		places.push(i);
		(e.pinned ? top : rest).push(e);
	});
	const rows = [...top, ...rest];
	const out = [...section];
	places.forEach((at, k) => {
		out[at] = rows[k] as Entry;
	});
	return out;
};

/** The items of one list in their groups, each group in the order it came (the groups of both kinds at once). */
export const inGroups = <T extends Item>(items: readonly T[], view: RankView): T[] => {
	const notes = view(false);
	const files = view(true);
	if (!notes && !files) return [...items];
	return byGroup(items, (e) => (e.file ? files : notes)?.group(e.path) ?? NORMAL);
};

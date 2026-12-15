/**
 * The rows in their groups, section by section (the rows between two headers): the pinned first, then
 * the rest, then the ones ranked lower under a quiet "Ranked lower: …" line. Rows that are not results
 * (more, create, a dimmed fix, a file's other pages) keep their places; the results move among the places
 * results had. Pure.
 */
import type { Entry } from "./jet-modal";
import { byGroup, folderName, LOWER, NORMAL, PINNED, type Ranks } from "../pins/ranks";

type Item = Extract<Entry, { type: "item" }>;

/** The pins and lower ranks for a row: a note's as the notes search applied them, a file's as the files search did. */
export type RankView = (file: boolean) => Ranks | null;

const ranked = (e: Entry): e is Item => e.type === "item" && !e.dim && !e.file?.sub;

/**
 * Each section in its groups, or (`grouped` false: In Best match only, sorted otherwise) in the order it
 * came; a pinned row is marked either way. Nothing pinned or lowered: the same array back.
 */
export const rankRows = (entries: Entry[], view: RankView, grouped: boolean): Entry[] => {
	const notes = view(false);
	const files = view(true);
	if (!notes && !files) return entries;
	const ranksOf = (e: Item): Ranks | null => (e.file ? files : notes);
	// Every result ranked lower: no line anywhere, as lowering all of them changes nothing.
	const others = entries.some((e) => ranked(e) && ranksOf(e)?.group(e.path) !== LOWER);
	const out: Entry[] = [];
	let section: Entry[] = [];
	const flush = (): void => {
		out.push(...(grouped ? order(section, ranksOf, others) : section.map((e) => mark(e, ranksOf))));
		section = [];
	};
	for (const e of entries) {
		if (e.type === "header") {
			flush();
			out.push(e);
		} else section.push(e);
	}
	flush();
	return out;
};

const mark = (e: Entry, ranksOf: (e: Item) => Ranks | null): Entry =>
	ranked(e) && ranksOf(e)?.pinned(e.path) ? { ...e, pinned: true } : e;

const order = (section: Entry[], ranksOf: (e: Item) => Ranks | null, others: boolean): Entry[] => {
	const places: number[] = [];
	const top: Item[] = [];
	const rest: Item[] = [];
	const low: Item[] = [];
	const names: string[] = [];
	section.forEach((e, i) => {
		if (!ranked(e)) return;
		places.push(i);
		const r = ranksOf(e);
		const g = r?.group(e.path);
		if (g === PINNED) top.push({ ...e, pinned: true });
		else if (g !== LOWER) rest.push(e);
		else {
			low.push(e);
			const why = r?.lowerOf(e.path);
			const name = why && "folder" in why ? folderName(why.folder) : e.title;
			if (!names.includes(name)) names.push(name);
		}
	});
	if (!top.length && !low.length) return section;
	const line = low.length && others ? places[top.length + rest.length] : -1;
	const rows = [...top, ...rest, ...low];
	const out: Entry[] = [];
	let k = 0;
	section.forEach((e, i) => {
		if (i !== places[k]) {
			out.push(e);
			return;
		}
		if (i === line)
			out.push({ type: "header", label: `Ranked lower: ${names.join(", ")}`, plain: true, lower: true });
		out.push(rows[k] as Entry);
		k++;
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

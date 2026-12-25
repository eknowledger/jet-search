/**
 * Where files go in Jet's window, pure. The Files line sits at the top of the results from the first
 * paint on and only its words change; the files come in their own block under the notes (the default)
 * or in one list with them. After a search's first paint no file row is ever put above the selected
 * row: a late answer only adds rows below it.
 */
import type { Entry, Ranges, Sort } from "../../modal/jet-modal";
import { itemCompare } from "../../modal/both";
import { age, crumb, shortLabel } from "../../modal/format";
import { correctedOf, withCorrected } from "../../modal/searched";
import { badgeOf, fileTitle, KIND_ICON, kindOf, moreLabel, unitLabel } from "./kinds";

export type FilesLayout = "block" | "list";

/** One of a file's pages that holds the words: its number, where it is in words, and its line. */
export type FileUnit = { n: number; label: string; text?: string; marks?: Ranges };

/** The Files line as drawn: the count (accented), the words after it, the jump key's label, the switch. */
export type LineView = { n: string; text: string; cls: "" | "is-busy" | "is-quiet"; key: string; list: boolean };

/** What the files index is doing: answering, reading files for the first time, or reading them all again. */
export type IndexPhase = "ready" | "building" | "rebuilding";

/**
 * The line's words. `found` is null while the files search runs. Found: the count, where they are
 * and the jump key; none: said once, quietly. While the index is being built or rebuilt, the count
 * says so (the old index still answers a Rebuild).
 */
export const lineView = (s: { found: number | null; phase: IndexPhase; layout: FilesLayout }): LineView => {
	const list = s.layout === "list";
	const key = list ? "Next file" : "Jump to files";
	if (s.found === null) return { n: "", text: "searching…", cls: "is-busy", key: "", list };
	const n = s.found;
	if (s.phase === "building")
		return n
			? { n: `${n} found so far`, text: "· still reading", cls: "is-busy", key, list }
			: { n: "", text: "none found so far · still reading", cls: "is-busy", key: "", list };
	if (s.phase === "rebuilding")
		return n
			? { n: `${n} found`, text: "· rebuilding", cls: "is-busy", key, list }
			: { n: "", text: "none found · rebuilding", cls: "is-busy", key: "", list };
	if (!n) return { n: "", text: "none found", cls: "is-quiet", key: "", list };
	return { n: `${n} found`, text: list ? "in the list" : "below the notes", cls: "", key, list };
};

export type FileItem = Extract<Entry, { type: "item" }> & {
	file: NonNullable<Extract<Entry, { type: "item" }>["file"]>;
};

/** What a row is made from: a hit from the files index and the file's stat. */
export type FileHitIn = {
	path: string;
	pages: number;
	/** Its best pages, best first (0: the name, or with `props` its author, subject or keywords). */
	units: ReadonlyArray<{ n: number; props?: true }>;
	mtime: number;
	ctime: number;
	size: number;
	/** When the search went by meaning: how this file was found ("meaning": no word of it is in the file). */
	meaning?: { by: "words" | "meaning" | "both" };
	/** It holds every word it matched as typed (not only a word form, a prefix or a near spelling). */
	asTyped?: boolean;
	/** A word of it is only there as a near spelling. */
	near?: boolean;
	/** It holds only some of the query's words. */
	partial?: boolean;
};

/** Where the words are in the title (whole words and prefixes, case and accents folded). */
export const titleMarks = (title: string, terms: readonly string[]): Array<[number, number]> => {
	const out: Array<[number, number]> = [];
	if (!terms.length) return out;
	const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
	for (const m of title.matchAll(/[\p{L}\p{N}]+/gu)) {
		const w = fold(m[0]);
		if (terms.some((t) => t && w.startsWith(fold(t)))) out.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
	}
	return out;
};

/**
 * A row for a file: kind icon, name, badge, folder and date; where it matched ("page 3 of 12"), how
 * many other pages hold the words, and one line from its best page when it is known.
 */
export const fileItem = (
	h: FileHitIn,
	lines: ReadonlyMap<string, FileUnit>,
	terms: readonly string[],
	now: number,
): FileItem => {
	const kind = kindOf(h.path);
	const units: FileUnit[] = h.units.map((u) => {
		const l = lines.get(`${h.path}#${u.n}`);
		const label = unitLabel(h.path, u.n, h.pages, l?.label ?? "", u.props);
		return { n: u.n, label, text: l?.text, marks: l?.marks };
	});
	// Its best page; the name only when no page holds the words; nothing when nothing was found in it (listed
	// by filters alone, no word typed).
	const best = units.find((u) => u.n > 0) ?? units[0] ?? { n: 0, label: "" };
	const title = fileTitle(h.path);
	return {
		type: "item",
		path: h.path,
		title,
		titleRanges: titleMarks(title, terms),
		crumb: crumb(h.path),
		meta: age(h.mtime, now),
		icon: KIND_ICON[kind],
		// Found by meaning alone: Jet's "by meaning" badge, as on notes; otherwise the file's kind.
		badge: h.meaning?.by === "meaning" ? "by meaning" : badgeOf(h.path),
		...(h.meaning?.by === "meaning" ? { meaning: true } : {}),
		reasons: best.label ? [shortLabel(best.label)] : [],
		excerpt: best.text ? { text: best.text, marks: best.marks ?? [], more: 0 } : null,
		hit: { terms },
		...(h.asTyped ? { asTyped: true } : {}),
		...(h.near ? { near: true } : {}),
		...(h.partial ? { partial: true } : {}),
		mtime: h.mtime,
		ctime: h.ctime,
		file: { kind, pages: h.pages, page: best.n, units, size: h.size },
	};
};

/** The "+2 more pages" a file row shows. */
export const fileMore = (e: FileItem): string => {
	const more = e.file.units.filter((u) => u.n > 0).length - (e.file.page > 0 ? 1 : 0);
	return more > 0 ? moreLabel(e.path, more) : "";
};

/** A file's pages under its row (⇥): each opens at its page. */
export const subRows = (e: FileItem): FileItem[] =>
	e.file.units
		.filter((u) => u.n > 0 && u.n !== e.file.page)
		.slice(0, 3)
		.map((u) => ({
			...e,
			title: u.label || `page ${u.n}`,
			titleRanges: [],
			badge: undefined,
			reasons: [],
			crumb: "",
			meta: "",
			excerpt: u.text ? { text: u.text, marks: u.marks ?? [], more: 0 } : null,
			file: { ...e.file, page: u.n, sub: true },
		}));

/** The key a row is known by (the modal's selection key: a page row is its own). */
export const rowKey = (e: Entry): string | null =>
	e.type === "item" ? `n:${e.path}${e.at ? `:${e.at.line}` : ""}${e.file?.sub ? `#${e.file.page}` : ""}` : null;

type Item = Extract<Entry, { type: "item" }>;

/** Two lists taking turns by rank (reciprocal rank with the same k for both): equal ranks alternate, a note first. */
const turns = (notes: readonly Item[], files: readonly Item[], out: Item[]): void => {
	let i = 0;
	let j = 0;
	while (i < notes.length || j < files.length) {
		if (j >= files.length || (i < notes.length && i <= j)) out.push(notes[i++] as Item);
		else out.push(files[j++] as Item);
	}
};

/**
 * Notes and files in one list. Notes carry no score that compares with a file's, so each list keeps
 * its own order and the two take turns by rank, a note first on a tie. What both can say is whether a
 * row holds the words as typed: those rows come first (taking turns), then the rows found only by a
 * word form, a prefix or a near spelling, so a note with "حبة" does not come before a file with "الحب".
 * When a row holds the words as typed, the rows found only by a near spelling are left out: a file with
 * "cast" is the answer, not notes with "cat" and "cost" (each search guesses only from its own words).
 */
export const fuse = (notes: readonly Item[], files: readonly Item[]): Item[] => {
	const out: Item[] = [];
	const typed = (e: Item): boolean => e.asTyped === true;
	// A row with only some of the words goes when a note or file has them all ("do thi": not every To-do note).
	const full = notes.some((e) => !e.partial) || files.some((e) => !e.partial);
	const keep = (e: Item): boolean => !(full && e.partial === true);
	// Rows found without a guess: the word as typed, or one of its forms (столом for стол). A row that goes for
	// holding only some of the words makes no other a guess.
	const sure = notes.some((e) => !e.near && keep(e)) || files.some((e) => !e.near && keep(e));
	const not = (e: Item): boolean => e.asTyped !== true && !(sure && e.near === true);
	turns(
		notes.filter((e) => typed(e) && keep(e)),
		files.filter((e) => typed(e) && keep(e)),
		out,
	);
	turns(
		notes.filter((e) => not(e) && keep(e)),
		files.filter((e) => not(e) && keep(e)),
		out,
	);
	return out;
};

/**
 * Filters alone, no word typed: notes and files are each listed in one order (by last change for Best match, else
 * the order chosen; pinned ones first and lowered ones last, when they rank), which compares across them, so one
 * list takes the earlier of the two next rows by it, a note first on a tie. Each list is only its first rows of
 * all it keeps. When the notes are cut short, the list stops where they run out, as a file after that could come
 * after notes not shown. A cut files list does not stop it: the notes, often drawn before the files came, all
 * stay (a late answer never takes rows away), and the files not listed are counted on the Files line.
 */
export const byOrder = (
	notes: readonly Item[],
	files: readonly Item[],
	compare: (a: Item, b: Item) => number,
	notesCut: boolean,
): Item[] => {
	const out: Item[] = [];
	let i = 0;
	let j = 0;
	for (;;) {
		const n = notes[i];
		const f = files[j];
		if (!n && (notesCut || !f)) break;
		if (n && (!f || compare(n, f) <= 0)) {
			out.push(n);
			i++;
		} else if (f) {
			out.push(f);
			j++;
		}
	}
	return out;
};

/** How filters alone list: the order chosen, and each row's group (pinned 0, the rest 1, lowered 2) when they rank. */
export type Listing = { order: Sort; group?: (e: Item) => number };

export type Compose = {
	/** The notes search's entries as it painted them (empty before it has). */
	notes: readonly Entry[];
	/** The file rows, best first; null while the files search runs. */
	files: readonly FileItem[] | null;
	layout: FilesLayout;
	phase: IndexPhase;
	/** Only files are searched (`kind:files`, `kind:pdf`, `ext:docx`): one Results block, no Files line. */
	filesOnly: boolean;
	/** All the files found, when more than the rows (the block's count). */
	total?: number;
	/** Filters alone, no word typed: both lists are in one order, so one list takes them by it (`byOrder`). */
	listed?: Listing;
};

/** The block's header: "Files" and its count; while the index is read the first time, "still reading". */
const filesHeader = (c: Compose, n: number): Entry => {
	const total = c.total ?? n;
	return c.phase === "building"
		? { type: "header", label: "Files · still reading", plain: true, count: total, unit: "so far" }
		: { type: "header", label: "Files", plain: true, count: total, unit: "file" };
};

/** How many notes and files filters alone keep: the notes' header's count, and the files' total. */
const keptBy = (c: Compose, notes: readonly Item[], files: readonly Item[]): { notes: number; files: number } => {
	const head = c.notes.find((e) => e.type === "header" && e.count !== undefined);
	return {
		notes: head?.type === "header" ? (head.count ?? notes.length) : notes.length,
		files: c.total ?? files.length,
	};
};

/** One list of the notes and files filters alone keep (`byOrder`), the notes cut short when they list fewer than they keep. */
const listedTogether = (c: Compose, l: Listing, notes: readonly Item[], files: readonly Item[]): Item[] => {
	const by = itemCompare(l.order === "best" ? "edited-new" : l.order) as (a: Item, b: Item) => number;
	const group = l.group;
	const compare = group ? (a: Item, b: Item): number => group(a) - group(b) || by(a, b) : by;
	const kept = keptBy(c, notes, files);
	return byOrder(notes, files, compare, kept.notes > notes.length);
};

/** The window's entries for a search with Files on. */
export const composeResults = (c: Compose): Entry[] => {
	if (c.filesOnly) {
		if (c.files === null) return [{ type: "notice", title: "Searching files…", status: true }];
		if (!c.files.length)
			return [
				c.phase === "ready"
					? { type: "notice", title: "No files match" }
					: {
							type: "notice",
							title: "No files match yet",
							detail: "Jet is still reading your files.",
							status: true,
						},
			];
		return [{ type: "header", label: "Results", count: c.total ?? c.files.length }, ...c.files];
	}
	// Scopes joined by "and" with no note in all of them: their line alone, as the window paints it before any
	// search (a refresh reaches here with it from the notes, where it is the one entry).
	if (c.notes[0]?.type === "join-empty") return [c.notes[0]];
	const files = c.files ?? [];
	// The count on the Files line: the files found, or those listed when guesses were left out.
	const lineOf = (listed: number): Entry => {
		const found = c.files === null ? null : listed < files.length ? listed : (c.total ?? files.length);
		return { type: "files", line: lineView({ found, phase: c.phase, layout: c.layout }) };
	};
	if (c.layout === "list" && files.length) {
		const notes = c.notes.filter((e): e is Item => e.type === "item" && !e.dim);
		// What the notes search adds below its rows (create, widen, Obsidian Search) stays below; its
		// "nothing found" says nothing once files are listed.
		const rest = c.notes.filter((e) => e.type !== "item" && e.type !== "header" && e.type !== "notice");
		const dim = c.notes.filter((e) => e.type === "item" && e.dim);
		const all = c.listed ? listedTogether(c, c.listed, notes, files) : fuse(notes, files);
		// Filters alone: the line counts every file kept, as the notes' header counts every note.
		const listed = c.listed ? files.length : all.filter((e) => e.file).length;
		// A word searched as another: the notes' corrections go on the one header.
		const corrected = correctedOf(c.notes);
		// Filters alone: every note and file they keep, as the notes' header counted its notes (more than are listed).
		const kept = c.listed ? keptBy(c, notes, files) : null;
		const head: Entry = {
			type: "header",
			label: "Results",
			count: kept ? kept.notes + kept.files : all.length,
			...(corrected ? { corrected } : {}),
		};
		return [lineOf(listed), head, ...all, ...rest, ...dim];
	}
	// Rows found only by a near spelling go when a note or file holds the words as typed (as in `fuse`).
	const typed = (e: Entry): boolean => e.type === "item" && e.asTyped === true;
	const full = c.notes.some((e) => e.type === "item" && !e.dim && !e.partial) || files.some((e) => !e.partial);
	// A row that goes for holding only some of the words makes no other a guess.
	const sureRow = (e: { near?: boolean; partial?: boolean }): boolean => !e.near && !(full && e.partial === true);
	const sure = c.notes.some((e) => e.type === "item" && !e.dim && sureRow(e)) || files.some(sureRow);
	const near = (e: Entry): boolean =>
		e.type === "item" && !e.dim && ((sure && e.near === true) || (full && e.partial === true));
	// A header left with no row goes, and the notes' corrections move to the next.
	const notes = c.notes.some(near)
		? withCorrected(recount(c.notes.filter((e) => !near(e))), correctedOf(c.notes))
		: c.notes;
	// The files that hold the words as typed first, as in the merged list (الإنسان before الإنسانية only).
	const kept = [...files.filter((e) => !near(e) && typed(e)), ...files.filter((e) => !near(e) && !typed(e))];
	const line = lineOf(kept.length);
	if (!kept.length) return [line, ...notes];
	// The notes' "nothing found" says nothing above files that were found.
	const shown = notes.some((e) => e.type === "item") ? notes : notes.filter((e) => e.type !== "notice");
	const header =
		kept.length < files.length
			? filesHeader({ ...c, total: kept.length }, kept.length)
			: filesHeader(c, kept.length);
	return [line, ...shown, header, ...kept];
};

/** Headers counted again after rows were left out (a header with no row left goes too). */
const recount = (entries: readonly Entry[]): Entry[] => {
	const out: Entry[] = [];
	for (let i = 0; i < entries.length; i++) {
		const e = entries[i] as Entry;
		if (e.type !== "header" || e.count === undefined) {
			out.push(e);
			continue;
		}
		let n = 0;
		for (let j = i + 1; j < entries.length && entries[j]?.type !== "header"; j++)
			if (entries[j]?.type === "item") n++;
		if (n) out.push({ ...e, count: n });
	}
	return out;
};

/**
 * The rule for every paint after a search's first: a file row may sit above the selected row only if
 * it was above it already. Any other is moved to just below the selection, in its order. The
 * selected row, the rows before it and the notes are left as they come. A row never crosses the Ranked
 * lower line: with a lowered row selected, a file that is not lowered stays above the line.
 */
export const keepBelowSelection = (
	next: readonly Entry[],
	prev: readonly Entry[],
	selected: string | null,
): Entry[] => {
	if (!selected) return [...next];
	const at = next.findIndex((e) => rowKey(e) === selected);
	const was = prev.findIndex((e) => rowKey(e) === selected);
	if (at < 0 || was < 0) return [...next];
	const above = new Set(prev.slice(0, was).map(rowKey));
	// The selected row's own part of the list: from the Ranked lower line when it is under it.
	let from = 0;
	for (let i = at - 1; i >= 0; i--) {
		const e = next[i];
		if (e?.type === "header" && e.lower) {
			from = i + 1;
			break;
		}
	}
	const moved: Entry[] = [];
	const head: Entry[] = next.slice(0, from);
	for (const e of next.slice(from, at)) {
		if (e.type === "item" && e.file && !above.has(rowKey(e))) moved.push(e);
		else head.push(e);
	}
	if (!moved.length) return [...next];
	return [...head, next[at] as Entry, ...moved, ...next.slice(at + 1)];
};

/** A Files cue is in view: the line at the top, or (files only) the files' own Results block or notice. */
export const hasFilesCue = (entries: readonly Entry[]): boolean => {
	const first = entries[0];
	if (!first) return false;
	if (first.type === "files") return true;
	if (first.type === "notice") return /files/iu.test(first.title);
	return first.type === "header" && entries.slice(1).some((e) => e.type === "item" && !!e.file);
};

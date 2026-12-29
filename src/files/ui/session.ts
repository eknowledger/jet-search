/**
 * One search with Files on: the files index is asked at the same time as the notes, and the two are
 * drawn together. The notes' first paint may wait up to 6 ms for the files answer so it can join (and, with no
 * row yet, for the notes' first rows), never longer and never for a cold worker; after that, files only ever join below what is drawn (the window
 * keeps them below the selection). The files never come before the notes' answer: a paint with no row
 * while the notes are still searching is not one. Answers for an older search are dropped.
 */
import { parseQuery, slotCount, withEither } from "../../engine/query";
import { hasWords, narrows } from "../../filters/either";
import type { Entry, Paint, Sort } from "../../modal/jet-modal";
import { byGroup, NORMAL, rankedIn, type Ranks, type RanksApply } from "../../pins/ranks";
import { choiceFilters, choiceWords, FILTERED_LIST, type Filter, whenSpan } from "../../filters/filter";
import { type Where, whereAll } from "../../scopes/where";
import type { FilesApi } from "./api";
import type { FileFacts } from "./explain-file";
import { composeResults, type FileItem, fileItem, type FileUnit, type FilesLayout, type Listing } from "./layout";
import { type FileKeep, keepsFile } from "../keep";
import { isQuestion } from "../../meaning/question";

/** The longest the notes' first paint waits for the files to join it. */
export const JOIN_MS = 6;
/** File rows listed for a search with a word (the block shows them all; one list fuses them); filters alone list `FILTERED_LIST`. */
export const FILE_ROWS = 20;
/** Rows that get their lines (the ones in view and a few more). */
const LINE_ROWS = 12;
/** The open search follows a build at most this often: each step of a long build is not a new list. */
export const REFRESH_MS = 1500;
/** The notes drawn are reused by a refresh once they have been still this long (their search is over). */
const NOTES_SETTLED_MS = 1000;

export type SessionDeps = {
	api: FilesApi;
	layout(): FilesLayout;
	/** A file's stat from the vault (null: gone since it was indexed). */
	stat(path: string): { mtime: number; ctime: number; size: number } | null;
	/** The folders a scope's rules name (files are inside a scope by folder only); null: no scope. */
	/** Each scope's folders (a file is in a scope by its folders only); null: no scope. */
	scopeFolders(scope: Where | undefined): string[][] | null;
	timers: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void };
	now(): number;
	/** The first day of the week (0 Sunday … 6 Saturday), as the notes' date filters have it. */
	weekStart(): number;
	/** The pins and lower ranks in force (null or absent: nothing pinned or lowered). */
	ranks?(): Ranks | null;
	/** Where they apply: in every order (also when absent), or in Best match only. */
	ranksApply?(): RanksApply;
	/** The pins and lower ranks as the notes search last applied them (one list puts both in their groups). */
	notesRanks?(): Ranks | null;
};

/** What the filters say about this search: notes, files or both, and what the files must pass. */
export type Wants = {
	notes: boolean;
	files: boolean;
	/** The files must pass this (kind, extension, folder, date, the scope's folders). */
	keep: (path: string, stat: { mtime: number; ctime: number } | null) => boolean;
	/** The same rule as data, for the files worker to apply (`keepsFile`). */
	spec: FileKeep;
	/** Title only: a file is kept by its name. */
	nameOnly: boolean;
	/**
	 * Every file the search can list is inside the folder with this prefix ("Archive/"), by a `path:` filter
	 * or the scopes' folders: a lowered folder the search lies wholly inside ranks normally for it.
	 */
	within: (prefix: string) => boolean;
};

const DAY = 86_400_000;

/**
 * Which side a search is for, by its filters and scope (pure). `folders`: each scope's folders; a file is kept
 * under any of them, or with `all` under one of every scope's. `weekStart` (0 Sunday … 6 Saturday) places a date
 * filter's *this week*.
 */
export const wantsOf = (
	filters: readonly Filter[],
	folders: ReadonlyArray<readonly string[]> | null,
	now: number,
	all = false,
	weekStart = 0,
	/** The folders of any of these scopes, for a scope that is one choice of an either-or chip. */
	scopeFolders: (ids: readonly string[]) => readonly string[] = () => [],
): Wants => {
	const kinds = filters.flatMap((f) => (f.kind === "kind" ? [f.value] : []));
	const exts = filters.flatMap((f) => (f.kind === "ext" ? [f.value] : []));
	let notes = true;
	let files = true;
	if (kinds.length) {
		notes = kinds.includes("note");
		files = kinds.some((k) => k !== "note");
	}
	if (exts.length) {
		notes &&= exts.includes("md");
		files &&= exts.some((e) => e !== "md");
	}
	// Tags, properties, links and note dates are about notes: such a search is for notes.
	if (
		filters.some(
			(f) =>
				f.kind === "prop" ||
				f.kind === "tag" ||
				f.kind === "links" ||
				f.kind === "haslink" ||
				f.kind === "date",
		)
	)
		files = false;
	// A scope holds files by its folders only (one that is a choice of an either-or chip too).
	if (folders && (all ? folders.some((f) => !f.length) : !folders.some((f) => f.length))) files = false;
	const choiceScopes = filters.flatMap((f) => (f.kind === "scope" ? [scopeFolders(f.ids)] : []));
	if (choiceScopes.some((f) => !f.length)) files = false;
	// An either-or chip of filters: a file any of them keeps (a chip of note filters only leaves files out). A
	// chip with a word is searched by its words, which is the files index's to say.
	const chips = filters.flatMap((f) =>
		f.kind === "either" && narrows(f)
			? [f.choices.map((c) => wantsOf([...choiceFilters(c)], null, now, false, weekStart, scopeFolders))]
			: [],
	);
	for (const c of chips) {
		if (!c.some((x) => x.files)) files = false;
		notes &&= c.some((x) => x.notes);
	}
	// The times each date filter keeps, worked out once for every file.
	const dated = filters.flatMap((f) => {
		if (f.kind !== "edited" && f.kind !== "created") return [];
		const span = "when" in f ? whenSpan(f, now, weekStart) : { lo: now - f.days * DAY, hi: Infinity };
		return [{ edited: f.kind === "edited", ...span }];
	});
	const low = (f: readonly string[]): string[] => f.map((x) => x.toLowerCase());
	const spec: FileKeep = {
		kinds,
		exts: exts.map((e) => e.toLowerCase()),
		paths: filters.flatMap((f) => (f.kind === "path" ? [f.prefix.toLowerCase()] : [])),
		folders: folders ? folders.map(low) : null,
		all,
		scopes: choiceScopes.map(low),
		dated,
		// A chip keeps a file any of its choices that holds files keeps.
		chips: chips.map((c) => c.filter((x) => x.files).map((x) => x.spec)),
	};
	const paths = spec.paths;
	const keep = (path: string, st: { mtime: number; ctime: number } | null): boolean => keepsFile(spec, path, st);
	const within = (prefix: string): boolean => {
		const inside = (p: string): boolean =>
			`${p.toLowerCase().replace(/\/+$/u, "")}/`.startsWith(prefix.toLowerCase());
		if (paths.some(inside)) return true;
		// Any of the scopes: each one's folders inside; all of them: one scope's are enough.
		const scope = (f: readonly string[]): boolean => f.length > 0 && f.every(inside);
		return !!folders?.length && (all ? folders.some(scope) : folders.every(scope));
	};
	return { notes, files, keep, spec, nameOnly: filters.some((f) => f.kind === "title"), within };
};

type Run = {
	seq: number;
	text: string;
	filters: readonly Filter[];
	scope?: Where;
	paint: Paint;
	notes: (paint: Paint) => void;
	meaning?: boolean;
	order: Sort;
};

export class FilesSearch {
	private seq = 0;
	private last: Run | null = null;
	/** The last run's rows: a live refresh starts from them, so the line does not go back to "searching". */
	private rows: { seq: number; rows: FileItem[]; total: number } | null = null;
	/** The last run's lines (excerpts): a refresh shows them until its own come, so no line blinks out. */
	private lines = new Map<string, FileUnit>();
	/**
	 * The notes last drawn, and when: a refresh draws them again instead of searching the notes again, once their
	 * search is over (`more` false). `answered`: whether the files were let in by then.
	 */
	private notesLast: {
		seq: number;
		entries: Entry[];
		status: string;
		more: boolean;
		answered: boolean;
		at: number;
	} | null = null;
	/** What was drawn last: a refresh that would draw the same draws nothing. */
	private drawnLast: { entries: Entry[]; status: string } | null = null;
	private refreshAt = -Infinity;
	private refreshTimer: unknown = null;
	/**
	 * What the last search lies wholly inside (a lowered folder it does ranks normally for it), and its pins
	 * and lower ranks, worked out once for the lists in force.
	 */
	private within: ((prefix: string) => boolean) | null = null;
	private viewMemo: { all: Ranks; within: ((prefix: string) => boolean) | null; view: Ranks | null } | null = null;

	constructor(private readonly d: SessionDeps) {}

	/** The pins and lower ranks in force, as the last search applies them to the files: read now, so a pin shows at once. */
	get rankView(): Ranks | null {
		const all = this.d.ranks?.() ?? null;
		if (!all) return null;
		const m = this.viewMemo;
		if (m?.all === all && m.within === this.within) return m.view;
		const view = this.within ? all.without(all.within(this.within)) : all;
		this.viewMemo = { all, within: this.within, view };
		return view;
	}

	get api(): FilesApi {
		return this.d.api;
	}

	/** What Explain says about a listed file: its rank, its words, its pages and scores. */
	private facts = new Map<string, FileFacts>();

	/** The folders of any of these scopes. */
	private foldersOf(ids: readonly string[]): string[] {
		return (this.d.scopeFolders([...ids]) ?? []).flat();
	}

	factsOf(path: string): FileFacts | null {
		return this.facts.get(path) ?? null;
	}

	/** Whether this search shows files at all (Files on, and the filters and scope allow them). */
	applies(filters: readonly Filter[], scope?: Where): boolean {
		return this.lists(filters, scope).files;
	}

	/** What this search lists: notes, and files when Files is on and the filters and scope allow them. */
	lists(filters: readonly Filter[], scope?: Where): { notes: boolean; files: boolean } {
		if (!this.d.api.on()) return { notes: true, files: false };
		const w = this.wants(filters, scope);
		return { notes: w.notes, files: w.files };
	}

	/** What this search keeps of a file, by its filters and scope; null: it lists no file (or Files is off). */
	keeper(filters: readonly Filter[], scope?: Where): Wants["keep"] | null {
		if (!this.d.api.on()) return null;
		const w = this.wants(filters, scope);
		return w.files ? w.keep : null;
	}

	private wants(filters: readonly Filter[], scope?: Where): Wants {
		return wantsOf(filters, this.d.scopeFolders(scope), this.d.now(), whereAll(scope), this.d.weekStart(), (ids) =>
			this.foldersOf(ids),
		);
	}

	/** The window closed, or its box was emptied: nothing is drawn for it any more, nothing of it kept. */
	idle(): void {
		this.seq++;
		this.last = null;
		this.facts = new Map();
		this.rows = null;
		this.lines = new Map();
		this.notesLast = null;
		this.drawnLast = null;
		if (this.refreshTimer !== null) this.d.timers.clear(this.refreshTimer);
		this.refreshTimer = null;
	}

	/**
	 * The files index changed (a build moved on): the same search again, its rows and lines kept meanwhile,
	 * at most once in `REFRESH_MS`. Nothing is drawn unless what it finds differs from what is shown.
	 */
	refresh(): void {
		if (!this.last || this.refreshTimer !== null) return;
		const wait = this.refreshAt + REFRESH_MS - this.d.now();
		if (wait > 0) {
			this.refreshTimer = this.d.timers.set(() => {
				this.refreshTimer = null;
				this.refresh();
			}, wait);
			return;
		}
		this.refreshAt = this.d.now();
		const r = this.last;
		this.run(r.text, r.filters, r.scope, r.paint, r.notes, true, r.meaning, r.order);
	}

	/**
	 * A search: `notes` runs the notes search with the painter it is given; the files are asked first,
	 * so a warm worker is already at work when the notes' first paint comes. `meaning: false`: the window
	 * shows this search by words only (⌘J), and the files follow it. `order`: the window's sort; in Best match
	 * only, another order lists the plain results, as the notes do.
	 */
	run(
		text: string,
		filters: readonly Filter[],
		scope: Where | undefined,
		paint: Paint,
		notes: (paint: Paint) => void,
		live = false,
		meaning?: boolean,
		order: Sort = "best",
	): void {
		const seq = ++this.seq;
		const prevRows = live && this.rows ? this.rows : null;
		// A refresh keeps the lines shown until its own come; a new search starts without them.
		const prevLines = live ? this.lines : new Map<string, FileUnit>();
		if (!live) {
			this.lines = new Map();
			this.drawnLast = null;
		}
		// The notes of the run this refreshes, not of an earlier search.
		const prevNotes = live && this.notesLast?.seq === this.last?.seq ? this.notesLast : null;
		this.last = { seq, text, filters, scope, paint, notes, order, ...(meaning === false ? { meaning } : {}) };
		const now = this.d.now();
		const w = wantsOf(filters, this.d.scopeFolders(scope), now, whereAll(scope), this.d.weekStart(), (ids) =>
			this.foldersOf(ids),
		);
		if (!w.files) {
			notes(paint);
			return;
		}
		const api = this.d.api;
		const ranks = this.d.ranks?.() ?? null;
		const normal = ranks?.within(w.within) ?? [];
		const view = ranks?.without(normal) ?? null;
		// In Best match only, another order lists the plain results: the worker ranks as if nothing were pinned.
		const grouped = !!view && rankedIn(order, this.d.ranksApply?.() ?? "every");
		this.within = w.within;
		// Either-or chips with words: the files are searched by their words.
		const either = filters.flatMap((f) => (hasWords(f) ? [f.choices.map(choiceWords).filter(Boolean)] : []));
		// Filters alone, no word typed: the files they keep are listed, not searched.
		const listing = !text.trim() && !either.length;
		// Filters alone in one list: the notes and files in the order both are listed in, each row in its group.
		const listingOf = (): Listing => {
			const notesView = grouped ? (this.d.notesRanks?.() ?? null) : null;
			const filesView = grouped ? view : null;
			if (!notesView && !filesView) return { order };
			return { order, group: (e) => (e.file ? filesView : notesView)?.group(e.path) ?? NORMAL };
		};
		// A refresh whose notes had answered keeps them drawn while they are searched again: the names alone (more to
		// come) would take the full text's rows away, and the files would come above the notes once they are back.
		const keep = w.notes && prevNotes && !prevNotes.more ? prevNotes : null;
		if (keep) this.notesLast = { ...keep, seq };
		let notesIn: Entry[] | null = w.notes ? (keep?.entries ?? null) : [];
		let notesStatus = keep?.status ?? "";
		// Whether the notes have answered: a paint with a row, or their search's last word. One with no row while more
		// is to come (the names found nothing and the full text is on its way, by meaning's empty header) is not:
		// files drawn under it would be the first rows, and the notes would then come in above them. A refresh starts
		// answered only if the run it refreshes had let the files in.
		let notesAnswered = !w.notes || !!prevNotes?.answered;
		let files: FileItem[] | null = prevRows?.rows ?? null;
		let total = prevRows?.total ?? 0;
		let drawn = live;
		let hold: unknown = null;
		const status = (): string => {
			if (notesStatus) return notesStatus;
			const st = api.state();
			return st.phase === "ready" ? "" : `Files ${st.done.toLocaleString()} of ${st.files.toLocaleString()}`;
		};
		const draw = (): void => {
			if (seq !== this.seq) return;
			if (hold !== null) {
				this.d.timers.clear(hold);
				hold = null;
			}
			drawn = true;
			const entries = composeResults({
				notes: notesIn ?? [],
				files: notesAnswered ? files : null,
				layout: this.d.layout(),
				phase: api.state().phase,
				filesOnly: !w.notes,
				total,
				...(listing ? { listed: listingOf() } : {}),
			});
			const st = status();
			// A refresh that finds what is shown draws nothing: the list does not flicker while a build runs.
			const before = this.drawnLast;
			this.drawnLast = { entries, status: st };
			if (live && before && before.status === st && JSON.stringify(before.entries) === JSON.stringify(entries))
				return;
			paint(entries, st);
		};
		const notesPaint: Paint = (e, st, more) => {
			if (seq !== this.seq || (keep && more)) return;
			notesIn = e;
			notesStatus = st ?? "";
			notesAnswered ||= !more || e.some((x) => x.type !== "header");
			this.notesLast = {
				seq,
				entries: e,
				status: notesStatus,
				more: !!more,
				answered: notesAnswered,
				at: this.d.now(),
			};
			// The first paint waits a little for a warm worker's answer, so the files join it; one with no row yet (more
			// to come) waits the same for the notes' rows, so no empty list is drawn just before them.
			if (!drawn && files === null && api.warm()) {
				hold ??= this.d.timers.set(() => {
					hold = null;
					draw();
				}, JOIN_MS);
				return;
			}
			draw();
		};
		const show = (rows: FileItem[], n: number): void => {
			if (seq !== this.seq) return;
			files = rows;
			total = n;
			this.rows = { seq, rows, total: n };
			// Before the notes answer the files wait for them (nothing may be drawn above them later).
			if (notesAnswered) draw();
		};
		void (async () => {
			// Filters alone, no word: the files they keep, as the notes they keep are listed. The worker keeps them,
			// sorts them (pinned first and lowered last, as a query ranks) and sends the first rows only.
			if (listing) {
				const l = await api.list({
					keep: w.spec,
					order,
					// As many as the notes listed beside them.
					limit: FILTERED_LIST,
					...(normal.length ? { normal } : {}),
					...(view && !grouped ? { plain: true as const } : {}),
				});
				if (!l || seq !== this.seq) return;
				// The vault says last: a file gone, or changed so the filters no longer keep it, since the index heard.
				const top = l.files.flatMap((f) => {
					const st = this.d.stat(f.path);
					return st && w.keep(f.path, st) ? [{ ...f, ...st }] : [];
				});
				this.facts = new Map(
					top.map((h, i) => [
						h.path,
						{
							path: h.path,
							rank: i + 1,
							of: top.length,
							words: 0,
							matched: 0,
							pages: h.pages,
							score: 0,
							units: [],
							top: { score: 1, unit: 1 },
							listed: true,
						},
					]),
				);
				show(
					top.map((h) => fileItem({ ...h, units: [] }, prevLines, [], now)),
					l.total - (l.files.length - top.length),
				);
				return;
			}
			const limit = filters.length || scope ? 200 : FILE_ROWS * 2;
			const r = await api.query(text, {
				limit,
				...(meaning === false ? { meaning: false } : {}),
				...(either.length ? { either } : {}),
				...(normal.length ? { normal } : {}),
				...(view && !grouped ? { plain: true as const } : {}),
			});
			if (!r || seq !== this.seq) return;
			// A question goes by any of its words: no row is a partial one. A chip counts once.
			const queryWords = isQuestion(text)
				? 0
				: slotCount(
						withEither(
							parseQuery(text),
							either.map((c) => c.map((w) => ({ text: w }))),
						),
					);
			const found = r.hits.filter((h) => {
				const st = this.d.stat(h.path);
				if (!st || !w.keep(h.path, st)) return false;
				return !w.nameOnly || h.units.some((u) => u.n === 0 && !u.props);
			});
			// Pinned files first and lowered ones last, as the worker ranked them, before the first are listed.
			const kept = view && grouped ? byGroup(found, (h) => view.group(h.path)) : found;
			const make = (lines: ReadonlyMap<string, FileUnit>): FileItem[] =>
				kept.slice(0, FILE_ROWS).flatMap((h) => {
					const st = this.d.stat(h.path);
					if (!st) return [];
					const units = w.nameOnly ? h.units.filter((u) => u.n === 0 && !u.props) : h.units;
					const m = h.meaning ? { meaning: { by: h.meaning.by } } : {};
					const asTyped = h.matched > 0 && (h.exact ?? 0) >= h.matched ? { asTyped: true } : {};
					const near = h.edits ? { near: true } : {};
					const partial = !h.meaning && h.matched < queryWords ? { partial: true } : {};
					return [
						fileItem(
							{ path: h.path, pages: h.pages, units, ...st, ...m, ...asTyped, ...near, ...partial },
							lines,
							r.terms,
							now,
						),
					];
				});
			const words = text.split(/\s+/u).filter((w) => w && !w.startsWith("-")).length || 1;
			const listed = kept.slice(0, FILE_ROWS);
			const top = {
				score: listed[0]?.score ?? 1,
				unit: Math.max(1e-9, ...listed.flatMap((h) => h.units.filter((u) => u.n > 0).map((u) => u.score))),
			};
			this.facts = new Map(
				kept.slice(0, FILE_ROWS).map((h, i) => [
					h.path,
					{
						path: h.path,
						rank: i + 1,
						of: Math.min(kept.length, FILE_ROWS),
						words,
						matched: h.matched,
						pages: h.pages,
						score: h.score,
						units: h.units,
						top,
						...(h.meaning ? { meaning: h.meaning } : {}),
						...(r.meaning ? { info: r.meaning } : {}),
					},
				]),
			);
			show(make(prevLines), kept.length);
			// One line from each row's pages, for the rows in view.
			const want = kept
				.slice(0, LINE_ROWS)
				.flatMap((h) => h.units.filter((u) => u.n > 0).map((u) => ({ path: h.path, n: u.n })));
			if (!want.length || w.nameOnly) return;
			// Marked with the words this search found, chips included, as the drawn page is.
			const ex = await api.excerpts(text, want, undefined, r.terms).catch(() => []);
			if (seq !== this.seq || !ex.length) return;
			for (const x of ex) {
				const f = this.facts.get(x.path);
				if (f) f.labels = { ...f.labels, [x.n]: x.label };
			}
			const lines = new Map(
				ex.map((x) => [`${x.path}#${x.n}`, { n: x.n, label: x.label, text: x.text, marks: x.marks }]),
			);
			this.lines = lines;
			show(make(lines), kept.length);
		})().catch(() => {
			// The files worker failed: the line says none, the notes are untouched.
			show([], 0);
		});
		// A refresh: the files index changed, not the notes; the notes shown are drawn again once their search is over.
		// Still searching (more to come), they are searched again: the search drawing them paints the old run.
		if (w.notes && prevNotes && !prevNotes.more && this.d.now() - prevNotes.at >= NOTES_SETTLED_MS)
			notesPaint(prevNotes.entries, prevNotes.status);
		else if (w.notes) notes(notesPaint);
		else notesPaint([], "");
	}
}

import { folderName, type Ranks } from "../pins/ranks";
import type { Recent } from "./recent";
import type { App } from "obsidian";
import { choiceLabel, type Filter, filterLabel } from "../filters/filter";
import { excluder } from "../index/gather";
import type { Progress } from "../index/feeder";
import { filterPhrases, quotedPhrases } from "../rank";
import { holdsNote, whereAll, whereIds, wireScope, type Where } from "../scopes/where";
import type { JetClient } from "../worker/jet-client";
import type { EitherWire, ExplainReply } from "../worker/protocol";
import { hasWords } from "../filters/either";
import {
	type Context,
	type FilterWords,
	type NoteContext,
	noteView,
	realNames,
	searchView,
	tagNames,
	titleOnlyView,
	type Namer,
	type View,
	viewLines,
} from "./view";

/** What the window lists. */
const LIMIT = 50;

/** Pinned, or ranked lower by itself or by its folder: what the explanation says of it. */
const rankOf = (ranks: Ranks | null, path: string): Pick<NoteContext, "rank"> => {
	if (ranks?.pinned(path)) return { rank: { pinned: true } };
	const why = ranks?.lowerOf(path) ?? null;
	if (!why) return {};
	return { rank: { lower: "folder" in why ? folderName(why.folder) : null } };
};

/** The search as it ran, and the note asked about (none: the search alone). */
export type ExplainRequest = {
	text: string;
	mode: "words" | "meaning";
	scope?: Where;
	/** The names of the scopes searched in. */
	scopeNames?: readonly string[];
	/** The scopes of an "and" join deleted since the search was set (`goneFrom`). */
	scopesGone?: number;
	filters: readonly Filter[];
	/** The sort's name as the window shows it, and whether it is by relevance. */
	sort: string;
	byRelevance: boolean;
	/** In Best match only, sorted otherwise: the search ranked as if nothing were pinned or lowered. */
	plain?: boolean;
	path: string | null;
	/** The note's name as shown. */
	name: string;
	/** The heading the window lists the note under now (null: it is not listed). */
	shown: string | null;
	/** Listed as a recent note of the scope, nothing typed: one you opened, or one by its last edit. */
	recent?: Recent;
	/** The notes the scope keeps and the notes the filters keep, with the scope's already applied (null: none). */
	inScope: ReadonlySet<string> | null;
	narrowed: ReadonlySet<string> | null;
	/** The either-or chips as the search sent them to the worker. */
	either?: EitherWire;
	/** What the search lists, notes and files, with Search files on (absent: notes only). */
	lists?: { notes: boolean; files: boolean };
	/** The window lists nothing. */
	none?: boolean;
};

export type Explained = {
	search: View;
	note: View | null;
	/** The search the views were made from, as they say it (a file's own view is made from it too). */
	context: Context;
	/** The explanation as lines of a report; names of words and notes only when `names`. */
	lines(names: boolean): string[];
};

/** What the explainer needs of the plugin. */
export type ExplainDeps = {
	app: App;
	client: JetClient;
	/** The index is open (it opens it if asleep). */
	ensure: () => Promise<void>;
	/** The model is in the worker (it loads it if the worker slept); asked only for an explanation by meaning. */
	ensureMeaning?: () => Promise<boolean>;
	progress: () => Progress;
	excluded: () => readonly string[];
	/** The pins and lower ranks in force (null: none). */
	ranks?: () => Ranks | null;
};

/** What a filter says with its values, and without the vault's own words (a tag, a property, a folder, a note). */
const filterWords = (f: Filter): FilterWords => {
	const [head, value] = filterLabel(f);
	const text = `${head} ${value}`.trim();
	switch (f.kind) {
		case "either":
			return {
				text,
				hidden: f.choices
					.map((c) =>
						"text" in c ? "a word" : "all" in c ? "several filters" : filterWords(c.filter).hidden,
					)
					.join(" or "),
			};
		case "prop":
			return { text, hidden: "property" };
		case "tag":
			return { text, hidden: "tag" };
		case "path":
			return { text, hidden: head };
		case "links":
			return { text, hidden: "links to a note" };
		case "scope":
			return { text, hidden: "a scope" };
		default:
			return { text, hidden: text };
	}
};

/** The views as the window shows them, and as lines for a report (tags in place of the names unless `names`). */
const explained = (
	req: ExplainRequest,
	context: Context,
	build: (n: Namer) => { search: View; note: View | null },
): Explained => ({
	...build(realNames),
	context,
	lines: (names) => {
		const v = build(names ? realNames : tagNames());
		const head = names ? `search "${req.text.trim()}"` : "the search";
		return [head, ...viewLines(v.search), ...(v.note ? ["", ...viewLines(v.note)] : [])];
	},
});

/**
 * Explains a search the window just ran. It asks the worker only now, once; no search calls it. The facts only
 * the main thread knows (the exclude rules, the scope, the filters, a quoted phrase) are added to what the
 * worker found.
 */
export class Explainer {
	constructor(private readonly d: ExplainDeps) {}

	async run(req: ExplainRequest): Promise<Explained> {
		const ctx: Context = {
			text: req.text,
			mode: req.mode,
			scoped: whereIds(req.scope).length > 0,
			scopeNames: [...(req.scopeNames ?? [])],
			all: whereAll(req.scope),
			filters: req.filters.length,
			filterItems: req.filters.filter((f) => f.kind !== "title").map(filterWords),
			titleOnly: req.filters.some((f) => f.kind === "title"),
			...(req.lists ? { lists: req.lists } : {}),
			...(req.none ? { none: true } : {}),
			sort: req.sort,
			byRelevance: req.byRelevance,
			limit: LIMIT,
			building: this.d.progress(),
			// The notes the scope keeps, as joined: none (or none the vault still has), so nothing typed lists nothing.
			...(req.inScope && !holdsNote(req.inScope, (p) => !!this.d.app.vault.getFileByPath(p))
				? { scopeEmpty: true }
				: {}),
			// Scopes deleted from an "and" join: the names are only of those left.
			...(req.scopesGone ? { scopesGone: req.scopesGone } : {}),
			// The chips with a word, as the search sent them (a chip of filters only narrowed).
			...(req.filters.some(hasWords)
				? {
						either: req.filters.flatMap((f) =>
							hasWords(f)
								? [
										f.choices.map((c) =>
											"text" in c
												? { word: c.text }
												: "all" in c
													? { word: choiceLabel(c) }
													: { filter: filterWords(c.filter) },
										),
									]
								: [],
						),
					}
				: {}),
		};
		// As the search applied the pins and lower ranks: a lowered folder the search lies inside ranks normally.
		const all = req.plain ? null : (this.d.ranks?.() ?? null);
		const normal = all?.withinNotes(req.narrowed ?? req.inScope) ?? [];
		const ranks = all?.without(normal) ?? null;
		// Names only: the worker's text index is not what the window searched, so it is not asked.
		if (ctx.titleOnly) return this.titleOnly(req, ctx, ranks);
		await this.d.ensure();
		if (req.mode === "meaning") await this.d.ensureMeaning?.();
		const { app, client } = this.d;
		const reply: ExplainReply = await client.explain({
			mode: req.mode,
			text: req.text,
			path: req.path,
			limit: LIMIT,
			allow: req.narrowed ? [...req.narrowed] : undefined,
			...(req.narrowed ? {} : wireScope(req.scope)),
			...(req.either?.length ? { either: req.either } : {}),
			...(normal.length ? { normal } : {}),
			...(req.plain ? { plain: true as const } : {}),
		});
		const note: NoteContext | null =
			req.path === null
				? null
				: {
						name: req.name,
						excluded: excluder(app, this.d.excluded())(req.path),
						inScope: req.inScope ? req.inScope.has(req.path) : null,
						passesFilters: req.narrowed ? req.narrowed.has(req.path) : null,
						phrase: await this.phrase(req.mode, req.text, req.path, reply),
						shown: req.mode === "words" ? req.shown : null,
						...rankOf(ranks, req.path),
						...(req.mode === "words" && req.recent ? { recent: req.recent } : {}),
					};
		const build = (n: Namer): { search: View; note: View | null } => ({
			search: searchView(ctx, reply, n),
			note: note ? noteView(ctx, reply, note, n) : null,
		});
		return explained(req, ctx, build);
	}

	private titleOnly(req: ExplainRequest, ctx: Context, ranks: Ranks | null): Explained {
		const note: NoteContext | null =
			req.path === null
				? null
				: {
						name: req.name,
						excluded: excluder(this.d.app, this.d.excluded())(req.path),
						inScope: req.inScope ? req.inScope.has(req.path) : null,
						passesFilters: req.narrowed ? req.narrowed.has(req.path) : null,
						phrase: null,
						shown: req.shown,
						...rankOf(ranks, req.path),
					};
		return explained(req, ctx, (n) => ({
			search: titleOnlyView(ctx, null, n),
			note: note ? titleOnlyView(ctx, note, n) : null,
		}));
	}

	/** Whether the note holds the search's quoted phrases (null: none were quoted, or it is not listed). */
	private async phrase(mode: string, text: string, path: string, reply: ExplainReply): Promise<boolean | null> {
		const phrases = quotedPhrases(text);
		if (mode !== "words" || !phrases.length || reply.kind !== "words" || reply.note?.rank == null) return null;
		const file = this.d.app.vault.getFileByPath(path);
		if (!file) return null;
		const hit = { path, score: 0, matched: 0, edits: 0, exact: 0 };
		const kept = await filterPhrases(
			[hit],
			phrases,
			async () => `${file.basename}\n${await this.d.app.vault.cachedRead(file)}`,
		);
		return kept.length > 0;
	}
}

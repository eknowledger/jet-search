import { type App, type CachedMetadata, getAllTags, parseFrontMatterAliases, Platform, type TFile } from "obsidian";
import { type JetData, frecency } from "./data";
import { runPhrases } from "./engine/analyzer";
import { parseQuery, type Query, slotCount, withEitherPaths } from "./engine/query";
import { cutExcerpt, hasPhrase } from "./excerpt/excerpt";
import { boostSequences, type ChoicePhrases, filterPhrases, PHRASE_CHECK_LIMIT, quotedPhrases } from "./rank";
import { iconOf } from "./host";
import { Cancelled, type Feeder } from "./index/feeder";
import { yieldTask } from "./index/slice";
import { age, crumb, titleOf } from "./modal/format";
import { choiceFilters, choiceWords, FILTERED_LIST, type Filter, filterLabel, filterText } from "./filters/filter";
import { chipWords, type EitherChip, hasWords, narrows, oneKindEach, wireChips } from "./filters/either";
import type { Entry, Paint, Sort } from "./modal/jet-modal";
import { type MetaField, type MetaHit, MetaIndex, type MetaNote } from "./tier0/meta";
import { type NameHit, NameIndex } from "./tier0/names";
import type { SearchedNotes } from "./index/searched";
import { foldWord } from "./tier0/fold";
import { rankedIn, type Ranks } from "./pins/ranks";
import { correctedChip, correctedWays } from "./corrected";

/**
 * The text as names are matched against it: `-word` taken out (and names holding it
 * left out), quotes dropped, `#tag` and `key:value` as their value, as the engine reads a query.
 */
export const namesQuery = (text: string): { text: string; excluded: Set<string> } => {
	const kept: string[] = [];
	const excluded = new Set<string>();
	for (const m of text.matchAll(/"([^"]*)"?|[^\s"]+/gu)) {
		if (m[1] !== undefined) {
			kept.push(m[1]);
			continue;
		}
		const piece = m[0];
		if (piece.startsWith("-") && piece.length > 1) {
			for (const w of piece
				.slice(1)
				.replace(/^(?!\p{N}+:\p{N})[\p{L}\p{N}_-]+:(?=.)/u, "")
				.split(/[^\p{L}\p{N}]+/u))
				if (w) excluded.add(foldWord(w));
			continue;
		}
		kept.push(piece.replace(/^#/, "").replace(/^(?!\p{N}+:\p{N})[\p{L}\p{N}_-]+:(?=.)/u, ""));
	}
	return { text: kept.join(" ") + (/\s$/u.test(text) ? " " : ""), excluded };
};
import type { AnswerCandidate } from "./answers/answers";
import { answerExcerpt } from "./answers/show";
import { contentWords, isQuestion } from "./meaning/question";
import { goneFrom, holdsNote, joinNames, notesIn, type Where, whereAll, whereIds, wireScope } from "./scopes/where";
import type { JetClient } from "./worker/jet-client";
import type { EitherWire, QueryReply } from "./worker/protocol";
import { fail, noted, warned } from "./diag/diag";
import { FLAG, recorder, wordCount } from "./diag/recorder";
import { nothingTyped } from "./empty-box";
import { emptyScopes } from "./modal/empty-scope";
import { CORE_OPERATOR, CORE_REGEX } from "./query/tokens";

type Item = Extract<Entry, { type: "item" }>;

/** What the recovery screen is for: the search's scopes and chips, and whether its scope holds no note. */
type Recovery = {
	scope?: Where;
	chips?: readonly EitherChip[];
	either?: EitherWire;
	/** The scope holds no note: said so, and no other spelling is offered. */
	empty?: boolean;
	/** Count the notes everywhere for "Search everywhere" (a words count: not for Title only or by meaning). */
	count?: boolean;
};

/** Scope members for a scoped search (the ScopeKeeper). */
export type ScopeMembers = {
	ensure(): void;
	membersOf(id: string): ReadonlySet<string>;
	/** Its name, and where a note created in it goes (the no-results screen). */
	describe?(id: string): { name: string; create: string; query?: string } | null;
	/** Why the note is in the scope when not by its folder ("via project"), else null. */
	via?(id: string, path: string): string | null;
};

/** The notes a filter keeps (FilterSets). */
export type FilterNotes = {
	notes(f: Filter): ReadonlySet<string>;
	/** What the note has that the filter asked for ("type = status-report", "edited Oct 2"). */
	reason?(f: Filter, path: string): string | null;
};

/**
 * Obsidian Search's own operators: `line:`, `section:`, `block:`, `task:` (and its
 * forms) and a /regex/. Jet does not answer them; it offers core Search with the same query.
 * One starts a word wherever the box's reader starts one: after a space or a bracket.
 */
const CORE_ONLY = new RegExp(`(^|[\\s()])(?:${CORE_OPERATOR}|${CORE_REGEX})`, "u");

/** Whether the text uses an operator only Obsidian's Search understands. */
export const wantsCoreSearch = (text: string): boolean => CORE_ONLY.test(text);

type Shown = NonNullable<Item["excerpt"]> & { offset: number; reason?: string };

/** A note's first line of prose (no headings, properties or empty lines), for a meaning row with none of the words. */
const firstLine = (body: string): string | null => {
	for (const raw of body.replace(/^---\n[\s\S]*?\n---\n?/, "").split("\n")) {
		const l = raw.trim();
		if (!l || /^(#|---|```|>\s*\[!|!\[|\|)/.test(l)) continue;
		return l.length > 160 ? `${l.slice(0, 157)}…` : l;
	}
	return null;
};

/** Titles shown above the text hits for a name-like query. */
/** Tier 0 on a phone is built in slices of at most this many ms, in chunks of this many notes. */
const NAMES_SLICE_MS = 4;
const NAMES_CHUNK = 50;
const MAX_TITLES = 8;
/** With either-or chips, the names are matched this many ways at most (one choice of each chip a way). */
const NAME_WAYS = 16;
/** Answers (experiment): notes taken from each list, by words and by meaning, for the re-rank. */
const ANSWER_POOL = 50;
/** Answers (experiment): how long the text rests before its answers are looked for. */
const ANSWER_PAUSE_MS = 250;
/** Excerpts are cut for this many content rows (the visible ones and a little more). */
const EXCERPT_ROWS = 24;
/** Notes found by a heading, tag or property while the index builds. */
const MAX_META = 20;
/** Frontmatter keys Tier 0 already covers (aliases, tags) or that say nothing (position, styling). */
const SKIP_PROPERTIES = new Set(["aliases", "alias", "tags", "tag", "cssclasses", "cssclass", "position"]);

/** Name hits by score alone. */
const byScore = (a: NameHit, b: NameHit): number => b.score - a.score;

/** Name hits in the names' own order: the name or alias as typed first, then score, the shorter text, the lower id. */
const nameOrder = (a: NameHit, b: NameHit): number =>
	Number(b.exact) - Number(a.exact) || b.score - a.score || a.text.length - b.text.length || a.id - b.id;

/**
 * Name hits of several matchings, the best of each note kept (by `order`), best first; with pins and lower
 * ranks, a note's group (`group`) first.
 */
const bestNames = (
	lists: readonly NameHit[][],
	order: (a: NameHit, b: NameHit) => number,
	group?: (h: NameHit) => number,
): NameHit[] => {
	const best = new Map<number, NameHit>();
	for (const list of lists)
		for (const h of list) {
			const had = best.get(h.id);
			if (!had || order(h, had) < 0) best.set(h.id, h);
		}
	const hits = [...best.values()];
	return hits.sort(group ? (a, b) => group(a) - group(b) || order(a, b) : order).slice(0, 40);
};

/** Every marked span of a name is a whole word of it ("Climate" in "Climate report", not "Clim"). */
const wholeWords = (text: string, ranges: ReadonlyArray<readonly [number, number]>): boolean =>
	ranges.length > 0 && ranges.every(([, b]) => b >= text.length || !/[\p{L}\p{N}]/u.test(text[b] as string));

/**
 * Answers the modal's text: Tier 0 names in the same frame, then the worker's
 * ranked full text, merged so the selection stays put: titles first for a
 * name-like query, then hits in the text with an excerpt; one ranked list otherwise.
 */
export class Search {
	private names: NameIndex | null = null;
	/** The rules of the notes searched the names were built under. */
	private namesRules = "";
	/** Tier 0 is being built in slices (a phone): changes meanwhile are applied when it is done. */
	private namesBuilding = false;
	private readonly namesTouched = new Map<string, TFile>();
	private readonly namesGone = new Set<string>();
	/** Headings, tags and properties, only while the content index is not ready. */
	private meta: MetaIndex | null = null;
	private metaRules = "";
	private readonly idOf = new Map<string, number>();
	/** The scope and filters of the list being composed (for the rows' reasons). */
	private why: { scope?: Where; filters: readonly Filter[] } = { filters: [] };
	private readonly pathOf = new Map<number, string>();
	private nextId = 1;
	/** The open modal's current text and painter, to re-run when the index changes. */
	private current: {
		text: string;
		paint: Paint;
		scope?: Where;
		filters?: readonly Filter[];
		meaning?: { on: boolean; offered: boolean; both?: boolean };
		/** The order chosen: a live refresh keeps it. */
		order?: Sort;
		/** With either-or chips: what a note can match (each word, each chip once). */
		slots?: number;
	} | null = null;

	/**
	 * The notes the list being composed may list (null: any): a lowered folder that holds them all ranks
	 * normally for it, since lowering everything would change nothing. And its pins and lower ranks, worked
	 * out once for the lists in force.
	 */
	private allowedNow: ReadonlySet<string> | null = null;
	private viewMemo: { all: Ranks; allowed: ReadonlySet<string> | null; view: Ranks | null } | null = null;
	private normal: string[] = [];
	/** In Best match only, sorted otherwise: the engines rank as if nothing were pinned. */
	private plainNow = false;

	constructor(
		private readonly app: App,
		/** The notes searched: the folders left out and Obsidian's excluded files are not. */
		private readonly searched: SearchedNotes,
		private readonly client: JetClient,
		private readonly feeder: Feeder,
		private readonly data: () => JetData,
		private readonly scopes?: ScopeMembers,
		private readonly filterNotes?: FilterNotes,
		/** The pins and lower ranks in force (null: nothing pinned or lowered). */
		private readonly ranks: () => Ranks | null = () => null,
	) {}

	/**
	 * The pins and lower ranks in force, as the last list applies them (the window groups its rows by them):
	 * read now, so a pin made since shows at once.
	 */
	get rankView(): Ranks | null {
		const all = this.ranks();
		if (!all) return null;
		const m = this.viewMemo;
		if (m?.all === all && m.allowed === this.allowedNow) return m.view;
		const view = all.without(all.withinNotes(this.allowedNow));
		this.viewMemo = { all, allowed: this.allowedNow, view };
		return view;
	}

	/**
	 * Results for `text`, inside the scope `scope` when given, or any of several:
	 * its members filter Tier 0 and the worker, which holds the same sets (sent before this query:
	 * messages arrive in order).
	 */
	list(
		text: string,
		paint: Paint,
		scope?: Where,
		filters: readonly Filter[] = [],
		meaning?: { on: boolean; offered: boolean; both?: boolean },
		order: Sort = "best",
	): void {
		const cur: NonNullable<Search["current"]> = { text, paint, scope, filters, meaning, order };
		this.current = cur;
		this.why = { scope, filters };
		let inScope: ReadonlySet<string> | null = null;
		const sc = this.scopes;
		if (scope !== undefined && whereIds(scope).length && sc) {
			sc.ensure();
			inScope = notesIn(scope, (id) => sc.membersOf(id));
		}
		// Filters: their notes, intersected with the scope's; "Title only" searches names alone. An either-or chip
		// of filters only narrows as they do; one with a word goes to the index beside the text.
		const chips = filters.filter((f): f is EitherChip => f.kind === "either");
		const worded = chips.filter(hasWords);
		const sets = oneKindEach(filters).filter((f) => f.kind !== "title" && narrows(f));
		// Search by meaning reads a chip's words as plain text.
		const said = worded.length ? `${chipWords(worded)} ${text}`.trim() : text;
		const titleOnly = filters.some((f) => f.kind === "title");
		let narrowed: Set<string> | null = null;
		if (sets.length && this.filterNotes) {
			const fn = this.filterNotes;
			const [first, ...rest] = sets.map((f) => fn.notes(f));
			narrowed = new Set(
				[...(first ?? [])].filter((p) => (!inScope || inScope.has(p)) && rest.every((r) => r.has(p))),
			);
		}
		const names = this.nameIndex();
		const allowed: ReadonlySet<string> | null = narrowed ?? inScope;
		// A scope that holds no note, as its members (held here already) say, or none the vault still has (its last
		// note just deleted, before the scopes catch up): nothing is searched in it.
		const empty = !!inScope && !holdsNote(inScope, (p) => !!this.app.vault.getFileByPath(p));
		const all = this.ranks();
		const normal = all?.withinNotes(allowed) ?? [];
		const view = all?.without(normal) ?? null;
		// In Best match only, another order lists the plain results: the engines rank as if nothing were pinned.
		const grouped = rankedIn(order, this.data().settings.ranksApply);
		this.normal = normal;
		this.plainNow = !!view && !grouped;
		this.allowedNow = allowed;
		const rank = view && grouped ? (p: string): number => view.group(p) : undefined;
		if (!text.trim() && !worded.length) {
			// Filters alone in a scope that holds no note: said so, not that no note matches them; nothing is offered.
			if (empty) {
				paint(
					[
						emptyScopes(
							this.described(scope).map((d) => d.name),
							whereAll(scope),
							{},
							this.gone(scope),
						),
					],
					this.status(),
				);
				return;
			}
			// Title only with nothing typed yet: the notes it would search in, not "no notes match".
			const every = titleOnly && !sets.length && !inScope;
			paint(
				this.listed(
					every ? new Set(this.searched.notes().map((f) => f.path)) : (allowed ?? new Set<string>()),
					order,
					rank,
				),
				this.status(),
			);
			return;
		}
		const nq = namesQuery(text);
		const named = (id: number): boolean => {
			const path = this.pathOf.get(id) ?? "";
			if (allowed && !allowed.has(path)) return false;
			if (!nq.excluded.size) return true;
			return !titleOf(path)
				.split(/[^\p{L}\p{N}]+/u)
				.some((w) => w && nq.excluded.has(foldWord(w)));
		};
		// The chips with a word, as the worker takes them: each choice's words, or its filter's notes (the worker
		// keeps them to the scope and the other filters, as it does every note). A chip of filters only has narrowed.
		const wire: EitherWire = wireChips(worded, (f) => this.filterNotes?.notes(f) ?? new Set<string>());
		const chipQuery = wire.length ? withEitherPaths(parseQuery(text), wire).q : null;
		if (chipQuery) cur.slots = slotCount(chipQuery);
		// Still being built in slices (a large vault on a phone): the worker's list comes alone, and the
		// names join it when they are ready.
		const namesFor = (t: string, choices: readonly EitherChip[] = worded): NameHit[] =>
			worded.length
				? this.chipNames(names, t, choices, named, rank)
				: (names?.match(t, {
						limit: 40,
						allow: allowed || nq.excluded.size ? named : undefined,
						...(rank ? { rank } : {}),
					}) ?? []);
		let tier0 = namesFor(nq.text);
		// Title only means names alone: headings and properties are left out too.
		const meta = titleOnly ? [] : this.metaHits(nq.text, allowed);
		const now = Date.now();
		// Answers (experiment): a question searched by meaning, or both ways, is re-ranked by the line
		// that answers it once the first lists are shown; from then on they paint no more.
		if (meaning?.on && !titleOnly && this.data().settings.answers && isQuestion(text)) {
			const show = paint;
			let answered = false;
			paint = (e, st, more) => {
				if (!answered) show(e, st, more);
			};
			this.answers(text, show, () => (answered = true), scope, narrowed, now);
		}
		// By words and by meaning at once: both lists painted together, each
		// as it arrives; meaning's rows carry `meaning: true`, and the modal groups them as you chose.
		let out = paint;
		if (meaning?.both && !titleOnly) {
			let w: Entry[] = [];
			let m: Entry[] = [];
			let ws = "";
			let ms = "";
			// Each list is still to come until its search answers.
			let wMore = true;
			let mMore = true;
			const draw = (): void => paint([...w, ...m], ws || ms, wMore || mMore);
			this.byMeaning(
				text,
				(e, st, more) => {
					m = e.filter((x) => x.type === "item");
					ms = st ?? "";
					mMore = !!more;
					draw();
				},
				scope,
				narrowed,
				now,
				said,
			);
			out = (e, st, more) => {
				w = e;
				ws = st ?? "";
				wMore = !!more;
				draw();
			};
		} else if (meaning?.on && !titleOnly) {
			// Search by meaning alone: its own list. In a scope that holds no note nothing is near: said so, as by words,
			// with no count everywhere (the one there is counts words).
			if (empty) this.nothingIn(text, paint, { scope, chips, either: wire, count: false });
			else this.byMeaning(text, paint, scope, narrowed, now, said);
			return;
		}
		// Whether this search has answered (a paint with nothing more to come): a failure after that leaves the answer.
		let answered = false;
		const say = out;
		out = (e, st, more) => {
			if (!more) answered = true;
			say(e, st, more);
		};
		/** The search ends here with the names it found, said so, unless it has answered or a newer one runs. */
		const end = (st: string): void => {
			if (!answered && this.current === cur) out(this.compose(tier0, null, now, new Map(), meta), st);
		};
		const words = this.compose(tier0, null, now, new Map(), meta);
		// Nothing yet from the names: the full text is on its way, said so. Title only searches the names alone: they
		// are its answer, unless a scope that holds no note is said so after them.
		const nothing = titleOnly && empty && !words.length;
		out(
			meaning?.offered ? this.offerMeaning(words) : words,
			this.status() || (words.length || titleOnly ? "" : "Searching…"),
			!titleOnly || nothing,
		);
		if (titleOnly) {
			// Names alone, and none in a scope that holds no note: said so, with no count (it counts the words).
			if (nothing) this.nothingIn(text, out, { scope, chips, either: wire, count: false });
			return;
		}
		void (async () => {
			// Clock reads for the flight recorder: when this starts (after the names are drawn, so it holds nothing
			// back), once the index is ready, once the worker answered, and as each draw is done.
			const t0 = performance.now();
			const cold = !this.client.running;
			const building = this.feeder.progress !== null;
			try {
				await this.feeder.ensure();
			} catch (e) {
				const cleared = e instanceof Cancelled;
				if (!cleared) fail("index.open", "Jet Search: the index could not be opened", e);
				// Cleared or rebuilt meanwhile, the names found are this search's answer (the next key searches the new
				// index); else they are, said so.
				end(cleared ? this.status() : "Full text unavailable (see console)");
				return;
			}
			const t1 = performance.now();
			// Quoted phrases, and Chinese, Japanese and Thai stretches (which pairs would match across words):
			// more candidates from the worker, kept if their text has the phrase.
			const phrases = [...quotedPhrases(text), ...runPhrases(text)];
			const choicePhrases = chipQuery ? phrasesOf(chipQuery) : undefined;
			const checking = phrases.length > 0 || !!choicePhrases?.phrases.some((p) => p !== undefined);
			let reply = await this.client.query(text, {
				limit: checking ? PHRASE_CHECK_LIMIT : 50,
				...(narrowed ? {} : wireScope(scope)),
				allow: narrowed ? [...narrowed] : undefined,
				...(wire.length ? { either: wire } : {}),
				...(normal.length ? { normal } : {}),
				...(view && !rank ? { plain: true as const } : {}),
			});
			if (!reply) {
				recorder.superseded();
				return;
			}
			const t2 = performance.now();
			if (reply.broken) void this.feeder.recover();
			// A word searched as another (a wrong first letter): the names the corrected words match too, guesses
			// the list names (so kept with the names, not marked as typed).
			if (reply.fixes?.length) {
				const fixes = reply.fixes;
				const chipsFixed = worded.map((c) => correctedChip(c, fixes));
				const chipsTo = chipsFixed.flatMap((c) => c.to);
				// A name the letters as typed match too keeps that (it is no guess), with the correction's better score.
				const sure = new Set(tier0.filter((h) => !h.near).map((h) => h.id));
				const fixedNames = (w: { text: string; to: readonly string[] }): NameHit[] =>
					namesFor(
						w.text,
						chipsFixed.map((c) => c.chip),
					).map((h): NameHit => (sure.has(h.id) ? h : { ...h, near: true, fixed: [...w.to, ...chipsTo] }));
				const ways = correctedWays(nq.text, fixes);
				// Only a chip's choice corrected: the text as typed, with the corrected chips.
				if (!ways.length && worded.length) ways.push({ text: nq.text, to: [] });
				tier0 = bestNames([tier0, ...ways.map(fixedNames)], nameOrder, this.groupOf(rank));
			}
			if (checking) {
				const hits = await filterPhrases(reply.hits, phrases, (p) => this.read(p), choicePhrases);
				if (this.current?.text !== text) {
					recorder.superseded();
					return;
				}
				reply = { ...reply, hits };
				// A title row holds the phrase too, or its note does (19:30 is no note named "…-30").
				const holding = new Set(hits.map((h) => h.path));
				tier0 = tier0.filter((h) => {
					const path = this.pathOf.get(h.id) ?? "";
					return holding.has(path) || phrases.every((p) => hasPhrase(titleOf(path), p));
				});
			} else {
				// Several words typed without quotes: notes that have them in that order go first.
				const hits = await boostSequences(reply.hits, text, (p) => this.read(p));
				if (this.current?.text !== text) {
					recorder.superseded();
					return;
				}
				reply = { ...reply, hits };
			}
			const offer = (e: Entry[]): Entry[] => (meaning?.offered ? this.offerMeaning(e) : e);
			const first = this.compose(tier0, reply, now, new Map(), meta);
			if (!first.length) {
				out(offer(await this.recovery(text, { scope, chips, either: wire, empty })), this.status());
				return;
			}
			out(offer(first), this.status());
			const t3 = performance.now();
			const flags =
				FLAG.words |
				(scope !== undefined || narrowed ? FLAG.scoped : 0) |
				(cold ? FLAG.cold : 0) |
				(building ? FLAG.building : 0) |
				(reply.broken ? FLAG.broken : 0) |
				(reply.rare ? FLAG.rare : 0) |
				(phrases.length ? FLAG.phrase : 0);
			const chars = text.length;
			const words = wordCount(text);
			const hits = reply.hits.length;
			// Excerpts for the rows people see, cut from Obsidian's cached text, unless turned off.
			if (!this.data().settings.excerpts) {
				recorder.add(flags, chars, words, hits, t3 - t0, t1 - t0, reply.ms, t2 - t1 - reply.ms, t3 - t2, 0);
				return;
			}
			const typed = [...typedWords(chipWords(worded)), ...typedWords(text)];
			const excerpts = await this.excerpts(
				first,
				reply.terms,
				typed,
				/\s$/u.test(text) ? undefined : typed.at(-1),
			);
			if (excerpts.size) out(offer(this.compose(tier0, reply, now, excerpts, meta)), this.status());
			const t4 = performance.now();
			recorder.add(flags, chars, words, hits, t4 - t0, t1 - t0, reply.ms, t2 - t1 - reply.ms, t3 - t2, t4 - t3);
		})().catch((e: unknown) => {
			fail("search.words", "Jet Search: search failed", e);
			// Said, as when the index cannot open: the names are this search's answer, not one still at work.
			end("Full text unavailable (see console)");
		});
	}

	/**
	 * The modal opened (on its recents): build Tier 0 just after that paint, so the first letter only
	 * matches. Building in the keystroke cost the first letter of a session ~30 ms during a first build.
	 */
	warm(): void {
		// The saved index opens in the worker meanwhile, so it is ready by the time the names are. A failure
		// is left to the first search, which tries again and says so.
		this.feeder.ensure().catch((e: unknown) => {
			if (!(e instanceof Cancelled)) noted("index.open", e);
		});
		window.setTimeout(() => {
			this.nameIndex();
			if (this.indexNotReady()) this.metaIndex();
		}, 0);
	}

	/**
	 * The names for a search with either-or chips: the names that match the text with one choice of each chip
	 * (its words, or within its filter's notes), the best of each name kept, best first.
	 */
	private chipNames(
		names: NameIndex | null,
		text: string,
		chips: readonly EitherChip[],
		named: (id: number) => boolean,
		rank?: (path: string) => number,
	): NameHit[] {
		if (!names) return [];
		let ways: Array<{ words: string[]; sets: Array<ReadonlySet<string>> }> = [{ words: [], sets: [] }];
		for (const chip of chips) {
			const next: typeof ways = [];
			for (const w of ways)
				for (const c of chip.choices) {
					if (next.length >= NAME_WAYS) break;
					next.push({
						words: choiceWords(c) ? [...w.words, namesQuery(choiceWords(c)).text.trim()] : w.words,
						sets: [
							...w.sets,
							...choiceFilters(c).map((x) => this.filterNotes?.notes(x) ?? new Set<string>()),
						],
					});
				}
			ways = next;
		}
		return bestNames(
			ways.map((w) => {
				// The chips' words are whole; the text's last word is still being typed, unless it ends in a space.
				const q = text.trim() ? `${w.words.join(" ")} ${text}` : `${w.words.join(" ")} `;
				if (!q.trim()) return [];
				const allow = (id: number): boolean =>
					named(id) && w.sets.every((s) => s.has(this.pathOf.get(id) ?? ""));
				return names.match(q, { limit: 40, allow, ...(rank ? { rank } : {}) });
			}),
			byScore,
			this.groupOf(rank),
		);
	}

	/** A name hit's group by the pins and lower ranks, when they rank the list. */
	private groupOf(rank: ((path: string) => number) | undefined): ((h: NameHit) => number) | undefined {
		return rank ? (h) => rank(this.pathOf.get(h.id) ?? "") : undefined;
	}

	/** Nothing to search (the window closed, or its box was emptied): nothing kept live, nothing of it kept. */
	idle(): void {
		this.current = null;
		this.why = { filters: [] };
	}

	/** Notes changed while the modal is open: run its text again (the selection stays). */
	refresh(): void {
		const c = this.current;
		if (c && !nothingTyped(c.text, c.filters ?? []))
			this.list(c.text, c.paint, c.scope, c.filters, c.meaning, c.order);
	}

	/** A question searched by words: the first header offers By meaning (⌘J). */
	private offerMeaning(entries: Entry[]): Entry[] {
		const i = entries.findIndex((e) => e.type === "header" && !e.plain);
		const h = entries[i];
		return h?.type === "header" ? entries.map((e, j) => (j === i ? { ...h, mode: "words" as const } : e)) : entries;
	}

	/**
	 * By meaning: the notes nearest the question, each with a "by meaning" badge, and
	 * as its excerpt the line with most of the question's words, else the note's first line.
	 */
	private byMeaning(
		text: string,
		paint: Paint,
		scope: Where | undefined,
		narrowed: Set<string> | null,
		now: number,
		/** What is asked: the text, with the words of its chips when it has any. */
		said = text,
	): void {
		const head = (n: number): Entry => ({ type: "header", label: "By meaning", count: n, mode: "meaning" });
		const cur = this.current;
		// Whether this search has answered (a paint with nothing more to come): a failure after that leaves the answer.
		let answered = false;
		const say = paint;
		paint = (e, st, more) => {
			if (!more) answered = true;
			say(e, st, more);
		};
		/** The search ends here, said so, unless it has answered or a newer one runs. */
		const end = (st: string): void => {
			if (!answered && this.current === cur) paint([head(0)], st);
		};
		paint([head(0)], this.status() || "Searching by meaning…", true);
		void (async () => {
			const t0 = performance.now();
			const cold = !this.client.running;
			const building = this.feeder.progress !== null;
			try {
				await this.feeder.ensure();
			} catch (e) {
				const cleared = e instanceof Cancelled;
				if (!cleared) fail("index.open", "Jet Search: the index could not be opened", e);
				// Ended, as by words: cleared or rebuilt meanwhile (the next key searches the new index), or said so.
				end(cleared ? this.status() : "Search by meaning unavailable (see console)");
				return;
			}
			// The first question of the session loads the model; vectors follow in the background.
			await this.feeder.ensureMeaning?.();
			if (this.current?.text !== text) {
				recorder.superseded();
				return;
			}
			const t1 = performance.now();
			const normal = this.normal;
			const r = await this.client.nearest(said, {
				k: 50,
				...(narrowed ? {} : wireScope(scope)),
				allow: narrowed ? [...narrowed] : undefined,
				...(normal.length ? { normal } : {}),
				...(this.plainNow ? { plain: true as const } : {}),
			});
			if (!r || this.current?.text !== text) {
				recorder.superseded();
				return;
			}
			const t2 = performance.now();
			const rows = (excerpts: Map<string, Shown>): Entry[] => {
				const items: Item[] = [];
				for (const n of r.near) {
					const file = this.app.vault.getFileByPath(n.path);
					if (!file) continue;
					const ex = excerpts.get(n.path);
					items.push(
						this.item(file, now, {
							badge: "by meaning",
							meaning: true,
							excerpt: ex ? { text: ex.text, marks: ex.marks, more: 0 } : null,
							// Its excerpt's line and the question's words, for the preview.
							hit: { terms: contentWords(said), offset: ex?.offset },
						}),
					);
				}
				return items.length
					? [head(items.length), ...items]
					: [{ type: "notice", title: `Nothing near “${said.trim()}” yet` }, ...this.wordsInstead()];
			};
			const first = rows(new Map());
			paint(first, this.status());
			const t3 = performance.now();
			const flags =
				FLAG.meaning |
				(scope !== undefined || narrowed ? FLAG.scoped : 0) |
				(cold ? FLAG.cold : 0) |
				(building ? FLAG.building : 0);
			const chars = text.length;
			const nWords = wordCount(text);
			const hits = r.near.length;
			if (!this.data().settings.excerpts) {
				recorder.add(flags, chars, nWords, hits, t3 - t0, t1 - t0, r.ms, t2 - t1 - r.ms, t3 - t2, 0);
				return;
			}
			const words = contentWords(said);
			const ex = new Map<string, Shown>();
			await Promise.all(
				first
					.filter((e): e is Item => e.type === "item")
					.slice(0, EXCERPT_ROWS)
					.map(async (it) => {
						const file = this.app.vault.getFileByPath(it.path);
						if (!file) return;
						const body = withoutTitleLine(await this.app.vault.cachedRead(file), it.title);
						const cut = words.length ? cutExcerpt(body, words, { exact: words }) : null;
						if (cut) ex.set(it.path, { text: cut.text, marks: cut.marks, more: 0, offset: cut.offset });
						else {
							const line = firstLine(body);
							if (line) ex.set(it.path, { text: line, marks: [], more: 0, offset: 0 });
						}
					}),
			);
			if (this.current?.text === text) paint(rows(ex), this.status());
			const t4 = performance.now();
			recorder.add(flags, chars, nWords, hits, t4 - t0, t1 - t0, r.ms, t2 - t1 - r.ms, t3 - t2, t4 - t3);
		})().catch((e: unknown) => {
			fail("search.meaning", "Jet Search: search by meaning failed", e);
			// Said, as when the index cannot open: this search's answer, not one still at work.
			end("Search by meaning unavailable (see console)");
		});
	}

	/**
	 * Answers (experiment): the notes the question's content words and its meaning find, read
	 * from Obsidian's cache and re-ranked in the worker by the line that best answers it. Each row shows
	 * that line, its figures coloured, with a meter of how much of the question it holds.
	 */
	private answers(
		text: string,
		paint: Paint,
		done: () => void,
		scope: Where | undefined,
		narrowed: Set<string> | null,
		now: number,
	): void {
		void (async () => {
			// Once typing pauses: a question typed on is not re-ranked at every key.
			await new Promise((r) => window.setTimeout(r, ANSWER_PAUSE_MS));
			if (this.current?.text !== text) return;
			try {
				await this.feeder.ensure();
			} catch (e) {
				if (!(e instanceof Cancelled)) noted("index.open", e);
				return;
			}
			await this.feeder.ensureMeaning?.();
			if (this.current?.text !== text) return;
			const pool = await this.client.answerPool(text, {
				k: ANSWER_POOL,
				...(narrowed ? {} : wireScope(scope)),
				allow: narrowed ? [...narrowed] : undefined,
			});
			if (this.current?.text !== text) return;
			const byWords = new Set(pool.words);
			const byMeaning = new Set(pool.meaning);
			const notes = await Promise.all(
				[...new Set([...pool.words, ...pool.meaning])].map(async (path): Promise<AnswerCandidate | null> => {
					const file = this.app.vault.getFileByPath(path);
					if (!file) return null;
					const body = await this.app.vault.cachedRead(file);
					const fm = this.app.metadataCache.getFileCache(file)?.frontmatterPosition;
					const both = byWords.has(path) && byMeaning.has(path);
					return {
						path,
						title: titleOf(path),
						text: body,
						bodyStart: fm ? Math.min(body.length, fm.end.offset) : 0,
						from: both ? "both" : byWords.has(path) ? "words" : "meaning",
					};
				}),
			);
			if (this.current?.text !== text) return;
			const r = await this.client.answers(
				text,
				notes.filter((n): n is AnswerCandidate => !!n),
				pool.meaning,
			);
			if (!r || this.current?.text !== text || !r.order.length) return;
			const by = new Map(r.ranked.map((x) => [x.path, x]));
			// The meter: each line's score against the best one's.
			const best = Math.max(...r.ranked.map((x) => x.score), 1e-9);
			const excerpts = this.data().settings.excerpts;
			const items: Item[] = [];
			for (const path of r.order) {
				const a = by.get(path);
				const file = this.app.vault.getFileByPath(path);
				if (!a || !file) continue;
				const shown = a.line && excerpts ? answerExcerpt(a.line.text, text) : null;
				items.push(
					this.item(file, now, {
						badge: a.from === "both" ? "both" : a.from === "words" ? "by words" : "by meaning",
						meaning: a.from === "meaning",
						excerpt: shown ? { text: shown.text, marks: shown.marks, more: 0 } : null,
						hit: { terms: contentWords(text), offset: a.line?.offset },
						answer: { strength: a.score / best, nums: shown?.nums ?? [], line: a.line?.text ?? "" },
					}),
				);
			}
			done();
			paint([{ type: "header", label: "Answers", count: items.length, answers: true }, ...items], this.status());
		})().catch((e: unknown) => fail("search.answers", "Jet Search: finding answers failed", e));
	}

	/** Nothing by meaning: the same words searched as words is one key away. */
	private wordsInstead(): Entry[] {
		return [{ type: "header", label: "Try instead", plain: true, mode: "meaning" }];
	}

	/**
	 * Filters with no text: the notes they keep, most recently changed first, or in the order chosen,
	 * sorted before the first 50 are taken so "oldest first" shows the oldest.
	 */
	private listed(allowed: ReadonlySet<string>, order: Sort = "best", rank?: (path: string) => number): Entry[] {
		const now = Date.now();
		const by: Record<Sort, (a: TFile, b: TFile) => number> = {
			best: (a, b) => b.stat.mtime - a.stat.mtime,
			"edited-new": (a, b) => b.stat.mtime - a.stat.mtime,
			"edited-old": (a, b) => a.stat.mtime - b.stat.mtime,
			"created-new": (a, b) => b.stat.ctime - a.stat.ctime,
			"created-old": (a, b) => a.stat.ctime - b.stat.ctime,
			title: (a, b) =>
				titleOf(a.path).localeCompare(titleOf(b.path), undefined, { numeric: true, sensitivity: "base" }),
		};
		// Pins and lower ranks first, before the first 50 are taken.
		const cmp = by[order];
		// Every set allowed is of the notes searched (the scopes' members and the filters' notes are), so a folder
		// left out lists nothing here.
		const found = [...allowed].map((p) => this.app.vault.getFileByPath(p)).filter((f): f is TFile => !!f);
		const group = rank ? new Map(found.map((f) => [f, rank(f.path)] as const)) : null;
		const files = found.sort(
			group ? (a, b) => (group.get(a) as number) - (group.get(b) as number) || cmp(a, b) : cmp,
		);
		if (!files.length) return [{ type: "notice", title: "No notes match these filters" }];
		return [
			{ type: "header", label: "Results", count: files.length },
			...files.slice(0, FILTERED_LIST).map((f) => this.item(f, now, {})),
		];
	}

	private status(): string {
		const p = this.feeder.progress;
		if (p) return `Indexing ${p.done} of ${p.total}…`;
		const m = this.feeder.meaningProgress;
		return m ? `Giving notes their meaning: ${m.done} of ${m.total}…` : "";
	}

	private compose(
		tier0: NameHit[],
		reply: QueryReply | null,
		now: number,
		excerpts: Map<string, Shown>,
		meta: readonly MetaHit[] = [],
	): Entry[] {
		const core: Entry[] = this.current && this.wantsCore(this.current) ? [this.coreRow(this.current)] : [];
		return [...core, ...this.composeHits(tier0, reply, now, excerpts, meta)];
	}

	/**
	 * "Search with Obsidian Search": the text with the chips written in Obsidian's own syntax, so the
	 * hand-off searches what you asked, not the whole vault. Chips it has no syntax for are named.
	 */
	/** Whether the words, or the words of a choice (`(line:(a b) or #home)`), use one of Obsidian's operators. */
	private wantsCore(c: { text: string; filters?: readonly Filter[] }): boolean {
		return (
			wantsCoreSearch(c.text) ||
			!!c.filters?.some((f) => f.kind === "either" && f.choices.some((x) => wantsCoreSearch(choiceWords(x))))
		);
	}

	private coreRow(c: { text: string; scope?: Where; filters?: readonly Filter[] }): Entry {
		const q = (v: string): string => (/[\s"]/u.test(v) ? `"${v.replace(/"/g, "")}"` : v);
		const parts: string[] = [];
		const left: string[] = [];
		// Several scopes: any of them, ORed. One Obsidian has no syntax for would make the ORed rest
		// narrower than the search, so then no scope is written and they are all named (wider, as for one).
		const ds = this.described(c.scope);
		if (ds.some((d) => !d.query)) left.push(...ds.map((d) => d.name));
		else if (ds.length === 1) parts.push(ds[0]?.query as string);
		else if (ds.length) parts.push(`(${ds.map((d) => `(${d.query})`).join(" OR ")})`);
		// A filter in Obsidian's syntax, or null when it has none.
		const written = (f: Filter): string | null =>
			f.kind === "tag"
				? `tag:${f.tag}`
				: f.kind === "path"
					? `path:${q(f.prefix)}`
					: f.kind === "prop"
						? `[${f.key}:${q(f.value)}]`
						: null;
		for (const f of c.filters ?? []) {
			if (f.kind === "title") continue;
			// An either-or chip is its choices ORed, when Obsidian can say every one of them.
			const w =
				f.kind === "either"
					? f.choices.map((x) => {
							const ws = choiceFilters(x).map(written);
							if (ws.some((y) => y === null)) return null;
							const all = [...ws, choiceWords(x)].filter(Boolean);
							return all.length > 1 ? `(${all.join(" ")})` : (all[0] ?? null);
						})
					: [written(f)];
			if (w.every((x): x is string => x !== null))
				parts.push(f.kind === "either" ? `(${w.join(" OR ")})` : (w[0] as string));
			else left.push(filterLabel(f).join(" ").trim());
		}
		const query = [...parts, c.text.trim()].filter(Boolean).join(" ");
		return {
			type: "core",
			query,
			detail: `“${query}” in Obsidian's Search${left.length ? ` (without ${left.join(", ")})` : ""}`,
		};
	}

	private composeHits(
		tier0: NameHit[],
		reply: QueryReply | null,
		now: number,
		excerpts: Map<string, Shown>,
		meta: readonly MetaHit[] = [],
	): Entry[] {
		const titles: Item[] = [];
		const shown = new Set<string>();
		// Rows found only by a near spelling of a word (or a name by scattered letters) are guesses: left out
		// when other rows hold as many of the words without one ("cast" in a note, not cat and cost).
		// A note the worker left out for an excluded word goes from the titles too (-pommes and Tarte Tatin).
		if (reply?.left?.length) {
			const left = new Set(reply.left);
			tier0 = tier0.filter((h) => !left.has(this.pathOf.get(h.id) ?? ""));
		}
		// A word typed with an apostrophe (we'll, it's): a title without one is a guess (Well Made).
		if (/\p{L}['\u2019]\p{L}/u.test(this.current?.text ?? ""))
			tier0 = tier0.map((h) => (/['\u2019]/u.test(h.text) ? h : { ...h, near: true }));
		const sureTitle = tier0.some((h) => !h.near);
		// A question is ranked by any of its words (the worker leaves its question words out): no row is a
		// partial one, and the score alone orders them.
		const question = isQuestion(this.current?.text ?? "");
		const queryWords =
			this.current && !question ? (this.current.slots ?? parseQuery(this.current.text).words.length) : 0;
		let sure = sureTitle ? Number.POSITIVE_INFINITY : 0;
		for (const h of reply?.hits ?? []) if (h.edits === 0 && h.matched > sure) sure = h.matched;
		const most = Math.max(0, ...(reply?.hits ?? []).map((h) => h.matched));
		const guess = (matched: number): boolean => sure >= matched && sure > 0;
		// A title that is a guess goes when a title holds the words as typed (Cast list, not Cats), and when
		// notes do, unless it is a near spelling: then it comes right after those notes (Recipie ideas after the
		// notes with recipe ideas; not Cabinets for cae).
		if (sureTitle) tier0 = tier0.filter((h) => !h.near);
		const behind: NameHit[] = [];
		const notesHoldAll = most > 0 && guess(most);
		// A word that is rare here puts the notes that hold it before names and folders that only come close
		// (another form of the word, a near spelling, a folder called that); a name equal to it stays first.
		const later: NameHit[] = [];
		// A word searched as another: the corrections each note holds, for the line (a title row's from its note).
		const held = reply?.fixes?.length ? new Map(reply.hits.map((h) => [h.path, h.fixes] as const)) : null;
		const fixesOf = (path: string, h?: NameHit): { fixes?: readonly string[] } => {
			const f = held?.get(path) ?? h?.fixed;
			return f?.length ? { fixes: f } : {};
		};
		for (const h of tier0) {
			if (h.near && notesHoldAll) {
				if (h.spelled) behind.push(h);
				continue;
			}
			// A title that is a guess (scattered letters, a near spelling) goes after the text rows.
			if ((reply?.rare && !h.exact) || (h.near && !h.fixed && (reply?.hits.length ?? 0) > 0)) {
				later.push(h);
				continue;
			}
			const path = this.pathOf.get(h.id);
			const file = path ? this.app.vault.getFileByPath(path) : null;
			if (!file || shown.has(file.path)) continue;
			shown.add(file.path);
			titles.push(
				this.item(file, now, {
					titleRanges: h.field === "name" ? h.ranges : [],
					badge: h.field === "alias" ? h.text : h.field === "path" ? "path" : undefined,
					hit: { terms: reply?.terms ?? [] },
					...((h.exact || wholeWords(h.text, h.ranges)) && !h.near ? { asTyped: true } : {}),
					...(h.near ? { near: true } : {}),
					...(held ? fixesOf(file.path, h) : {}),
				}),
			);
			if (titles.length >= MAX_TITLES) break;
		}
		const data = this.data();
		const hits = (reply?.hits ?? [])
			.filter((h) => h.edits === 0 || !guess(h.matched))
			.map((h) => ({ ...h, score: h.score * frecency(data, h.path, now) }))
			.sort(
				(a, b) =>
					(question ? 0 : b.matched - a.matched) || (b.choices ?? 0) - (a.choices ?? 0) || b.score - a.score,
			);
		const text: Item[] = [];
		const late = (h: NameHit): void => {
			const path = this.pathOf.get(h.id);
			const file = path ? this.app.vault.getFileByPath(path) : null;
			if (!file || shown.has(file.path)) return;
			shown.add(file.path);
			text.push(
				this.item(file, now, {
					titleRanges: h.field === "name" ? h.ranges : [],
					badge: h.field === "alias" ? h.text : h.field === "path" ? "path" : undefined,
					hit: { terms: reply?.terms ?? [] },
					...(h.near ? { near: true } : {}),
					...(held ? fixesOf(file.path, h) : {}),
				}),
			);
		};
		for (const h of hits) {
			if (!question && h.matched < most) behind.splice(0).forEach(late);
			if (shown.has(h.path)) continue;
			const file = this.app.vault.getFileByPath(h.path);
			if (!file) continue;
			const ex = excerpts.get(h.path);
			text.push(
				this.item(file, now, {
					excerpt: ex ? { text: ex.text, marks: ex.marks, more: ex.more } : null,
					hit: { terms: reply?.terms ?? [], offset: ex?.reason ? undefined : ex?.offset },
					...(h.matched > 0 && h.exact >= h.matched ? { asTyped: true } : {}),
					...(h.edits > 0 ? { near: true } : {}),
					...(h.matched < queryWords ? { partial: true } : {}),
					...(h.fixes ? { fixes: h.fixes } : {}),
					...(ex?.reason ? { reasons: [...this.reasons(h.path), ex.reason] } : {}),
				}),
			);
			shown.add(h.path);
		}
		for (const h of [...behind, ...later]) late(h);
		// While the index builds: notes it has not reached yet, found by a heading, tag or property.
		for (const m of meta) {
			if (shown.has(m.path)) continue;
			const file = this.app.vault.getFileByPath(m.path);
			if (!file) continue;
			shown.add(m.path);
			text.push(
				this.item(file, now, { excerpt: { text: m.field.text, marks: m.marks, more: 0 }, hit: { terms: [] } }),
			);
		}
		// A word searched as another: what the search corrected, on the first header (the window makes the line).
		const corrected = reply?.fixes?.length
			? { corrected: { text: this.current?.text ?? "", fixes: reply.fixes } }
			: {};
		if (!titles.length)
			return text.length ? [{ type: "header", label: "Results", count: text.length, ...corrected }, ...text] : [];
		const out: Entry[] = [{ type: "header", label: "Titles", count: titles.length, ...corrected }, ...titles];
		if (text.length) out.push({ type: "header", label: "In text", count: text.length }, ...text);
		return out;
	}

	private item(file: TFile, now: number, extra: Partial<Item>): Item {
		const reasons = this.reasons(file.path);
		return {
			type: "item",
			path: file.path,
			title: titleOf(file.path),
			titleRanges: [],
			crumb: crumb(file.path),
			meta: age(file.stat.mtime, now),
			icon: iconOf(this.app, file),
			mtime: file.stat.mtime,
			ctime: file.stat.ctime,
			...(reasons.length ? { reasons } : {}),
			...extra,
		};
	}

	/** Why a row matched beyond its text: the filters' values, and the scope rule when not its folder. */
	private reasons(path: string): string[] {
		const out: string[] = [];
		const { scope, filters } = this.why;
		for (const f of filters) {
			const r = f.kind === "title" ? null : (this.filterNotes?.reason?.(f, path) ?? null);
			if (r) out.push(r);
		}
		// Several scopes: the reason of the first one holding the note.
		const sc = this.scopes;
		const id = sc ? whereIds(scope).find((x) => sc.membersOf(x).has(path)) : undefined;
		const via = id !== undefined ? (sc?.via?.(id, path) ?? null) : null;
		if (via) out.push(via);
		return out;
	}

	/** Each scope searched in, as the list names it and where a note created in it goes; a scope gone is left out. */
	private described(scope: Where | undefined): Array<{ name: string; create: string; query?: string }> {
		return whereIds(scope).flatMap((id) => {
			const d = this.scopes?.describe?.(id) ?? null;
			return d ? [d] : [];
		});
	}

	/** The scopes of an "and" join deleted since the search was set. */
	private gone(scope: Where | undefined): number {
		return goneFrom(scope, (id) => !!this.scopes?.describe?.(id));
	}

	/** The recovery screen alone, painted when it is ready (nothing was searched first: Title only, by meaning). */
	private nothingIn(text: string, paint: Paint, o: Recovery): void {
		const cur = this.current;
		void this.recovery(text, { ...o, empty: true }).then(
			(e) => {
				if (e.length) paint(e, this.status());
			},
			(e: unknown) => {
				fail("search.recovery", "Jet Search: what to try instead could not be found", e);
				// The search still ends, with nothing found: it is not one still at work.
				if (this.current === cur) paint([], this.status());
			},
		);
	}

	/**
	 * Nothing matched: the spelling the vault uses, and creating the note. Inside a
	 * scope: also searching everywhere, with its count, and creating
	 * the note in the scope. A scope that holds no note (`empty`, known from its members) is said so, calmly: the
	 * words were not the problem, and another spelling would be searched in the same empty scope, so none is offered.
	 */
	private async recovery(
		text: string,
		{ scope, chips = [], either = [], empty = false, count = true }: Recovery = {},
	): Promise<Entry[]> {
		const s = empty ? null : await this.client.call({ op: "suggest", text });
		// Typed on meanwhile: this text's recovery is not shown, so it asks nothing more.
		if (this.current?.text !== text) return [];
		const n = (k: number): string => `${k} note${k === 1 ? "" : "s"}`;
		const t = text.trim();
		// What was searched, its chips written as typed.
		const said = [...chips.map(filterText), t].filter(Boolean).join(" ");
		// Several scopes: named together; a note is created in the first one.
		const ds = this.described(scope);
		const names = ds.map((x) => x.name);
		const all = whereAll(scope);
		const d = ds[0] ? { name: joinNames(names, all), create: ds[0].create, first: ds[0].name } : null;
		// The notice, then "Try instead" and the suggestions as cards.
		// A note is created only with text to name it after.
		const notice: Entry = empty
			? emptyScopes(names, all, { widen: !!d, create: t.length > 0 }, this.gone(scope))
			: { type: "notice", title: d ? `No results for “${said}” in ${d.name}` : `No results for “${said}”` };
		// Scopes joined by "and" with no note in all of them: the window's own line alone, as the host paints it.
		if (notice.type === "join-empty") return [notice];
		const out: Entry[] = [notice, { type: "header", label: "Try instead", plain: true }];
		if (d) {
			const found = count
				? await this.client.count(text, { limit: 50, ...(either.length ? { either } : {}) })
				: null;
			const k = found?.hits.length ?? 0;
			out.push({
				type: "widen",
				label: `Search everywhere for “${said}”`,
				detail: found
					? k
						? `${k >= 50 ? "50+" : k} ${k === 1 ? "note" : "notes"} outside ${d.name}`
						: "Nothing there either"
					: undefined,
			});
		}
		if (s?.text)
			out.push({ type: "search", query: s.text, detail: `Written that way in ${n(s.notes)}`, spelling: true });
		// A note is named after the text typed; with chips alone there is none to name it after.
		if (t)
			out.push(
				d
					? { type: "create", text: t, detail: `In ${d.first} · ${d.create}` }
					: { type: "create", text: t, detail: "A new note with this name" },
			);
		return out;
	}

	private async read(path: string): Promise<string | null> {
		const f = this.app.vault.getFileByPath(path);
		if (!f) return null;
		// The note's name counts as part of its text for phrases (a phrase that is the title).
		return `${f.basename}\n${await this.app.vault.cachedRead(f)}`;
	}

	private async excerpts(
		entries: Entry[],
		terms: readonly string[],
		exact: readonly string[],
		typing?: string,
	): Promise<Map<string, Shown>> {
		const out = new Map<string, Shown>();
		if (!terms.length) return out;
		const rows = entries
			.filter((e): e is Item => e.type === "item" && e.excerpt !== undefined)
			.slice(0, EXCERPT_ROWS);
		await Promise.all(
			rows.map(async (r) => {
				const file = this.app.vault.getFileByPath(r.path);
				if (!file) return;
				const ex = cutExcerpt(withoutTitleLine(await this.app.vault.cachedRead(file), r.title), terms, {
					exact,
					typing,
					whole: true,
				});
				if (ex) {
					out.set(r.path, { text: ex.text, marks: ex.marks, more: ex.more, offset: ex.offset });
					return;
				}
				// Not in the body: a property holds it (the "summary" badge).
				for (const f of properties(this.app.metadataCache.getFileCache(file) ?? {})) {
					const value = f.text.slice(f.text.indexOf(": ") + 2);
					const px = cutExcerpt(value, terms, { exact, typing, whole: true });
					if (!px) continue;
					out.set(r.path, {
						text: px.text,
						marks: px.marks,
						more: 0,
						offset: 0,
						reason: f.text.slice(0, f.text.indexOf(": ")),
					});
					return;
				}
			}),
		);
		return out;
	}

	// ── Tier 0 before the index ─────────────────────────────

	/** Whether the content index cannot answer for every note yet: never built, or building now. */
	private indexNotReady(): boolean {
		return this.feeder.progress !== null || this.data().indexedAt === null;
	}

	/** Headings, tags and properties matching `text` while the index is not ready; nothing after. */
	private metaHits(text: string, allowed: ReadonlySet<string> | null = null): MetaHit[] {
		if (!this.indexNotReady()) {
			this.meta = null;
			return [];
		}
		if (!text.trim()) return [];
		return this.metaIndex().match(text, { limit: MAX_META, allow: allowed ? (p) => allowed.has(p) : undefined });
	}

	private metaIndex(): MetaIndex {
		const rules = this.searched.rules;
		if (!this.meta || this.metaRules !== rules) {
			this.meta = new MetaIndex(this.searched.notes().map((f) => this.metaNote(f)));
			this.metaRules = rules;
		}
		return this.meta;
	}

	private metaNote(file: TFile): MetaNote {
		const cache = this.app.metadataCache.getFileCache(file);
		const fields: MetaField[] = [];
		if (cache) {
			for (const h of cache.headings ?? []) fields.push({ kind: "heading", text: h.heading });
			for (const t of new Set(getAllTags(cache) ?? [])) fields.push({ kind: "tag", text: t });
			fields.push(...properties(cache));
		}
		return { path: file.path, fields };
	}

	// ── Tier 0 names: built on first open, kept by events ────────────────

	private nameIndex(): NameIndex | null {
		const rules = this.searched.rules;
		if (this.names && this.namesRules === rules) return this.names;
		if (this.namesBuilding) return null;
		// The first time, or a folder left out or searched again since: built from the notes searched.
		this.names = null;
		this.namesRules = rules;
		const files = this.searched.notes();
		if (!Platform.isMobile) {
			this.names = new NameIndex(files.map((f) => this.nameItem(f)));
			return this.names;
		}
		// A phone is several times slower and the names are built on its main thread: in slices of at most
		// 4 ms, with the app drawing and answering between them. A small vault is done in the first slice.
		const index = new NameIndex();
		let at = 0;
		const slice = (): boolean => {
			const t0 = performance.now();
			while (at < files.length) {
				index.fill(files.slice(at, at + NAMES_CHUNK).map((f) => this.nameItem(f)));
				at += NAMES_CHUNK;
				if (performance.now() - t0 >= NAMES_SLICE_MS) break;
			}
			return at >= files.length;
		};
		const finish = (): void => {
			index.settle();
			// Notes that came, moved or went while the slices ran.
			for (const path of this.namesGone) {
				const id = this.idOf.get(path);
				if (id === undefined) continue;
				index.remove(id);
				this.idOf.delete(path);
				this.pathOf.delete(id);
			}
			for (const f of this.namesTouched.values()) index.upsert(this.nameItem(f));
			this.namesGone.clear();
			this.namesTouched.clear();
			this.names = index;
			this.namesBuilding = false;
		};
		this.namesBuilding = true;
		if (slice()) {
			finish();
			return index;
		}
		void (async () => {
			do await yieldTask();
			while (!slice());
			finish();
			this.refresh();
		})().catch((e: unknown) => {
			this.namesBuilding = false;
			this.namesGone.clear();
			this.namesTouched.clear();
			warned("names.list", "Jet Search: the names could not be listed", e);
		});
		return null;
	}

	private nameItem(file: TFile): { id: number; name: string; aliases: string[]; path: string } {
		let id = this.idOf.get(file.path);
		if (id === undefined) {
			id = this.nextId++;
			this.idOf.set(file.path, id);
			this.pathOf.set(id, file.path);
		}
		const aliases = parseFrontMatterAliases(this.app.metadataCache.getFileCache(file)?.frontmatter) ?? [];
		return { id, name: file.basename, aliases, path: file.path };
	}

	/** A note appeared or its aliases changed: its name is findable in the same frame. */
	nameChanged(file: TFile): void {
		if (file.extension !== "md") return;
		// Made in a folder left out, or moved into one: its name goes, as its text does.
		if (this.searched.leftOut(file.path)) {
			this.nameDeleted(file.path);
			return;
		}
		if (!this.names) {
			if (this.namesBuilding) this.namesTouched.set(file.path, file);
			return;
		}
		this.names.upsert(this.nameItem(file));
	}

	nameRenamed(file: TFile, from: string): void {
		const id = this.idOf.get(from);
		if (id !== undefined) {
			this.idOf.delete(from);
			this.idOf.set(file.path, id);
			this.pathOf.set(id, file.path);
		}
		this.nameChanged(file);
	}

	nameDeleted(path: string): void {
		// While the names are built in slices the note may be in the list or not yet: settled at the end.
		if (this.namesBuilding) {
			this.namesGone.add(path);
			this.namesTouched.delete(path);
			return;
		}
		const id = this.idOf.get(path);
		if (id === undefined) return;
		this.idOf.delete(path);
		this.pathOf.delete(id);
		this.names?.remove(id);
	}
}

/** The phrase choices of a query's chips, by the bit each choice has in a hit's `picked`. */
const phrasesOf = (q: Query): ChoicePhrases | undefined => {
	const chips = q.either?.chips;
	if (!chips) return undefined;
	const phrases: Array<readonly string[] | undefined> = [];
	const bits = chips.map((chip) =>
		chip.map((c) => {
			phrases.push(c.phrases);
			return phrases.length - 1;
		}),
	);
	return { chips: bits, phrases };
};

/** The words as typed (not excluded with a minus), for the excerpt's choice of line. */
const typedWords = (text: string): string[] =>
	text
		.replace(/"/g, " ")
		.split(/\s+/)
		.filter((w) => w && !w.startsWith("-"));

/**
 * The note's first heading blanked when it only repeats the note's name, so the excerpt shows a line
 * that says something (offsets are kept: the line becomes spaces).
 */
export const withoutTitleLine = (text: string, title: string): string => {
	const m = /^#[ \t]+(.+)$/m.exec(text.slice(0, 4096));
	if (!m || m[1]?.trim().toLowerCase() !== title.trim().toLowerCase()) return text;
	return text.slice(0, m.index) + " ".repeat(m[0].length) + text.slice(m.index + m[0].length);
};

/** A note's property values as `key: value` fields (one per list item); objects are skipped. */
const properties = (cache: CachedMetadata): MetaField[] => {
	const out: MetaField[] = [];
	for (const [key, value] of Object.entries(cache.frontmatter ?? {})) {
		if (SKIP_PROPERTIES.has(key.toLowerCase())) continue;
		for (const v of Array.isArray(value) ? value : [value])
			if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
				if (String(v).trim()) out.push({ kind: "property", text: `${key}: ${String(v)}` });
	}
	return out;
};

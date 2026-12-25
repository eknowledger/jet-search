import { filterText, validFilter } from "./filters/filter";
import { scopeText } from "./query/scope-text";
import { normalizeScopes, type OwnMode, type Scope } from "./scopes/model";
import { type Combo, KEY_ACTIONS, TAP_KEYS, type TapKey } from "./keys/keymap";
import { NTH } from "./keys/nth";
import type { BothLayout, MeaningMode } from "./modal/both";
import { DEFAULT_TRACE_MINUTES, TRACE_MINUTES } from "./diag/trace";
import { FAMILIES, type FamilyId, parseExts } from "./files/ui/families";
import { HARD_MAX_FILE_MB } from "./files/pool/budget";
import { NO_LISTS, validLists } from "./pins/lists";
import type { RankLists, RanksApply } from "./pins/ranks";
import { validSlots } from "./quick/pool";

/**
 * Data saved before "every scope" existed (no `scopeMode` yet): Suggest was the default then, so a
 * scope on Suggest was on the default. It follows "every scope" now; Auto and in: only were chosen.
 */
const migrateModes = (scopes: Scope[], before: boolean): Scope[] => {
	if (before) for (const s of scopes) if (s.mode === "suggest") s.mode = "default";
	return scopes;
};

/**
 * What Jet keeps in its data.json (settings and the frecency store): settings,
 * the notes you opened (for recents and the frecency boost) and your recent searches.
 */

/** The line under the search box: icons, words, or no readout. */
export type Readout = "icons" | "text" | "none";

export type JetSettings = {
	/**
	 * The key whose double tap opens Jet, or off: Obsidian's Hotkeys are the
	 * usual way; this is extra. Was `doubleShift` (true: Shift, false: off). Not when another plugin owns it.
	 */
	tapKey: TapKey;
	/** Most time between the two taps, in ms. */
	shiftInterval: number;
	/** The keys in the window you changed; the others keep their default. */
	keys: Partial<Record<string, Combo>>;
	/** Open results in a new tab by default (⌘↵ does the other). */
	newTab: boolean;
	/** ↵ on a result already open in a tab (main area or a pop-out) brings that tab forward. */
	switchTab: boolean;
	/** Show the preview pane (⌘. toggles). */
	preview: boolean;
	/** Show an excerpt line under results found in the text. */
	excerpts: boolean;
	/** Folders left out of the index, as path prefixes. */
	exclude: string[];
	/** Stemming languages (English on by default). */
	stemming: string[];
	/** What happens when Jet notices new scopes. */
	scopesWhenNew: "tell" | "add" | "nothing";
	/** How typing a name behaves for every scope that did not choose its own. */
	scopeMode: OwnMode;
	/** Another scope typed or picked while one is on: added beside it, or in its place. */
	scopeAnother: "add" | "switch";
	/** Several scopes in one search: the notes in any of them (the default), or only those in all of them. */
	scopeJoin: "any" | "all";
	/** Search by meaning: off by default. */
	meaning: boolean;
	/**
	 * What a question shows by itself: by words and by meaning at once (the
	 * default), by meaning, or by words (meaning only on ⌘J). Was `meaningQuestions` (true: by meaning).
	 */
	questionShows: MeaningMode;
	/** How "both" is shown: two groups (A, the default), found both ways first (B), one list (C). */
	bothLayout: BothLayout;
	/** Long searches (6+ words, no quotes or filters) go by meaning too: an opt-in. */
	meaningLong: boolean;
	/**
	 * Answers (experiment): a question searched by meaning, or both ways, re-ranks
	 * its notes by the line that best answers it and shows that line.
	 */
	answers: boolean;
	/** Reopen with the last scope and filters (off by default). */
	persistFilters: boolean;
	/** Offer the property key a misspelt one is close to; on by default. */
	fixKeys: boolean;
	/**
	 * How the line under the box says what the search reads as, and the chips' look with it: icons (the default),
	 * in words, or not at all (the line's key hints stay, the chips keep their icons).
	 */
	readout: Readout;
	/** A tip above the key hints for the piece of search syntax at the caret; on by default. */
	syntaxTip: boolean;
	/** How long a trace runs (minutes), for the button, the command and the next start. */
	traceMinutes: number;
	/** Record a trace from the next time Obsidian starts (it clears itself when that has started). */
	traceNextStart: boolean;
	/** Files: search inside the vault's other files too (PDFs, Office files…). Off by default. */
	files: boolean;
	/** Where files appear: their own block under the notes (the default), or one list with them. */
	filesLayout: "block" | "list";
	/** Skip files larger than this many MB: one of `FILES_MAX_MB`. */
	filesMaxMB: number;
	/** The file types read, by family (a family left out keeps its default). */
	filesFamilies: Partial<Record<FamilyId, boolean>>;
	/** The text and code extensions, when you changed them (null: Jet's list). */
	filesTextExts: string[] | null;
	/** How hard the first build and a Rebuild work in the background. */
	filesSpeed: "gently" | "balanced" | "fast";
	/** Find files by meaning (with Search by meaning on): off by default. */
	filesMeaning: boolean;
	/** Search text in scans and images: off by default; on only after its confirm. */
	filesOcr: boolean;
	/** The languages scans and images are read in (BCP 47 tags; English always). */
	filesOcrLangs: string[];
	/**
	 * Developer override, not shown in the settings: where the OCR packs are downloaded from instead of the
	 * packs repository (for example "http://127.0.0.1:9471/packs/" to test with a local server). Set it by hand
	 * in the plugin's data.json ("filesOcrPackBase"); the packs are still checked against the pinned SHA-256
	 * values, so a server can only offer the same files. Null: the packs repository.
	 */
	filesOcrPackBase: string | null;
	/** Files whose text is never read (Never index): the path and when it was left out. Names stay searchable. */
	filesNever: Array<{ path: string; at: number }>;
	/** The hint that files are not searched, dismissed for good. */
	filesHintOff: boolean;
	/** Tell me what's new after an update: the row at the top of Jet's list. */
	whatsNew: boolean;
	/** Notes and files pinned first in the results, and notes and folders ranked lower. */
	ranks: RankLists;
	/** Pins and lower ranks in every order (the default), or in Best match only. */
	ranksApply: RanksApply;
	/** The quick actions on the row under the pointer, slots 1 to 4: an action, "none", or null for Jet's default. */
	quick: Array<string | null>;
};

export const DEFAULT_SETTINGS: JetSettings = {
	tapKey: "Shift",
	shiftInterval: 350,
	keys: {},
	newTab: false,
	switchTab: true,
	preview: true,
	excerpts: true,
	exclude: [],
	stemming: ["en"],
	scopesWhenNew: "tell",
	scopeMode: "suggest",
	scopeAnother: "add",
	scopeJoin: "any",
	meaning: false,
	questionShows: "both",
	bothLayout: "groups",
	meaningLong: false,
	answers: true,
	persistFilters: false,
	fixKeys: true,
	readout: "icons",
	syntaxTip: true,
	traceMinutes: DEFAULT_TRACE_MINUTES,
	traceNextStart: false,
	files: false,
	filesLayout: "block",
	filesMaxMB: 200,
	filesFamilies: {},
	filesTextExts: null,
	filesSpeed: "gently",
	filesMeaning: false,
	filesOcr: false,
	filesOcrLangs: ["en"],
	filesOcrPackBase: null,
	filesNever: [],
	filesHintOff: false,
	whatsNew: true,
	ranks: NO_LISTS,
	ranksApply: "every",
	quick: [null, null, null, null],
};

/** "Skip files larger than": the choices, in MB, up to the most Jet reads of one file. */
export const FILES_MAX_MB = [50, 200, 1024, HARD_MAX_FILE_MB] as const;

/**
 * A saved size limit, kept to the choices. 5 GB and No limit (0), offered before, read no more than
 * `HARD_MAX_FILE_MB`: they become it, which is what they gave, not the default.
 */
const filesMaxMB = (v: unknown): number =>
	(FILES_MAX_MB as readonly unknown[]).includes(v) ? (v as number) : v === 0 || v === 5120 ? HARD_MAX_FILE_MB : 200;

/** Per note: a frecency score (decays with a 30-day half-life) and when it was last opened. */
export type Opened = [score: number, at: number];

export type JetData = {
	settings: JetSettings;
	opened: Record<string, Opened>;
	/** Your recent searches, each as written in the box. */
	searches: string[];
	/**
	 * The recent searches are as written in the box. A version before wrote a search's scopes in front of its words,
	 * joined by the word typed between them; joined by or, they are put in brackets once, at load, so they still
	 * hold the words in any of them.
	 */
	searchesWritten: true;
	/** When this vault's index was first built (null: never; the first build then starts on its own). */
	indexedAt: number | null;
	/** Scopes. */
	scopes: Scope[];
	/** How often each scope was searched in and a note opened (the empty state's order). */
	scopeUses: Record<string, number>;
	/**
	 * The last scopes and filters, kept when "Persist filters" is on: as written in the box, scopes included, the
	 * words left out. (A version before kept the filters as a list, and the scopes apart; both are written as text
	 * once, at load.)
	 */
	last: { filters: string } | null;
	/** Settings imported from other plugins, once each ("jade-search"). */
	imported: string[];
	/** The installed meaning model: its id and the packed file's size; null: not installed. */
	meaningModel: { id: string; bytes: number } | null;
	/** The last version whose What's new was opened, or whose row was hidden; null: none yet. */
	whatsNewSeen: string | null;
};

const HALF_LIFE = 30 * 86_400_000;
const MAX_OPENED = 2000;
export const MAX_SEARCHES = 10;

const MODS = new Set(["Mod", "Ctrl", "Meta", "Shift", "Alt"]);
/** Your changed keys (and the number keys), for actions Jet knows, each a key with known modifiers (a hand-edited file stays safe). */
const validKeys = (raw: unknown): Partial<Record<string, Combo>> => {
	const out: Partial<Record<string, Combo>> = {};
	if (!raw || typeof raw !== "object") return out;
	const known = new Set<string>([...KEY_ACTIONS.map((a) => a.id), NTH]);
	for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
		const c = v as { mods?: unknown; key?: unknown } | null;
		if (!known.has(id) || !c || typeof c.key !== "string" || !c.key || !Array.isArray(c.mods)) continue;
		if (!c.mods.every((m) => typeof m === "string" && MODS.has(m))) continue;
		out[id] = { mods: [...(c.mods as Combo["mods"])], key: c.key };
	}
	return out;
};

/** Your file type switches, for families Jet knows. */
const validFamilies = (raw: unknown): Partial<Record<FamilyId, boolean>> => {
	const out: Partial<Record<FamilyId, boolean>> = {};
	if (!raw || typeof raw !== "object") return out;
	for (const f of FAMILIES) {
		const v = (raw as Record<string, unknown>)[f.id];
		if (typeof v === "boolean") out[f.id] = v;
	}
	return out;
};

export const normalizeData = (raw: unknown): JetData => {
	const r = (raw && typeof raw === "object" ? raw : {}) as Partial<JetData>;
	const s = (r.settings && typeof r.settings === "object" ? r.settings : {}) as Partial<JetSettings> & {
		doubleShift?: unknown;
		meaningQuestions?: unknown;
	};
	const settings: JetSettings = {
		// Before the choice of key: the double Shift on or off.
		tapKey: TAP_KEYS.includes(s.tapKey as TapKey)
			? (s.tapKey as TapKey)
			: s.doubleShift === false
				? "off"
				: DEFAULT_SETTINGS.tapKey,
		keys: validKeys(s.keys),
		shiftInterval:
			typeof s.shiftInterval === "number" && s.shiftInterval >= 150 && s.shiftInterval <= 1000
				? s.shiftInterval
				: DEFAULT_SETTINGS.shiftInterval,
		newTab: typeof s.newTab === "boolean" ? s.newTab : DEFAULT_SETTINGS.newTab,
		switchTab: typeof s.switchTab === "boolean" ? s.switchTab : DEFAULT_SETTINGS.switchTab,
		preview: typeof s.preview === "boolean" ? s.preview : DEFAULT_SETTINGS.preview,
		excerpts: typeof s.excerpts === "boolean" ? s.excerpts : DEFAULT_SETTINGS.excerpts,
		exclude: Array.isArray(s.exclude) ? s.exclude.filter((x): x is string => typeof x === "string") : [],
		stemming: Array.isArray(s.stemming) ? s.stemming.filter((x): x is string => typeof x === "string") : ["en"],
		scopesWhenNew: s.scopesWhenNew === "add" || s.scopesWhenNew === "nothing" ? s.scopesWhenNew : "tell",
		scopeMode: s.scopeMode === "auto" || s.scopeMode === "in-only" ? s.scopeMode : "suggest",
		scopeAnother: s.scopeAnother === "switch" ? "switch" : "add",
		scopeJoin: s.scopeJoin === "all" ? "all" : "any",
		meaning: s.meaning === true,
		// Before the choice: questions by meaning (now both, the new default) or only on ⌘J (by words).
		questionShows:
			s.questionShows === "both" || s.questionShows === "meaning" || s.questionShows === "words"
				? s.questionShows
				: s.meaningQuestions === false
					? "words"
					: DEFAULT_SETTINGS.questionShows,
		bothLayout: s.bothLayout === "first" || s.bothLayout === "ranked" ? s.bothLayout : "groups",
		meaningLong: s.meaningLong === true,
		answers: s.answers !== false,
		persistFilters: typeof s.persistFilters === "boolean" ? s.persistFilters : DEFAULT_SETTINGS.persistFilters,
		fixKeys: s.fixKeys !== false,
		readout: s.readout === "text" || s.readout === "none" ? s.readout : "icons",
		syntaxTip: s.syntaxTip !== false,
		traceMinutes: (TRACE_MINUTES as readonly unknown[]).includes(s.traceMinutes)
			? (s.traceMinutes as number)
			: DEFAULT_TRACE_MINUTES,
		traceNextStart: s.traceNextStart === true,
		files: s.files === true,
		filesLayout: s.filesLayout === "list" ? "list" : "block",
		filesMaxMB: filesMaxMB(s.filesMaxMB),
		filesFamilies: validFamilies(s.filesFamilies),
		filesTextExts: Array.isArray(s.filesTextExts)
			? parseExts(s.filesTextExts.filter((x): x is string => typeof x === "string").join(" "))
			: null,
		filesSpeed: s.filesSpeed === "balanced" || s.filesSpeed === "fast" ? s.filesSpeed : "gently",
		filesMeaning: s.filesMeaning === true,
		filesOcr: s.filesOcr === true,
		filesOcrLangs: Array.isArray(s.filesOcrLangs)
			? [
					"en",
					...new Set(
						s.filesOcrLangs.filter(
							(x): x is string => typeof x === "string" && /^[a-z]{2,3}$/.test(x) && x !== "en",
						),
					),
				]
			: ["en"],
		filesOcrPackBase:
			typeof s.filesOcrPackBase === "string" && /^https?:\/\/[^\s]+\/$/.test(s.filesOcrPackBase)
				? s.filesOcrPackBase
				: null,
		filesNever: Array.isArray(s.filesNever)
			? s.filesNever.filter(
					(x): x is { path: string; at: number } =>
						!!x &&
						typeof x === "object" &&
						typeof x.path === "string" &&
						!!x.path &&
						typeof x.at === "number",
				)
			: [],
		filesHintOff: s.filesHintOff === true,
		whatsNew: s.whatsNew !== false,
		ranks: validLists(s.ranks),
		ranksApply: s.ranksApply === "best" ? "best" : "every",
		quick: validSlots(s.quick),
	};
	const scopeUses: Record<string, number> = {};
	if (r.scopeUses && typeof r.scopeUses === "object")
		for (const [k, v] of Object.entries(r.scopeUses)) if (typeof v === "number" && v > 0) scopeUses[k] = v;
	const lastRaw = r.last as { scope?: unknown; also?: unknown; filters?: unknown; join?: unknown } | null | undefined;
	const scopes = migrateModes(normalizeScopes(r.scopes), s.scopeMode === undefined);
	const last = lastRaw && typeof lastRaw === "object" ? { filters: lastText(lastRaw, scopes) } : null;
	const opened: Record<string, Opened> = {};
	if (r.opened && typeof r.opened === "object")
		for (const [p, v] of Object.entries(r.opened))
			// A score below 0 or a time that is not a number would make the boost NaN.
			if (Array.isArray(v) && Number.isFinite(v[0]) && v[0] >= 0 && Number.isFinite(v[1]))
				opened[p] = [v[0], v[1]];
	const kept = Array.isArray(r.searches) ? r.searches.filter((x): x is string => typeof x === "string") : [];
	const searches = r.searchesWritten === true ? kept : kept.map(scopesAhead);
	const indexedAt = typeof r.indexedAt === "number" ? r.indexedAt : null;
	return {
		settings,
		opened,
		searches: searches.slice(0, MAX_SEARCHES),
		searchesWritten: true,
		indexedAt,
		scopes,
		scopeUses,
		last,
		imported: Array.isArray(r.imported) ? r.imported.filter((x): x is string => typeof x === "string") : [],
		meaningModel:
			r.meaningModel && typeof r.meaningModel === "object" && typeof r.meaningModel.id === "string"
				? { id: r.meaningModel.id, bytes: Number(r.meaningModel.bytes) || 0 }
				: null,
		whatsNewSeen:
			typeof r.whatsNewSeen === "string" && /^\d+\.\d+\.\d+$/.test(r.whatsNewSeen) ? r.whatsNewSeen : null,
	};
};

/** A note was opened: its frecency decays to now and gains one (30-day half-life). */
export const recordOpen = (data: JetData, path: string, now: number): void => {
	const [score, at] = data.opened[path] ?? [0, now];
	// A time ahead of now (another device's clock) counts as now: no decay, never growth.
	data.opened[path] = [Math.max(0, score) * 0.5 ** (Math.max(0, now - at) / HALF_LIFE) + 1, now];
	const entries = Object.entries(data.opened);
	if (entries.length > MAX_OPENED) {
		entries.sort((a, b) => b[1][1] - a[1][1]);
		data.opened = Object.fromEntries(entries.slice(0, MAX_OPENED));
	}
};

/** The frecency boost: 1 + 0.15 · log2(1 + decayed opens). */
export const frecency = (data: JetData, path: string, now: number): number => {
	const o = data.opened[path];
	if (!o) return 1;
	return 1 + 0.15 * Math.log2(1 + Math.max(0, o[0]) * 0.5 ** (Math.max(0, now - o[1]) / HALF_LIFE));
};

export const rememberSearch = (data: JetData, q: string): void => {
	const t = q.trim();
	if (t.length < 2) return;
	data.searches = [t, ...data.searches.filter((x) => x !== t)].slice(0, MAX_SEARCHES);
};

/**
 * What a kept search's `last` holds, as box text: its filters as written (a list kept by an older version written as
 * text), after the scopes an older version kept apart, as Jet writes them and joined by the word typed between them
 * (by or, in brackets). A scope deleted since is left out.
 */
const lastText = (
	last: { scope?: unknown; also?: unknown; filters?: unknown; join?: unknown },
	scopes: readonly Scope[],
): string => {
	const filters =
		typeof last.filters === "string"
			? last.filters.replace(/[\r\n]/gu, " ").trim()
			: Array.isArray(last.filters)
				? last.filters.filter(validFilter).map(filterText).join(" ")
				: "";
	const also: unknown[] = typeof last.scope === "string" && Array.isArray(last.also) ? last.also : [];
	const ids = [last.scope, ...also].filter((x): x is string => typeof x === "string");
	const named = ids.flatMap((id) => {
		const sc = scopes.find((x) => x.id === id);
		if (!sc) return [];
		// A name another scope shares is written with its kind, so it is this one again.
		return [
			scopeText(
				sc,
				scopes.some((x) => x !== sc && x.name === sc.name),
			),
		];
	});
	// Joined by or, they are one choice in brackets, as they were: the filters hold in any of them.
	const joined = named.join(last.join === "and" || last.join === "or" ? ` ${last.join} ` : " ");
	const scoped = last.join === "or" && named.length > 1 ? `(${joined})` : joined;
	return [scoped, filters].filter(Boolean).join(" ");
};

/** Scopes joined by or in front of a search's words, as a version before wrote a recent search. */
const AHEAD_OR = /^((?:in:(?:"[^"]*"|[^\s"()]+) or )+in:(?:"[^"]*"|[^\s"()]+)) (\S.*)$/u;

/** A recent search an older version wrote: its scopes joined by or, then words, the scopes put in brackets. */
const scopesAhead = (q: string): string => {
	const m = AHEAD_OR.exec(q);
	return m ? `(${m[1] as string}) ${m[2] as string}` : q;
};

/** Renames and deletions keep the history right. */
export const movePath = (data: JetData, from: string, to: string | null): void => {
	const o = data.opened[from];
	if (!o) return;
	delete data.opened[from];
	if (to) data.opened[to] = o;
};

export type RecentGroup = { label: string; items: Array<{ path: string; at: number }> };

/**
 * Recents by time: Today, Past week, Past 30 days, newest first. `fallback` are
 * Obsidian's recently opened files without a time (before Jet saw them opened): they use `timeOf`.
 */
export const groupRecents = (
	data: JetData,
	fallback: readonly string[],
	timeOf: (path: string) => number,
	exists: (path: string) => boolean,
	now: number,
	limit = 30,
): RecentGroup[] => {
	const seen = new Map<string, number>();
	for (const [p, [, at]] of Object.entries(data.opened)) if (exists(p)) seen.set(p, Math.min(now, at));
	for (const p of fallback) if (!seen.has(p) && exists(p)) seen.set(p, Math.min(now, timeOf(p)));
	const all = [...seen].sort((a, b) => b[1] - a[1]).slice(0, limit);
	const day = new Date(now);
	day.setHours(0, 0, 0, 0);
	const today = day.getTime();
	const groups: RecentGroup[] = [
		{ label: "Today", items: [] },
		{ label: "Past week", items: [] },
		{ label: "Past 30 days", items: [] },
	];
	for (const [path, at] of all) {
		const g = at >= today ? 0 : now - at <= 7 * 86_400_000 ? 1 : now - at <= 30 * 86_400_000 ? 2 : -1;
		if (g >= 0) groups[g]?.items.push({ path, at });
	}
	return groups.filter((g) => g.items.length);
};

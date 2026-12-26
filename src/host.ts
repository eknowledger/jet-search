import {
	type App,
	type EditorPosition,
	FuzzySuggestModal,
	getAllTags,
	MarkdownView,
	type Modifier,
	normalizePath,
	Notice,
	type OpenViewState,
	type PaneType,
	Platform,
	TFile,
	TFolder,
	type WorkspaceLeaf,
} from "obsidian";
import { type JetData, groupRecents, rememberSearch } from "./data";
import type { PinsHost } from "./pins/host-pins";
import { age, crumb, titleOf } from "./modal/format";
import {
	type Completion,
	type Entry,
	type Paint,
	type NoteAction,
	type HintState,
	type ModalHost,
	type OpenAt,
	type OpenHow,
	type RowChip,
	type ScopeCard,
	type ScopeView,
	SORTS,
	type Sort,
	scopeListLabel,
} from "./modal/jet-modal";
import { findFix, type Piece, pieceAt, wantOf } from "./filters/complete";
import { monthExample } from "./filters/dates";
import { type Filter, filterLabel } from "./filters/filter";
import { type ReaderContext, readerContext, readSearch } from "./query/read";
import { termOf } from "./query/readout";
import type { ScopeName } from "./query/scopes";
import type { FilterSets } from "./filters/sets";
import type { SearchedNotes } from "./index/searched";
import { hasWords, narrows, oneKindEach, wireChips } from "./filters/either";
import type { Rule, Scope } from "./scopes/model";
import { clusterStart } from "./excerpt/chars";
import { createTarget } from "./scopes/create";
import { fold } from "./scopes/names";
import { goneFrom, holdsNote, joinNames, notesIn, type Where, whereAll, whereIds } from "./scopes/where";
import { comboLabel, type KeyAction, type KeyMap, keyMap, keyRuns, tapLabel } from "./keys/keymap";
import { nthMod } from "./keys/nth";
import { pickProperty } from "./help/syntax";
import { MODE_LABEL } from "./settings/scopes-page";
import { TRACE_MINUTES, trace } from "./diag/trace";
import { leftText } from "./diag/trace-ui";
import type { Search } from "./search";
import type { IndexStatus } from "./index-status";
import { fail } from "./diag/diag";
import type { Explainer } from "./explain/explainer";
import { keepExplained } from "./explain/last";
import { type Candidate, SUGGESTIONS } from "./modal/explain-pane";
import type { FilesSearch } from "./files/ui/session";
import type { FilesApi } from "./files/ui/api";
import { undoNotice } from "./files/ui/undo";
import { openWay } from "./files/ui/open";
import { extOf, type KindRow, kindRows, parseExt } from "./files/ui/kinds";
import { fileLines, filteredView, listedView, missingView } from "./files/ui/explain-file";
import type { View } from "./explain/view";
import { chooseTab } from "./tabs/choose";
import { hereOf, tabFacts } from "./tabs/leaves";
import { type OpenTabs, TabWatch } from "./tabs/watch";
import { nothingTyped } from "./empty-box";
import { emptyScopes } from "./modal/empty-scope";
import { recentOf } from "./explain/recent";

/** The icon for a note, by its `type` property: email, project, otherwise a page. */
export const iconOf = (app: App, file: TFile): string => {
	const type: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.type;
	if (type === "email") return "mail";
	if (type === "project" || type === "area") return "folder-kanban";
	if (type === "meeting") return "users";
	if (type === "journal") return "calendar-days";
	return "file-text";
};

/** The scopes as the host needs them (the plugin's scopes and its ScopeKeeper). */
export type HostScopes = {
	all(): readonly Scope[];
	/** The members pass, if not done yet (a few ms, once). */
	ensure(): void;
	count(id: string): number;
	membersOf(id: string): ReadonlySet<string>;
	ruleCount(rule: Rule): number;
	/** Open the scope's settings page. */
	edit(id: string): void;
	/** Mentions outside ÷ notes inside, or null before it is measured. */
	ambiguity(id: string): number | null;
	/** Measure it (the worker counts mentions), for next time. */
	measure(id: string): void;
};

/** Items in each of the filters bar's menus. */
const MENU_ITEMS = 30;
/** Rows in the autocomplete list. */
const AC_ITEMS = 12;
/** Rows shown dimmed for a fix. */
const PREVIEW_ROWS = 8;

/** Notes listed for a scope with nothing typed. */
const SCOPE_RECENTS = 50;

/** ↵ on a result already open in another tab (Switch to opened tab), in its hint and the ⌘K panel. */
const SWITCH_TAB = "Switch to tab";
/** The ⌘K panel's first action: what ↵ does on the result. */
const openLabel = (switchTab: boolean): string => (switchTab ? SWITCH_TAB : "Open");

/** One rule as the chip's card says it. */
const ruleLine = (r: Rule): { icon: string; text: string } => {
	if (r.kind === "folder") return { icon: "folder", text: `${r.path}/ and below` };
	if (r.kind === "tag") return { icon: "hash", text: `${r.tag} and nested tags` };
	if ("target" in r)
		return { icon: "link", text: `${r.key} → [[${(r.target.split("/").pop() ?? "").replace(/\.md$/i, "")}]]` };
	return { icon: "equal", text: `${r.key} = ${r.value}` };
};

/** What the modal shows: recents and recent searches with no text, else the search's answers. */
export class JetHost implements ModalHost {
	readonly placeholder = "Search notes…";

	/**
	 * Help for the search syntax and the tip: from what Jet already holds (the property keys as last worked
	 * out, the scopes), never a new pass over the vault. The tab it was last on is kept while Obsidian runs.
	 */
	readonly help: NonNullable<ModalHost["help"]> = {
		property: () => {
			const keys = this.filterSets?.held();
			return keys ? pickProperty(keys.values()) : null;
		},
		known: (key) => this.filterSets?.held()?.has(key.toLowerCase()) ?? false,
		scopes: () => (this.scopeAccess?.all() ?? []).map((s) => s.name),
		tip: () => this.data().settings.syntaxTip,
		tab: "words",
	};

	constructor(
		private readonly app: App,
		/** The notes searched: the menus count and preview none of a folder left out. */
		private readonly searched: SearchedNotes,
		private readonly data: () => JetData,
		private readonly save: () => void,
		private readonly newTab: () => boolean,
		private readonly search: () => Search,
		private readonly index?: { status: () => Promise<IndexStatus>; rebuild: () => Promise<void> },
		private readonly scopeAccess?: HostScopes,
		private readonly filterSets?: FilterSets,
		private readonly explainer?: Explainer,
	) {}

	/** Why the results are what they are (⌘⇧E): asked only then. */
	get explain(): ModalHost["explain"] {
		const x = this.explainer;
		if (!x) return undefined;
		const words = (r: {
			text: string;
			scope?: Where;
			filters: readonly Filter[];
			mode: "words" | "meaning";
			sort: Sort;
			path: string | null;
			name: string;
			shown: string | null;
			none?: boolean;
		}) => {
			const scoped = whereIds(r.scope).length > 0;
			const sets = r.filters.filter((f) => f.kind !== "title" && narrows(f));
			return x.run({
				text: r.text,
				mode: r.mode,
				scope: r.scope,
				scopeNames: whereIds(r.scope).flatMap((id) => this.data().scopes.find((x) => x.id === id)?.name ?? []),
				scopesGone: goneFrom(r.scope, (id) => this.data().scopes.some((x) => x.id === id)),
				filters: r.filters,
				sort: SORTS.find(([k]) => k === r.sort)?.[1] ?? "Best match",
				byRelevance: r.sort === "best",
				plain: !!this.pins && !this.pins.rankedIn(r.sort),
				path: r.path,
				name: r.name,
				shown: r.shown,
				...(r.none ? { none: true } : {}),
				...recentOf(r, this.data().opened),
				inScope: scoped ? this.within(r.scope) : null,
				narrowed: sets.length ? this.within(r.scope, sets) : null,
				either: wireChips(r.filters.filter(hasWords), (f) => this.filterSets?.notes(f) ?? new Set<string>()),
				...(this.filesSearch ? { lists: this.filesSearch.lists(r.filters, r.scope) } : {}),
			});
		};
		const fs = this.filesSearch;
		const api = this.filesApi;
		return {
			run: async (r) => {
				// A file: the search as for notes, and the file's own view in the note's place.
				if (!r.path || r.path.toLowerCase().endsWith(".md") || !fs || !api?.on()) return words(r);
				const base = await words({ ...r, path: null, name: "" });
				const facts = fs.factsOf(r.path);
				let note: View;
				if (facts?.listed && r.shown) note = filteredView(base.context);
				else if (facts && r.shown) {
					const readAt = (await api.fileState(r.path))?.readAt;
					note = listedView(readAt ? { ...facts, readAt } : facts);
				} else {
					const never = api.neverRules().find((n) => n.path === r.path) ?? null;
					const m = missingView(r.path, await api.fileState(r.path), never, this.data().settings.filesMaxMB);
					note = { ...m.view, actions: m.actions };
				}
				return {
					search: base.search,
					note,
					context: base.context,
					lines: (names) => [...base.lines(names), ...fileLines(note)],
				};
			},
			find: (text) => this.findNotes(text),
			keep: (e) => keepExplained(e),
			support: () => this.support?.(),
			files: () => !!api?.on(),
			act: async (id, path) => {
				if (!api) return;
				if (id === "never") await api.never([path]);
				else if (id === "again") await api.unnever([path]);
				else if (id === "anyway") await api.indexAnyway([path]);
				else if (id === "retry") await api.retry([path]);
			},
		};
	}

	/** The results already open in a tab, while Switch to opened tab is on; read only while Jet is open. */
	openTabs(): OpenTabs | null {
		return this.data().settings.switchTab ? new TabWatch(this.app) : null;
	}

	/** Notes whose name has every word typed, names that start with them first, then the newest. */
	private findNotes(text: string): Candidate[] {
		const words = text.toLowerCase().split(/\s+/).filter(Boolean);
		if (!words.length) return [];
		const out: Array<{ file: TFile; start: boolean }> = [];
		// With Files on, the files too (by their full name).
		const all = this.filesApi?.on() ? this.app.vault.getFiles() : this.app.vault.getMarkdownFiles();
		for (const file of all) {
			const name = (file.extension === "md" ? file.basename : file.name).toLowerCase();
			if (words.every((w) => name.includes(w))) out.push({ file, start: name.startsWith(words[0] ?? "") });
		}
		return out
			.sort((a, b) => Number(b.start) - Number(a.start) || b.file.stat.mtime - a.file.stat.mtime)
			.slice(0, SUGGESTIONS)
			.map(({ file }) => ({
				path: file.path,
				name: file.extension === "md" ? file.basename : file.name,
				folder: file.parent?.path === "/" ? "" : (file.parent?.path ?? ""),
			}));
	}

	/** Filters for the modal: made once (the window asks for them on every key), as what they read is the host's. */
	get filters(): ModalHost["filters"] {
		if (!this.filtersMade) {
			this.filtersMade = true;
			this.filtersView = this.makeFilters();
		}
		return this.filtersView;
	}

	private filtersMade = false;
	private filtersView: ModalHost["filters"];

	private makeFilters(): ModalHost["filters"] {
		const f = this.filterSets;
		if (!f) return undefined;
		const a = this.scopeAccess;
		return {
			values: (key, scope, filters) => this.values(key, scope, filters),
			tags: (scope, filters) => this.tagCounts(scope, filters),
			kinds: (scope, filters) => this.kindCounts(scope, filters),
			exts: (scope, filters) => this.extCounts(scope, filters),
			keys: () =>
				[...f.propertyKeys().values()]
					.sort((x, y) => y.notes - x.notes)
					.slice(0, MENU_ITEMS)
					.map((k) => [k.name, k.notes]),
			scopes: () =>
				(a?.all() ?? [])
					.map((s) => ({ id: s.id, name: s.name, kind: s.kind, members: a?.count(s.id) ?? 0 }))
					.sort((x, y) => y.members - x.members),
			complete: (text, caret, scope, filters, at) => this.complete(f, text, caret, scope, filters, at),
			known: (key) => f.known(key),
			resolve: (x) => f.resolve(x),
			readout: () => this.data().settings.readout,
			reader: () => this.reader(f),
			fix: (text) => {
				// Off in the settings (Results → Filters): no fix offered.
				if (!this.data().settings.fixKeys) return null;
				const keys = [...f.propertyKeys().values()].map((k) => [k.name, k.notes] as const);
				const x = findFix(text, keys, (k) => f.known(k));
				return x ? { ...x, notes: f.propertyKeys().get(x.key.toLowerCase())?.notes ?? 0 } : null;
			},
			preview: (filter, scope, filters) => {
				const keep = f.notes(f.resolve(filter));
				const w = this.within(scope, filters);
				const now = Date.now();
				const files = this.searched
					.notes()
					.filter((x) => keep.has(x.path) && (!w || w.has(x.path)))
					.sort((x, y) => y.stat.mtime - x.stat.mtime);
				return files.slice(0, PREVIEW_ROWS).map((x) => ({ ...this.item(x, now), dim: true }));
			},
		};
	}

	/** The autocomplete list for the piece at the caret. */
	private complete(
		f: FilterSets,
		text: string,
		caret: number,
		scope?: Where,
		filters?: readonly Filter[],
		at: Piece = pieceAt(text, caret),
	): Completion | null {
		const { from, to, piece } = at;
		let want = wantOf(piece, (k) => f.known(k));
		// Without Search files, `kind:` and `ext:` are only a property of your notes, if one has that name.
		if ((want?.kind === "kinds" || want?.kind === "exts") && !this.filesApi?.on()) {
			const key = piece.slice(0, piece.indexOf(":"));
			want = f.known(key) ? { kind: "values", key, prefix: want.prefix } : null;
		}
		if (!want) return null;
		const starts = (v: string, prefix: string): boolean => !prefix || fold(v).startsWith(fold(prefix));
		const quote = (v: string): string => (/\s/.test(v) ? `"${v}"` : v);
		const ids = whereIds(scope);
		const all = this.scopeAccess?.all() ?? [];
		const names = ids.flatMap((id) => all.find((s) => s.id === id)?.name ?? []);
		const where = names.length ? joinNames(names, whereAll(scope)) : undefined;
		const base = { from, to, where };
		switch (want.kind) {
			case "tags": {
				const items = this.tagCounts(scope, filters)
					.filter(([t]) => starts(t.slice(1), want.prefix))
					.slice(0, AC_ITEMS)
					.map(([t, n]) => ({ label: t, count: n, insert: `${t} ` }));
				return items.length ? { ...base, title: "tags", items } : null;
			}
			case "values": {
				const key = f.propertyKeys().get(want.key.toLowerCase())?.name ?? want.key;
				const all = this.values(key, scope, filters);
				const items = all
					.filter(([v]) => starts(v, want.prefix))
					.slice(0, AC_ITEMS)
					.map(([v, n]) => ({ label: v, count: n, insert: `${key}:${quote(v)} ` }));
				if (!items.length) return null;
				const inside = this.notesWithin(scope, filters);
				const set = inside.filter((x) => {
					const fm = this.app.metadataCache.getFileCache(x)?.frontmatter;
					return !!fm && Object.keys(fm).some((k) => k.toLowerCase() === key.toLowerCase());
				}).length;
				const narrowed = ids.length > 0 || !!filters?.length;
				const vault = narrowed
					? `Vault-wide: ${this.values(key)
							.slice(0, 3)
							.map(([v, n]) => `${v} ${n}`)
							.join(" · ")}`
					: undefined;
				return { ...base, title: key, items, set, total: inside.length, vault };
			}
			case "keys": {
				const items = [...f.propertyKeys().values()]
					.filter((k) => starts(k.name, want.prefix))
					.sort((x, y) => y.notes - x.notes)
					.slice(0, AC_ITEMS)
					.map((k) => ({ label: k.name, count: k.notes, insert: `${k.name}:` }));
				return items.length ? { ...base, title: "properties", items } : null;
			}
			case "windows": {
				const key = piece.slice(0, piece.indexOf(":"));
				// Only those that begin with what is typed (`t` Today, `3` 30 days), so ⇥ and ↵ never put one in
				// place of a date being typed.
				const p = want.prefix.toLowerCase();
				const items = (
					[
						["Today", 1],
						["Past 7 days", 7],
						["Past 30 days", 30],
						["Past 90 days", 90],
					] as Array<[string, number]>
				)
					.filter(([label, d]) => label.toLowerCase().startsWith(p) || `${d}d`.startsWith(p))
					.map(([label, d]) => ({ label, insert: `${key}:${d}d ` }));
				const month = monthExample(want.prefix, Date.now());
				if (!items.length && !month) return null;
				return { ...base, title: key, items, month: month && `By month: ${month}` };
			}
			case "scopes": {
				const a = this.scopeAccess;
				if (!a) return null;
				a.ensure();
				const all = a.all();
				// Typed with or without its spaces (`@amber st`, `@amberst`).
				const tight = (v: string): string => fold(v).replace(/\s+/g, "");
				const items = all
					.filter((s) =>
						[s.name, ...s.aliases].some(
							(n) => starts(n, want.prefix) || tight(n).startsWith(tight(want.prefix)),
						),
					)
					.map((s) => ({ s, n: a.count(s.id) }))
					.sort((x, y) => y.n - x.n)
					.slice(0, AC_ITEMS)
					.map(({ s, n }) => {
						// A name two scopes share is inserted with its kind, so the one picked is the one applied.
						const shared = all.some((x) => x.id !== s.id && x.name === s.name) && s.kind;
						return {
							label: scopeListLabel({ id: s.id, name: s.name, kind: s.kind, members: n }),
							insert: `@${quote(shared ? `${s.name} ${s.kind}` : s.name)} `,
						};
					});
				return items.length ? { ...base, where: undefined, title: "Scopes", items } : null;
			}
			case "kinds": {
				// As the Kind menu lists them: the kinds of the files (and notes) the scope and filters keep.
				// A kind typed beside another keeps either: one already on is not offered again, nor a kind of file
				// beside every file.
				const on = new Set(filters?.flatMap((x) => (x.kind === "kind" ? [x.value] : [])));
				const adds = (k: KindRow): boolean => !on.has(k.want) && (k.want === "note" || !on.has("files"));
				const items = this.kindCounts(scope, filters)
					.filter(
						(k) => k.count > 0 && adds(k) && (starts(k.want, want.prefix) || starts(k.label, want.prefix)),
					)
					.map((k) => ({ label: k.label, count: k.count, insert: `kind:${k.want} ` }));
				return items.length ? { ...base, title: "kinds", items } : null;
			}
			case "exts": {
				const on = new Set(filters?.flatMap((x) => (x.kind === "ext" ? [x.value.toLowerCase()] : [])));
				const items = this.extCounts(scope, filters)
					.filter(([e]) => !on.has(e) && starts(e, want.prefix))
					.slice(0, AC_ITEMS)
					.map(([e, n]) => ({ label: e, count: n, insert: `ext:${e} ` }));
				return items.length ? { ...base, title: "extensions", items } : null;
			}
			case "folders": {
				// The folders of the notes and the files the scope and filters keep (`kind:image path:` lists the pictures').
				const counts = new Map<string, number>();
				for (const x of [...this.notesWithin(scope, filters), ...this.filesWithin(scope, filters)]) {
					const parts = x.path.split("/").slice(0, -1);
					for (let i = 1; i <= Math.min(2, parts.length); i++) {
						const p = parts.slice(0, i).join("/");
						counts.set(p, (counts.get(p) ?? 0) + 1);
					}
				}
				const items = [...counts]
					.filter(([p]) => starts(p, want.prefix))
					.sort((x, y) => y[1] - x[1])
					.slice(0, AC_ITEMS)
					.map(([p, n]) => ({ label: p, count: n, insert: `path:${quote(p)} ` }));
				return items.length ? { ...base, title: "folders", items } : null;
			}
		}
	}

	/** The notes inside the scope (or any of several) and filters (null: every note). */
	private within(scope?: Where, filters: readonly Filter[] = []): ReadonlySet<string> | null {
		const sets: Array<ReadonlySet<string>> = [];
		const a = this.scopeAccess;
		if (scope !== undefined && whereIds(scope).length && a) {
			a.ensure();
			sets.push(notesIn(scope, (id) => a.membersOf(id)));
		}
		// An either-or chip with a word keeps notes the index finds: it narrows nothing here.
		for (const x of oneKindEach(filters))
			if (x.kind !== "title" && narrows(x) && this.filterSets) sets.push(this.filterSets.notes(x));
		if (!sets.length) return null;
		const [first, ...rest] = sets;
		return new Set([...(first ?? [])].filter((p) => rest.every((r) => r.has(p))));
	}

	private notesWithin(scope?: Where, filters?: readonly Filter[]): TFile[] {
		const w = this.within(scope, filters);
		const all = this.searched.notes();
		return w ? all.filter((f) => w.has(f.path)) : all;
	}

	/**
	 * The files the index takes that the scope and filters keep (none: Files is off, or they keep notes only),
	 * from the vault's list: while a build is still reading, the list shows those it has read so far.
	 */
	private filesWithin(
		scope?: Where,
		filters: readonly Filter[] = [],
	): ReadonlyArray<{ path: string; stat: { mtime: number; ctime: number } }> {
		const keep = this.filesSearch?.keeper(filters, scope);
		return keep ? (this.filesApi?.listable() ?? []).filter((x) => keep(x.path, x.stat)) : [];
	}

	/**
	 * The Kind menu's rows inside the scope and filters (none with Files off). A kind filter is left aside:
	 * the kind picked replaces it, so each row counts what picking it would list.
	 */
	private kindCounts(scope?: Where, filters: readonly Filter[] = []): KindRow[] {
		if (!this.filesApi?.on()) return [];
		const rest = filters.filter((x) => x.kind !== "kind");
		return kindRows(
			this.filesWithin(scope, rest).map((x) => x.path),
			this.notesWithin(scope, rest).length,
		);
	}

	/** The extensions of the files kept inside the scope and filters, most first (an `ext:` aside, as several keep any). */
	private extCounts(scope?: Where, filters: readonly Filter[] = []): Array<[string, number]> {
		const n = new Map<string, number>();
		for (const x of this.filesWithin(
			scope,
			filters.filter((f) => f.kind !== "ext"),
		)) {
			const e = extOf(x.path);
			if (parseExt(e) === e) n.set(e, (n.get(e) ?? 0) + 1);
		}
		return [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
	}

	/** A property's values and their note counts (counted inside the scope and filters). */
	private values(key: string, scope?: Where, filters?: readonly Filter[]): Array<[string, number]> {
		const low = key.toLowerCase();
		const counts = new Map<string, { name: string; n: number }>();
		for (const file of this.notesWithin(scope, filters)) {
			const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (!fm) continue;
			const k = Object.keys(fm).find((x) => x.toLowerCase() === low);
			if (k === undefined) continue;
			const raw: unknown = fm[k];
			for (const v of new Set(
				(Array.isArray(raw) ? raw : [raw]).map((x) =>
					typeof x === "string" ? x.trim() : typeof x === "number" || typeof x === "boolean" ? String(x) : "",
				),
			)) {
				if (!v) continue;
				const shown = v.replace(/^\[\[|\]\]$/g, "").split("|")[0] ?? v;
				const id = fold(shown);
				const c = counts.get(id) ?? { name: shown, n: 0 };
				c.n++;
				counts.set(id, c);
			}
		}
		return [...counts.values()]
			.sort((x, y) => y.n - x.n || x.name.localeCompare(y.name))
			.slice(0, MENU_ITEMS)
			.map((c) => [c.name, c.n]);
	}

	private tagCounts(scope?: Where, filters?: readonly Filter[]): Array<[string, number]> {
		const counts = new Map<string, number>();
		for (const file of this.notesWithin(scope, filters)) {
			const cache = this.app.metadataCache.getFileCache(file);
			if (!cache) continue;
			for (const t of new Set((getAllTags(cache) ?? []).map((x) => x.toLowerCase())))
				counts.set(t, (counts.get(t) ?? 0) + 1);
		}
		return [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, MENU_ITEMS);
	}

	/** Search inside a note (the ⌘K panel's last action): the plugin opens its in-note search. */
	inNote?: (file: TFile) => void;
	/** Shows the support info (set by the plugin): the explanation was just added to it. */
	support?: () => void;
	/** After an update or a new install, the row offering What's new; what to do when it is chosen or hidden (set by the plugin). */
	whatsNewRow?: ModalHost["whatsNewRow"];
	whatsNew?: ModalHost["whatsNew"];

	/** Files, while on: the window's layout and Kind menu (set by the plugin). */
	files?: ModalHost["files"];
	/** Pins, lower ranks and the quick actions (set by the plugin). */
	pins?: PinsHost;
	/** Files, while on: each search asks the files index beside the notes. */
	filesSearch: FilesSearch | null = null;
	filesApi: FilesApi | null = null;

	/**
	 * The ⌘K panel's actions on a file: open it, copy, reveal, explain, Never index (its name stays
	 * searchable). `switchTab`: ↵ brings another tab forward, so the first reads as ↵'s hint does.
	 */
	private fileActions(path: string, switchTab: boolean): NoteAction[] {
		return [
			{ id: "open", label: openLabel(switchTab), icon: "file", key: this.lab("open"), group: 0 },
			{
				id: "other",
				label: this.newTab() ? "Open in the same tab" : "Open in new tab",
				icon: "app-window",
				key: this.lab("openOther"),
				group: 0,
			},
			{ id: "split", label: "Open to the right", icon: "columns-2", key: this.lab("split"), group: 0 },
			...this.openAway(),
			{ id: "copy-link", label: "Copy wikilink", icon: "link", key: this.lab("copyLink"), group: 1 },
			{ id: "copy-path", label: "Copy file path", icon: "copy", key: this.lab("copyPath"), group: 1 },
			{ id: "reveal", label: "Reveal in file explorer", icon: "folder-open", group: 2 },
			...(this.pins?.actions(path) ?? []),
			...(this.explainer
				? [
						{
							id: "explain",
							label: "Explain this result",
							icon: "circle-help",
							key: this.lab("explain"),
							group: 2,
						},
					]
				: []),
			...(this.filesApi
				? [
						{
							id: "never",
							label: "Never index this file",
							icon: "eye-off",
							detail: "name stays searchable",
							group: 2,
						},
					]
				: []),
		];
	}

	/**
	 * Open in a new window (the desktop app only) and Open in background. Jet's window runs Open in background
	 * itself (it marks the row and stays open), not `act`. Each shows its key only when the key runs it.
	 */
	private openAway(): NoteAction[] {
		const keys = keyMap(this.data().settings.keys);
		const key = (a: KeyAction): { key?: string } => (keyRuns(keys, a) ? { key: comboLabel(keys[a]) } : {});
		return [
			...(Platform.isDesktopApp
				? [
						{
							id: "window",
							label: "Open in a new window",
							icon: "picture-in-picture-2",
							...key("window"),
							group: 0,
						},
					]
				: []),
			{
				id: "background",
				label: "Open in background",
				icon: "square-arrow-down-right",
				...key("background"),
				group: 0,
			},
		];
	}

	/** The ⌘K panel's actions on a note, with their keys; `switchTab` as for a file's. */
	actions(path: string, switchTab = false): NoteAction[] {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return [];
		if (file.extension !== "md") return this.fileActions(path, switchTab);
		const backlinks = Object.values(this.app.metadataCache.resolvedLinks ?? {}).filter((t) => path in t).length;
		const tab = this.newTab();
		return [
			{ id: "open", label: openLabel(switchTab), icon: "file", key: this.lab("open"), group: 0 },
			{
				id: "other",
				label: tab ? "Open in the same tab" : "Open in new tab",
				icon: "app-window",
				key: this.lab("openOther"),
				group: 0,
			},
			{ id: "split", label: "Open to the right", icon: "columns-2", key: this.lab("split"), group: 0 },
			...this.openAway(),
			{
				id: "insert",
				label: "Insert link at cursor",
				icon: "text-cursor-input",
				key: this.lab("insertLink"),
				group: 0,
			},
			{ id: "copy-link", label: "Copy wikilink", icon: "link", key: this.lab("copyLink"), group: 1 },
			{ id: "copy-url", label: "Copy obsidian:// URL", icon: "link-2", key: this.lab("copyUrl"), group: 1 },
			{ id: "copy-path", label: "Copy file path", icon: "copy", key: this.lab("copyPath"), group: 1 },
			{ id: "reveal", label: "Reveal in file explorer", icon: "folder-open", group: 2 },
			{ id: "move", label: "Move to scope or folder…", icon: "folder-input", group: 2 },
			{ id: "bookmark", label: "Bookmark", icon: "bookmark", group: 2 },
			...(this.pins?.actions(path) ?? []),
			{ id: "backlinks", label: "Show backlinks", icon: "links-coming-in", detail: String(backlinks), group: 2 },
			{ id: "in-note", label: "Search in this note", icon: "file-search", group: 2 },
			...(this.explainer
				? [
						{
							id: "explain",
							label: "Explain this result",
							icon: "circle-help",
							key: this.lab("explain"),
							group: 2,
						},
					]
				: []),
		];
	}

	/** Run a ⌘K action; true when Jet should close. */
	act(id: string, path: string): boolean {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return false;
		// Pin and Rank lower: Jet stays open, the list in its new order.
		if (this.pins?.run(id, path)) return false;
		const internal = (pid: string): Record<string, unknown> | undefined =>
			(
				this.app as unknown as {
					internalPlugins?: { getPluginById(id: string): { instance?: Record<string, unknown> } | null };
				}
			).internalPlugins?.getPluginById(pid)?.instance;
		switch (id) {
			case "open":
			case "other":
			case "split":
			case "window":
				this.open(path, id === "open" ? "default" : id);
				return true;
			case "insert":
				this.insertLink(path);
				return true;
			case "copy-link":
				this.copyLink(path);
				return false;
			case "copy-path": {
				// The note's full path on disk (desktop); on a phone, where there is none to show, its vault path.
				const adapter = this.app.vault.adapter as { getFullPath?: (p: string) => string } | undefined;
				const full = adapter?.getFullPath?.(path) ?? path;
				void navigator.clipboard.writeText(full).then(() => new Notice("Path copied"));
				return false;
			}
			case "copy-url": {
				const url = `obsidian://open?vault=${encodeURIComponent(this.app.vault.getName())}&file=${encodeURIComponent(path)}`;
				void navigator.clipboard.writeText(url).then(() => new Notice("URL copied"));
				return false;
			}
			case "reveal": {
				const fe = internal("file-explorer") as { revealInFolder?(f: TFile): void } | undefined;
				if (fe?.revealInFolder) fe.revealInFolder(file);
				else new Notice("The file explorer is off.");
				return true;
			}
			case "bookmark": {
				const bm = internal("bookmarks") as
					| { addItem?(i: { type: "file"; path: string; title: string }): void }
					| undefined;
				if (bm?.addItem) {
					bm.addItem({ type: "file", path, title: "" });
					new Notice("Bookmarked");
				} else new Notice("Bookmarks are off.");
				return false;
			}
			case "backlinks":
				void this.show(file)
					.then(() =>
						(
							this.app as unknown as { commands?: { executeCommandById(id: string): boolean } }
						).commands?.executeCommandById("backlink:open-backlinks"),
					)
					.catch((e: unknown) => fail("note.open", "Jet Search: the note could not be opened", e));
				return true;
			case "in-note":
				void this.show(file)
					.then(() => this.inNote?.(file))
					.catch((e: unknown) => fail("note.open", "Jet Search: the note could not be opened", e));
				return true;
			case "move":
				new MoveModal(this.app, file, this.scopeAccess?.all() ?? []).open();
				return true;
			case "never": {
				const api = this.filesApi;
				if (!api) return false;
				void api
					.never([path])
					.then(() =>
						undoNotice(`${file.name} left out. Its name stays searchable.`, () => void api.unnever([path])),
					);
				return false;
			}
			default:
				return false;
		}
	}

	/** Obsidian's core Search with this query. */
	coreSearch(query: string): void {
		const gs = (
			this.app as unknown as {
				internalPlugins?: {
					getPluginById(id: string): { instance?: { openGlobalSearch?(q: string): void } } | null;
				};
			}
		).internalPlugins?.getPluginById("global-search")?.instance;
		if (gs?.openGlobalSearch) gs.openGlobalSearch(query);
		else new Notice("Obsidian's search plugin is off.");
	}

	/** Open the Scopes settings page (the popover's Manage). */
	manageScopes?: () => void;

	/** Rule counts for the chip's card, kept while the modal is open (each is a pass over the vault). */
	private readonly ruleCounts = new Map<string, number>();

	/** Scopes for the modal, when there are scopes: a chip's card, its settings, and the Switch setting. */
	get scopes(): ModalHost["scopes"] {
		const a = this.scopeAccess;
		if (!a?.all().length) return undefined;
		return {
			card: (id) => this.card(a, id),
			edit: (id) => a.edit(id),
			another: () => this.data().settings.scopeAnother,
		};
	}

	/** The box's reader, while your keys, the scopes, their modes and the join setting stay as they were. */
	private readerMade: { key: string; ctx: ReaderContext } | null = null;

	/**
	 * What the box reads its text with: your keys, the scopes with their modes resolved, and how scopes side by side
	 * join. Checked once per opening, and made again only when one of them changed.
	 */
	private reader(f: FilterSets): ReaderContext {
		const scopes: ScopeName[] = (this.scopeAccess?.all() ?? []).map((s) => ({
			id: s.id,
			name: s.name,
			aliases: [...s.aliases],
			kind: s.kind,
			mode: s.mode === "default" ? "suggest" : s.mode,
		}));
		const scopeJoin = this.data().settings.scopeJoin;
		const key = JSON.stringify([scopeJoin, scopes]);
		if (this.readerMade?.key !== key)
			this.readerMade = { key, ctx: readerContext({ known: (k) => f.known(k), scopes, scopeJoin }) };
		return this.readerMade.ctx;
	}

	private card(a: HostScopes, id: string): ScopeCard {
		const s = a.all().find((x) => x.id === id);
		if (!s) return { name: "", kind: "", mode: "", rules: [], total: 0, aliases: [] };
		const count = (r: Rule): number => {
			const key = JSON.stringify(r);
			let n = this.ruleCounts.get(key);
			if (n === undefined) {
				n = a.ruleCount(r);
				this.ruleCounts.set(key, n);
			}
			return n;
		};
		return {
			name: s.name,
			kind: s.kind,
			mode: MODE_LABEL[s.mode],
			all: s.combine === "all",
			rules: s.rules.map((r) => ({ ...ruleLine(r), count: count(r) })),
			total: a.count(s.id),
			aliases: [...s.aliases],
		};
	}

	/** A scope's notes (or several scopes') with nothing typed: those you opened, most recent first, then by last change. */
	private scopeRecents(scope: Where): Entry[] {
		const a = this.scopeAccess;
		if (!a) return [];
		a.ensure();
		const now = Date.now();
		const opened = this.data().opened;
		const files = [...notesIn(scope, (id) => a.membersOf(id))]
			.map((p) => this.app.vault.getFileByPath(p))
			.filter((f): f is TFile => !!f)
			.map((f) => {
				const at = opened[f.path]?.[1];
				return { f, tier: at === undefined ? 0 : 1, at: at ?? f.stat.mtime };
			})
			.sort((x, y) => y.tier - x.tier || y.at - x.at)
			.slice(0, SCOPE_RECENTS);
		// A scope that holds no note (or none the vault still has): said so, as a search in it says it, not a blank list.
		if (!files.length) return [emptyScopes(scopeNames(scope, a), whereAll(scope))];
		return [
			{ type: "header", label: "Recent", count: files.length },
			...files.map(({ f, at }) => ({ ...this.item(f, now), meta: age(at, now) })),
		];
	}

	/** The popover from the footer: excerpts, the double tap window, the index. */
	renderSettings(el: HTMLElement): void {
		const s = this.data().settings;
		const row = (name: string, desc: string): HTMLElement => {
			const r = el.createDiv({ cls: "jet-si2" });
			const t = r.createDiv({ cls: "jet-sitx" });
			t.createDiv({ cls: "jet-sinm", text: name });
			t.createDiv({ cls: "jet-sids", text: desc });
			return r;
		};
		const persist = row(
			"Persist filters across sessions",
			"Keep chips when Search reopens; kept chips show a pin dot",
		);
		const ptog = persist.createDiv({ cls: `checkbox-container${s.persistFilters ? " is-enabled" : ""}` });
		ptog.addEventListener("click", () => {
			s.persistFilters = !s.persistFilters;
			if (!s.persistFilters) this.data().last = null;
			ptog.toggleClass("is-enabled", s.persistFilters);
			this.save();
		});
		const ex = row("Show excerpts", "A line around the best hit");
		const tog = ex.createDiv({ cls: `checkbox-container${s.excerpts ? " is-enabled" : ""}` });
		tog.addEventListener("click", () => {
			s.excerpts = !s.excerpts;
			tog.toggleClass("is-enabled", s.excerpts);
			this.save();
		});
		// The double tap's window, while a double tap opens Jet.
		const tap = tapLabel(s.tapKey);
		if (tap) {
			const win = row("Double tap window", `Two clean taps (${tap}) within this time`);
			const sel = win.createEl("select", { cls: "dropdown" });
			for (const ms of [250, 350, 500]) sel.createEl("option", { text: `${ms} ms`, attr: { value: String(ms) } });
			sel.value = String(s.shiftInterval);
			sel.addEventListener("change", () => {
				s.shiftInterval = Number(sel.value);
				this.save();
			});
		}
		const a = this.scopeAccess;
		if (a) {
			const all = a.all();
			const auto = all.filter((x) => x.mode === "auto").length;
			const sc = row(
				"Scopes",
				all.length ? `${all.length} scopes${auto ? ` · ${auto} on Auto` : ""}` : "None yet",
			);
			const manage = sc.createSpan({ cls: "jet-manage", text: "Manage ↗", attr: { role: "button" } });
			manage.addEventListener("click", () => this.manageScopes?.());
		}
		this.traceRow(row("Trace", ""), s);
		if (!this.index) return;
		const card = el.createDiv({ cls: "jet-idx" });
		const head = card.createDiv({ cls: "jet-ir" });
		const state = head.createSpan({ cls: "jet-ok", text: "…" });
		const rb = head.createSpan({ cls: "jet-rb2", text: "Rebuild", attr: { role: "button" } });
		const grid = card.createDiv({ cls: "jet-ig" });
		const fill = (x: IndexStatus): void => {
			state.setText(x.state);
			state.toggleClass("is-warn", !x.ok);
			grid.empty();
			for (const [k, v] of [
				["Notes", x.notes],
				["Size", x.size],
				["Updated", x.updated],
			]) {
				grid.createSpan({ text: k });
				grid.createSpan({ text: v });
			}
		};
		const index = this.index;
		void index.status().then(fill);
		rb.addEventListener("click", () => {
			state.setText("Rebuilding…");
			void index.rebuild().then(() => index.status().then(fill));
		});
	}

	/** The popover's trace row: how long to record, and a Record or Stop that follows the trace. */
	private traceRow(r: HTMLElement, s: JetData["settings"]): void {
		const desc = r.querySelector<HTMLElement>(".jet-sids");
		const draw = (): void => {
			r.querySelectorAll(".jet-tc").forEach((x) => x.remove());
			const st = trace.state();
			desc?.setText(
				st.recording
					? `Recording, ${leftText((st.endsAt ?? Date.now()) - Date.now())} left`
					: "Capture debug events",
			);
			if (!st.recording) {
				const sel = r.createEl("select", { cls: "dropdown jet-tc" });
				for (const m of TRACE_MINUTES) sel.createEl("option", { text: `${m} min`, attr: { value: String(m) } });
				sel.value = String(s.traceMinutes);
				sel.addEventListener("change", () => {
					s.traceMinutes = Number(sel.value);
					this.save();
				});
			}
			const go = r.createSpan({
				cls: "jet-manage jet-tc",
				text: st.recording ? "Stop" : "Record",
				attr: { role: "button" },
			});
			go.addEventListener("click", () => {
				if (trace.on) trace.stop("user");
				else trace.start(s.traceMinutes);
				draw();
			});
		};
		draw();
	}

	list(
		text: string,
		paint: Paint,
		scope?: Where,
		filters: readonly Filter[] = [],
		meaning?: { on: boolean; offered: boolean; both?: boolean },
		order?: Sort,
	): void {
		// Scopes joined by "and" that no note is in at once (or none the vault still has): said so, whatever is typed.
		const a = this.scopeAccess;
		if (a && scope !== undefined && whereAll(scope)) {
			a.ensure();
			const both = notesIn(scope, (id) => a.membersOf(id));
			if (!holdsNote(both, (p) => !!this.app.vault.getFileByPath(p))) {
				this.nothingToSearch();
				paint([
					emptyScopes(
						scopeNames(scope, a),
						true,
						{},
						goneFrom(scope, (id) => a.all().some((s) => s.id === id)),
					),
				]);
				return;
			}
		}
		if (nothingTyped(text, filters)) {
			this.nothingToSearch();
			paint(whereIds(scope).length ? this.scopeRecents(scope as Where) : this.recents());
			this.search().warm();
			// Files' worker starts as the window opens, so the first files answer does not wait for it.
			this.filesApi?.wake();
			return;
		}
		const fs = this.filesSearch;
		if (fs?.api.on()) {
			// Words only in the window (⌘J to words, or a search that does not go by meaning): files by words too.
			fs.run(
				text,
				filters,
				scope,
				paint,
				(p) => this.search().list(text, p, scope, filters, meaning, order),
				false,
				meaning && !meaning.on ? false : undefined,
				order,
			);
			return;
		}
		const hint = this.filesHintEntry();
		this.search().list(
			text,
			hint ? (e, st, more) => paint([...e, hint], st, more) : paint,
			scope,
			filters,
			meaning,
			order,
		);
	}

	/** The window has nothing to search yet (a filter being typed alone): the last search is let go. */
	idle(): void {
		this.nothingToSearch();
	}

	/** The box has nothing to search for: the last search, notes and files, is let go, so no change runs it again. */
	private nothingToSearch(): void {
		this.search().idle();
		this.filesSearch?.idle();
	}

	/** Files is off: the window says once per session how many PDFs and Office files are not searched. */
	private hintShown: "no" | "this window" | "done" = "no";
	private hintCounts: { pdf: number; word: number; other: number } | null = null;

	private filesHintEntry(): Entry | null {
		if (!this.filesSearch || this.data().settings.filesHintOff || this.hintShown === "done") return null;
		// A pass over the vault's names, once a session.
		if (!this.hintCounts) {
			const c = { pdf: 0, word: 0, other: 0 };
			for (const f of this.app.vault.getFiles()) {
				const ext = f.extension.toLowerCase();
				if (ext === "pdf") c.pdf++;
				else if (ext === "docx" || ext === "doc" || ext === "odt") c.word++;
				else if (["xlsx", "pptx", "ods", "odp", "xls", "ppt", "epub"].includes(ext)) c.other++;
			}
			this.hintCounts = c;
		}
		const c = this.hintCounts;
		if (!c.pdf && !c.word && !c.other) return null;
		this.hintShown = "this window";
		const parts = [
			c.pdf ? `${c.pdf.toLocaleString()} PDF${c.pdf === 1 ? "" : "s"}` : "",
			c.word ? `${c.word.toLocaleString()} Word file${c.word === 1 ? "" : "s"}` : "",
			c.other ? `${c.other.toLocaleString()} other document${c.other === 1 ? "" : "s"}` : "",
		].filter(Boolean);
		const lead = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
		return { type: "files-hint", lead, rest: `${c.pdf + c.word + c.other === 1 ? "is" : "are"} not searched.` };
	}

	/** The hint's Set up Files… or ×. */
	filesHint(what: "setup" | "dismiss"): void {
		this.hintShown = "done";
		if (what === "dismiss") {
			this.data().settings.filesHintOff = true;
			this.save();
			return;
		}
		this.openFilesSettings?.();
	}

	/** The Files settings tab (set by the plugin). */
	openFilesSettings?: () => void;

	/** Search by meaning, set by the plugin: available while it is on and its model is installed. */
	meaning?: ModalHost["meaning"];

	/** The last scopes and filters, as written in the box, when "Persist filters" is on. */
	restore(): { filters: string } | null {
		const d = this.data();
		return d.settings.persistFilters && d.last?.filters ? { filters: d.last.filters } : null;
	}

	/**
	 * The empty state's scopes: the open note's scope first (the smallest one
	 * holding it by its folder, else by any rule), then the most used, then the biggest.
	 */
	private scopeRow(): Entry | null {
		const a = this.scopeAccess;
		const all = a?.all() ?? [];
		if (!a || !all.length) return null;
		a.ensure();
		const uses = this.data().scopeUses;
		const view = (s: Scope): ScopeView => ({ id: s.id, name: s.name, kind: s.kind, members: a.count(s.id) });
		const active = this.app.workspace.getActiveFile()?.path;
		const holding = active ? all.filter((s) => a.membersOf(s.id).has(active)) : [];
		const byFolder = holding.filter((s) =>
			s.rules.some((r) => r.kind === "folder" && active?.startsWith(`${r.path}/`)),
		);
		const here = [...(byFolder.length ? byFolder : holding)].sort((x, y) => a.count(x.id) - a.count(y.id))[0];
		const rest = all
			.filter((s) => s !== here && s.mode !== "in-only")
			.sort((x, y) => (uses[y.id] ?? 0) - (uses[x.id] ?? 0) || a.count(y.id) - a.count(x.id));
		// Every scope on one line that slides, then "All N" for the full list.
		const chips = [...(here ? [{ scope: view(here), here: true }] : []), ...rest.map((s) => ({ scope: view(s) }))];
		return {
			type: "scopes",
			label: `Search in · ${chips.length} scope${chips.length === 1 ? "" : "s"}`,
			chips,
			// "All N" counts what its list holds: in: only scopes are listed there too.
			more: all.length - chips.length,
		};
	}

	/**
	 * A recent search's row, read as the box reads it (`ctx`, the box's own reader): its text in order, each finished
	 * scope and filter a chip where it was typed. Undefined when it holds neither.
	 */
	private parts(q: string, ctx: ReaderContext): Array<{ chip: RowChip } | { text: string }> | undefined {
		const out: Array<{ chip: RowChip } | { text: string }> = [];
		let chips = 0;
		let at = 0;
		const words = (to: number): void => {
			const t = q.slice(at, to).trim();
			if (t) out.push({ text: t });
		};
		for (const t of readSearch(q, ctx).tokens) {
			if (t.t !== "piece" || !t.finished || t.read.t === "miss") continue;
			words(t.from);
			if (t.read.t === "filter") out.push({ chip: filterLabel(t.read.filter) });
			else {
				// A scope as the box's chip says it: its name, and its kind where another scope has the name.
				const { value, sub } = termOf(t.read);
				out.push({ chip: sub ? ["", value, sub] : ["", value] });
			}
			at = t.to;
			chips++;
		}
		words(q.length);
		return chips ? out : undefined;
	}

	recents(): Entry[] {
		const now = Date.now();
		const vault = this.app.vault;
		const out: Entry[] = [];
		const row = this.scopeRow();
		if (row) out.push(row);
		// The pinned notes and files, in the order they were pinned; not listed again below. Like the recently
		// opened notes after them, they are your own picks and history, not a search: a note in a folder left out
		// that you pinned or opened still shows here; it is only never searched.
		const pinned = (this.pins?.list() ?? []).flatMap((p) => {
			const f = vault.getFileByPath(p);
			return f ? [{ ...this.item(f, now), pinned: true }] : [];
		});
		if (pinned.length) out.push({ type: "header", label: "Pinned" }, ...pinned);
		const searches = this.data().searches.slice(0, 3);
		if (searches.length) {
			out.push({ type: "header", label: "Recent searches" });
			// The box's reader, once for the rows (it is checked against the scopes as it is asked for).
			const ctx = this.filterSets ? this.reader(this.filterSets) : null;
			for (const q of searches) {
				const parts = ctx ? this.parts(q, ctx) : undefined;
				out.push(parts ? { type: "search", query: q, parts } : { type: "search", query: q });
			}
		}
		const groups = groupRecents(
			this.data(),
			this.app.workspace.getLastOpenFiles().filter((p) => p.endsWith(".md")),
			(p) => vault.getFileByPath(p)?.stat.mtime ?? 0,
			(p) => p.endsWith(".md") && !!vault.getFileByPath(p),
			now,
		);
		const shown = new Set(pinned.map((e) => e.path));
		for (const g of groups) {
			const items = g.items.filter((it) => !shown.has(it.path));
			if (!items.length) continue;
			out.push({ type: "header", label: g.label });
			for (const it of items) {
				const f = vault.getFileByPath(it.path);
				if (f) out.push({ ...this.item(f, now), meta: age(it.at, now) });
			}
		}
		return out;
	}

	item(
		file: TFile,
		now: number,
		extra: Partial<Extract<Entry, { type: "item" }>> = {},
	): Extract<Entry, { type: "item" }> {
		return {
			type: "item",
			path: file.path,
			title: titleOf(file.path),
			titleRanges: [],
			crumb: crumb(file.path),
			meta: age(file.stat.mtime, now),
			icon: iconOf(this.app, file),
			...extra,
		};
	}

	open(path: string, how: OpenHow, at?: OpenAt): void {
		// Deleted or moved since it was listed: said, rather than closing with nothing opened.
		const file = this.inVault(path);
		if (!file) return;
		const ws = this.app.workspace;
		const where: PaneType | false =
			how === "split" || how === "window" ? how : (how === "other") !== this.newTab() ? "tab" : false;
		// Already open in a tab (Switch to opened tab): ↵ goes to that tab, and to the hit there.
		const { tab, forward } = this.openTab(path, how);
		const page = at && "page" in at ? at.page : 0;
		if (file.extension !== "md") {
			if (!tab) {
				this.openFile(file, where, page);
				return;
			}
			void (async () => {
				await forward();
				if (page > 0) await tab.openFile(file, { eState: { subpath: `#page=${page}` } });
			})().catch((e: unknown) => fail("file.open", "Jet Search: the file could not be opened", e));
			return;
		}
		const leaf = tab ?? (how === "split" ? ws.getLeaf("split") : ws.getLeaf(where));
		void (async () => {
			await forward();
			await this.atHit(leaf, file, at, tab);
		})().catch((e: unknown) => fail("note.open", "Jet Search: the note could not be opened", e));
	}

	/**
	 * Open in a new tab behind the one you are in (it stays in front), at the hit; a document in the system's
	 * app. True when it was opened. False when nothing was: it is already open in a tab (Switch to opened
	 * tab: no second one, its row says so already), it is gone, or it is a file Jet does not open.
	 */
	background(path: string, at?: OpenAt): boolean {
		const file = this.inVault(path);
		if (!file) return false;
		if (this.openTab(path, "default").tab) return false;
		if (file.extension !== "md") return this.openFile(file, "tab", at && "page" in at ? at.page : 0, false);
		void this.atHit(this.behindLeaf(), file, at, null, false).catch((e: unknown) =>
			fail("note.open", "Jet Search: the note could not be opened", e),
		);
		return true;
	}

	/**
	 * A new tab next to the one you are in, as Obsidian opens one in the background. With Always focus new
	 * tabs on (Obsidian's default), making it makes it the active tab: the tab you were in is made the active
	 * one again at once, in the same task (no frame shows the new tab), and focus stays where it is.
	 */
	private behindLeaf(): WorkspaceLeaf {
		const ws = this.app.workspace;
		const here = ws.getMostRecentLeaf();
		const leaf = ws.getLeaf("tab");
		if (here && ws.getMostRecentLeaf() !== here) ws.setActiveLeaf(here, { focus: false });
		return leaf;
	}

	/** The note or file at `path`; gone (deleted or moved since it was listed), it says so. */
	private inVault(path: string): TFile | null {
		const file = this.app.vault.getFileByPath(path);
		if (!file) new Notice(`“${titleOf(path)}” is no longer in the vault.`);
		return file;
	}

	/**
	 * The note opened in `leaf` at the hit, as Obsidian's own search opens a match: the line scrolled to, then
	 * selected. `tab`: a tab that already shows the note (its text is read; with no hit it stays as it is).
	 * `active` false: the leaf is not made the active one (a tab in the background).
	 */
	private async atHit(
		leaf: WorkspaceLeaf,
		file: TFile,
		at: OpenAt | undefined,
		tab: WorkspaceLeaf | null,
		active = true,
	): Promise<void> {
		let pos: { line: number; ch: number; len: number } | null = at && "line" in at ? at : null;
		if (at && "page" in at) pos = null;
		if (at && "offset" in at) {
			// A tab that shows the note: its editor's text, newer than the saved file while you type.
			const shown =
				tab?.view instanceof MarkdownView && tab.view.file?.path === file.path
					? tab.view.editor.getValue()
					: null;
			const text = shown ?? (await this.app.vault.cachedRead(file));
			const before = text.slice(0, Math.min(at.offset, text.length));
			pos = {
				line: before.split("\n").length - 1,
				ch: before.length - (before.lastIndexOf("\n") + 1),
				len: at.len,
			};
		}
		// A tab that already shows the note, with no hit to go to: it stays as it is.
		if (tab && !pos) return;
		const state: OpenViewState = {
			...(pos ? { eState: { line: pos.line } } : {}),
			...(active ? {} : { active: false }),
		};
		await leaf.openFile(file, pos || !active ? state : undefined);
		const view = leaf.view as unknown as {
			getMode?: () => string;
			editor?: {
				setSelection(a: EditorPosition, b: EditorPosition): void;
				scrollIntoView(r: unknown, center?: boolean): void;
			};
		};
		if (pos && view.editor && view.getMode?.() !== "preview") {
			const from = { line: pos.line, ch: pos.ch };
			const to = { line: pos.line, ch: pos.ch + pos.len };
			view.editor.setSelection(from, to);
			view.editor.scrollIntoView({ from, to }, true);
		}
	}

	/**
	 * The tab ↵ goes to for `path` when it is already open (Switch to opened tab), read now, and how to bring
	 * it forward and make it the active one. Null with the setting off (the tabs are not read at all), for
	 * ⌘↵ and ⌘⌥↵ (they ask for another view), or when no tab shows it.
	 */
	private openTab(path: string, how: OpenHow): { tab: WorkspaceLeaf | null; forward: () => Promise<void> } {
		const ws = this.app.workspace;
		const on = this.data().settings.switchTab;
		const here = hereOf(this.app);
		const tab = chooseTab(on ? tabFacts(this.app) : [], path, here, how, on);
		const forward = async (): Promise<void> => {
			if (!tab) return;
			// Shown in its tab group and loaded (a deferred tab), its window to the front; for the tab you
			// are in, nothing changes. Awaited first, the tab you are in too: Jet's window puts focus back
			// where it was as it closes (a sidebar's search box, say), so focus moves only after that.
			await ws.revealLeaf(tab);
			// Then focused: what runs next (a hit selected, the in-note search, the backlinks command) works
			// on the active view.
			ws.setActiveLeaf(tab, { focus: true });
		};
		return { tab, forward };
	}

	/**
	 * A note made the active one, for an action that then works on it (its backlinks, a search in it): the
	 * tab ↵ would switch to when it is already open, else opened as ↵ opens it (a new tab when that is your
	 * setting).
	 */
	private async show(file: TFile): Promise<void> {
		const { tab, forward } = this.openTab(file.path, "default");
		if (tab) return forward();
		await this.app.workspace.getLeaf(this.newTab() ? "tab" : false).openFile(file);
	}

	/**
	 * A file: a PDF at its page (`#page=`), a picture or canvas in Obsidian's own view, a document in the
	 * system's app; anything else (a script, a program) is never handed to the system: it is shown in the
	 * file explorer, and false says nothing was opened. `active` false: a tab in the background.
	 */
	private openFile(file: TFile, where: PaneType | false, page: number, active = true): boolean {
		const ws = this.app.workspace;
		const way = openWay(file.path);
		if (way === "reveal") {
			const fe = (
				this.app as unknown as {
					internalPlugins?: {
						getPluginById(id: string): { instance?: { revealInFolder?(f: TFile): void } } | null;
					};
				}
			).internalPlugins?.getPluginById("file-explorer")?.instance;
			fe?.revealInFolder?.(file);
			new Notice(`Jet does not open ${file.name}: it is shown in the file explorer.`);
			return false;
		}
		if (way === "system") {
			const system = (this.app as unknown as { openWithDefaultApp?: (p: string) => Promise<void> | void })
				.openWithDefaultApp;
			if (system) {
				void Promise.resolve(system.call(this.app, file.path)).catch((e: unknown) =>
					fail("file.open", "Jet Search: the file could not be opened", e),
				);
				return true;
			}
		}
		const atPage = way === "view" && file.extension.toLowerCase() === "pdf" && page > 0;
		if (!active) {
			const state: OpenViewState = { ...(atPage ? { eState: { subpath: `#page=${page}` } } : {}), active: false };
			void this.behindLeaf()
				.openFile(file, state)
				.catch((e: unknown) => fail("file.open", "Jet Search: the file could not be opened", e));
			return true;
		}
		if (atPage) {
			void Promise.resolve(ws.openLinkText(`${file.path}#page=${page}`, "", where)).catch((e: unknown) =>
				fail("file.open", "Jet Search: the file could not be opened", e),
			);
			return true;
		}
		void ws
			.getLeaf(where)
			.openFile(file)
			.catch((e: unknown) => fail("file.open", "Jet Search: the file could not be opened", e));
		return true;
	}

	/** Your keys in the window, the double tap as hints write it (null: off), and the number keys' modifier. */
	keys(): { map: KeyMap; tap: string | null; nth: Modifier | null } {
		const st = this.data().settings;
		return { map: keyMap(st.keys), tap: tapLabel(st.tapKey), nth: nthMod(st.keys) };
	}

	/** An action's key as the hints write it (your keys). */
	private lab(a: KeyAction): string {
		return comboLabel(keyMap(this.data().settings.keys)[a]);
	}

	hints(text: string, state: HintState = {}): Array<[string, string]> {
		const out = this.noteHints(text, state);
		const scoped = state.chip || state.suggest || state.widened;
		const k = (a: KeyAction): string => this.lab(a);
		// A file selected: open at its page, more pages with ⇥, and the layout switch.
		if (state.file && !scoped)
			return [
				[k("open"), state.switchTab ? SWITCH_TAB : "Open at page"],
				[k("openOther"), this.newTab() ? "Same tab" : "New tab"],
				...(state.morePages ? [[k("accept"), "More pages"] as [string, string]] : []),
				[k("copyLink"), "Copy link"],
				...(state.files
					? [[k("filesLayout"), state.files === "list" ? "Own block" : "One list"] as [string, string]]
					: []),
				["Esc", state.esc ?? "Close"],
			];
		// A note selected while files are listed: the jump key, second.
		if (state.files && text.trim())
			out.splice(Math.min(1, out.length), 0, [
				k("jumpFiles"),
				state.files === "list" ? "Next file" : "Jump to files",
			]);
		return out;
	}

	private noteHints(text: string, state: HintState): Array<[string, string]> {
		const t = text.trim();
		const short = t.length > 18 ? `${t.slice(0, 17)}…` : t;
		const tab = this.newTab() ? "Same tab" : "New tab";
		// ↵ on a result open in another tab brings that tab forward.
		const open = openLabel(!!state.switchTab);
		const k = (a: KeyAction): string => this.lab(a);
		// Widen (⇧⇧) follows your double tap; with none, it is not offered as a key.
		const tap = tapLabel(this.data().settings.tapKey);
		const widen = (label: string): Array<[string, string]> => (tap ? [[tap, label]] : []);
		// An Auto scope's chip chosen: ⌫ keeps its name as a word.
		if (state.chip && state.selected && state.auto)
			return [
				["⌫", "Keep as a word"],
				[k("open"), open],
			];
		if (state.widened)
			return [
				...widen(`Back to ${state.widened}`),
				[k("open"), open],
				[k("openOther"), tab],
				[k("insertLink"), "Insert link"],
			];
		if (state.chip && state.more && !state.selected)
			return [[k("accept"), "Next scope"], [k("back"), "Back"], [k("open"), open], ...widen("Widen")];
		if (state.chip && state.selected)
			return [
				["⌫", `Remove ${state.chip} (it returns as text)`],
				["Esc", "Keep it"],
				[k("open"), open],
			];
		if (state.chip)
			return t
				? [
						[k("open"), open],
						[k("openOther"), tab],
						[k("create"), `Create in ${state.create ?? state.chip}`],
						...widen("Widen"),
					]
				: [
						[k("open"), open],
						["↑↓", "Choose"],
						["Esc", state.esc ?? "Clear"],
					];
		if (state.suggest)
			return [
				[k("accept"), `Search in ${state.suggest}`],
				[k("open"), open],
				[k("openOther"), tab],
				[k("insertLink"), "Insert link"],
				[k("preview"), "Preview"],
			];
		return t
			? [
					[k("open"), open],
					[k("openOther"), tab],
					[k("insertLink"), "Insert link"],
					[k("create"), `Create “${short}”`],
					[k("preview"), "Preview"],
				]
			: [
					[k("open"), open],
					["↑↓", "Choose"],
					[k("copyLink"), "Copy link"],
					// What Esc does, as the window decides: clears the filters in the box, closes help, or closes.
					["Esc", state.esc ?? "Close"],
				];
	}

	previewOn(): boolean {
		return this.data().settings.preview;
	}

	setPreviewOn(on: boolean): void {
		this.data().settings.preview = on;
		this.save();
	}

	copyLink(path: string): void {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return;
		const link = this.app.fileManager.generateMarkdownLink(file, this.app.workspace.getActiveFile()?.path ?? "");
		void navigator.clipboard.writeText(link).then(() => new Notice("Link copied"));
	}

	insertLink(path: string): void {
		const file = this.app.vault.getFileByPath(path);
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!file || !view?.file) {
			new Notice("Open a note to insert a link into");
			return;
		}
		view.editor.replaceSelection(this.app.fileManager.generateMarkdownLink(file, view.file.path));
	}

	create(text: string, scope?: string): void {
		// "Folder/Name" makes the note in that folder, as Obsidian's quick switcher does;
		// "Name.md" is "Name".
		const parts = text.replace(/\.md\s*$/i, "").split("/");
		const clean = (x: string): string =>
			x
				.replace(/[\\:*?"<>|#^[\]]/g, " ")
				.replace(/\s+/g, " ")
				.trim()
				// A leading dot hides the file; Windows drops trailing dots and spaces.
				.replace(/^\.+/, "")
				.replace(/[.\s]+$/, "")
				.trim();
		const typedFolder = parts.slice(0, -1).map(clean).filter(Boolean).join("/");
		let name = clean(parts.at(-1) ?? "");
		// At most 120 characters, never inside one (an emoji cut in half is not a file name).
		if (name.length > 120) name = name.slice(0, clusterStart(name, 120)).trim();
		if (!name) {
			// Nothing a file name can hold (`???`): say so rather than closing with nothing.
			new Notice("Nothing in this text can name a note.");
			return;
		}
		// In a scope: its folder, its properties and tags filled in.
		const s = scope !== undefined ? this.scopeAccess?.all().find((x) => x.id === scope) : undefined;
		const target = s ? createTarget(s) : null;
		const active = this.app.workspace.getActiveFile()?.path ?? "";
		const folder =
			target?.folder && this.app.vault.getFolderByPath(target.folder)
				? target.folder
				: typedFolder || this.app.fileManager.getNewFileParent(active).path;
		const path = normalizePath(`${folder === "/" ? "" : `${folder}/`}${name}.md`);
		// The same name in another case is the same file on macOS and Windows: open it.
		const low = path.toLowerCase();
		const existing =
			this.app.vault.getFileByPath(path) ??
			this.app.vault.getMarkdownFiles().find((f) => f.path.toLowerCase() === low) ??
			null;
		void (async () => {
			if (!existing && typedFolder && folder === typedFolder && !this.app.vault.getFolderByPath(folder))
				await this.app.vault.createFolder(folder);
			const file = existing ?? (await this.app.vault.create(path, ""));
			if (!existing && target && (target.props.length || target.tags.length))
				await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
					for (const [k, v] of target.props) fm[k] = v;
					if (target.tags.length) fm.tags = target.tags.map((t) => t.replace(/^#/, ""));
				});
			await this.app.workspace.getLeaf(this.newTab() ? "tab" : false).openFile(file);
		})().catch((e: unknown) => {
			fail("note.create", "Jet Search: could not create the note", e);
			new Notice("The note could not be created.");
		});
	}

	closed(text: string, opened: boolean, filters = "", scopes: readonly string[] = []): void {
		this.ruleCounts.clear();
		this.filesSearch?.idle();
		// The hint was shown in this window: not again this session.
		if (this.hintShown === "this window") this.hintShown = "done";
		const d = this.data();
		// Every scope the search names, once each.
		if (opened) for (const id of new Set(scopes)) d.scopeUses[id] = (d.scopeUses[id] ?? 0) + 1;
		d.last = d.settings.persistFilters && filters.length ? { filters } : null;
		// Remembered as written in the box: its scopes and filters are in its text.
		if (opened) rememberSearch(d, text);
		this.search().idle();
		this.save();
	}
}

/** The scopes searched in, by name, first added first; a scope gone meanwhile is left out. */
const scopeNames = (scope: Where, a: HostScopes): string[] =>
	whereIds(scope).flatMap((id) => a.all().find((s) => s.id === id)?.name ?? []);

type MoveTarget = { label: string; folder: string; scope?: Scope };

/** "Move to scope or folder…" (⌘K): a scope moves the note to its folder and fills in its property. */
class MoveModal extends FuzzySuggestModal<MoveTarget> {
	constructor(
		app: App,
		private readonly file: TFile,
		private readonly scopes: readonly Scope[],
	) {
		super(app);
		this.setPlaceholder(`Move “${file.basename}” to…`);
	}

	getItems(): MoveTarget[] {
		const out: MoveTarget[] = [];
		for (const s of this.scopes) {
			const t = createTarget(s);
			if (t.folder) out.push({ label: `${s.name}${s.kind ? ` · ${s.kind}` : ""}`, folder: t.folder, scope: s });
		}
		for (const f of this.app.vault.getAllLoadedFiles())
			// The vault's top level too.
			if (f instanceof TFolder)
				out.push({ label: f.path === "/" ? "The vault's top level" : f.path, folder: f.path });
		return out;
	}

	getItemText(t: MoveTarget): string {
		return t.label;
	}

	onChooseItem(t: MoveTarget): void {
		const to = normalizePath(`${t.folder}/${this.file.name}`);
		void (async () => {
			if (to !== this.file.path) await this.app.fileManager.renameFile(this.file, to);
			const target = t.scope ? createTarget(t.scope) : null;
			if (target?.props.length)
				await this.app.fileManager.processFrontMatter(this.file, (fm: Record<string, unknown>) => {
					for (const [k, v] of target.props) fm[k] = v;
				});
			new Notice(`Moved to ${t.folder}`);
		})().catch((e: unknown) => {
			fail("note.move", "Jet Search: could not move the note", e);
			new Notice("The note could not be moved.");
		});
	}
}

import { type App, Menu, Modal, Platform, setIcon } from "obsidian";
import { choiceLabel, cutPieces, type Filter, type Found, sameFilter, withoutPieces } from "../filters/filter";
import { chipsIn, findOr, type OrGroup, type OrOffer } from "../filters/either";
import { isLongSearch, isQuestion } from "../meaning/question";
import { joinNames, noneHeldSaid, type Where } from "../scopes/where";
import { comboLabel, isTap, type KeyAction, type KeyMap, keyMap, keyRuns, systemCopy } from "../keys/keymap";
import { type BothLayout, layoutBoth, type MeaningMode } from "./both";
import { Preview, type PreviewAction } from "../preview/preview";
import type { Explained } from "../explain/explainer";
import { type Hint, HintBar } from "./hint-strip";
import type { NthMod } from "../keys/nth";
import { NthRows } from "./nth-rows";
import { HelpPane } from "./help-pane";
import { TipLine } from "./tip-line";
import type { HelpTab } from "../help/syntax";
import { type Candidate, ExplainPane, type Mode as ExplainMode } from "./explain-pane";
import { highlight } from "./format";
import { fillChip } from "./chip";
import { closeness } from "../answers/show";
import { themeMark } from "./theme-mark";
import type { Corrected, SearchedPart } from "../corrected";
import { drawSearched, searchedOf, withSearched } from "./searched";
import {
	type FileItem,
	type FilesLayout,
	type FileUnit,
	fileMore,
	keepBelowSelection,
	type LineView,
	rowKey,
	subRows,
} from "../files/ui/layout";
import type { Kind, KindWant } from "../files/ui/kinds";
import type { OpenTabs } from "../tabs/watch";
import { nothingTyped } from "../empty-box";
import type { PinsHost } from "../pins/host-pins";
import { inGroups, rankRows } from "./ranked";
import { QuickBar } from "./quick-bar";
import { RANK_ACTIONS } from "../pins/actions";
import { LOWER } from "../pins/ranks";

export type Ranges = ReadonlyArray<readonly [number, number]>;

/** One line of the result list: a group header, a result, or a recent search. */
export type Entry =
	/** `note`: where the search runs ("in Cobalt", "everywhere"), set by the modal. */
	| {
			type: "header";
			label: string;
			count?: number;
			/** The count in words: "3 files" (`file`), "2 so far" (`so far`); a plain number when absent. */
			unit?: "file" | "so far";
			note?: string;
			/** A word was searched as another: what the search corrected (the line is made from it and the rows). */
			corrected?: Corrected;
			/** Set by the window: what the search was for, after the note. */
			searched?: readonly SearchedPart[];
			sort?: string;
			/** A label only (the suggestions' "Try instead"): no scope note, no sort control. */
			plain?: boolean;
			/** Search by meaning: the switch at the header's right, to the other kind of results. */
			mode?: "words" | "meaning";
			/** Set by the modal: the three-way switch (words, meaning, both), showing the one on. */
			switch?: MeaningMode;
			/** Answers (experiment): the list is the notes by the line that answers the question, in order. */
			answers?: boolean;
			/** Set by the window: the quiet line above the results ranked lower. */
			lower?: boolean;
	  }
	/** The rest of a group (by words and meaning at once): chosen, it opens in place. */
	| { type: "more"; group: string; n: number; label: string }
	| {
			type: "item";
			path: string;
			title: string;
			titleRanges: Ranges;
			crumb: string;
			meta: string;
			icon: string;
			/** Content rows show an excerpt line; title rows do not. */
			excerpt?: { text: string; marks: Ranges; more: number } | null;
			badge?: string;
			/** What to mark in the preview, and where the excerpt's hit is. */
			hit?: { terms: readonly string[]; offset?: number };
			/** In-note search: the line to jump to and the match to select. */
			at?: { line: number; ch: number; len: number };
			/** Shown dimmed: what a fix would find. */
			dim?: boolean;
			/** It holds every word it matched as typed (not only a word form, a prefix or a near spelling). */
			asTyped?: boolean;
			/** Found only by a near spelling of a word: left out of the list when a row holds the words as typed. */
			near?: boolean;
			/** The corrections it holds, of the words searched with another first letter. */
			fixes?: readonly string[];
			/** Holds only some of the query's words: left out when another row holds them all. */
			partial?: boolean;
			/** Why it matched beyond the text: "type = status-report", "via project", "summary". */
			reasons?: string[];
			/** For sorting. */
			mtime?: number;
			ctime?: number;
			/** Found by meaning: its badge says so. */
			meaning?: boolean;
			/**
			 * Answers (experiment): the excerpt is the line that answers the question, `nums` its
			 * figures (within the excerpt), `strength` its score against the first row's (the meter),
			 * `line` the line as written, for the preview to outline.
			 */
			answer?: { strength: number; nums: Ranges; line: string };
			/** A file (not a note): its kind, pages and the pages that hold the words; `sub` is one of those pages. */
			file?: FileInfo;
			/** Set by the window: pinned in Jet's results, with a pin before its title. */
			pinned?: boolean;
			/** Set by the window: ranked lower, listed at the end; the heading of the section it came from. */
			under?: string;
	  }
	/** The Files line at the top of the results: drawn in the first paint; only its words change after. */
	| { type: "files"; line: LineView }
	/** Files is off and the vault has PDFs or Office files: one quiet line under the notes. */
	| { type: "files-hint"; lead: string; rest: string }
	/** A recent search; `parts` shows its scope and filters as chips. */
	| {
			type: "search";
			query: string;
			detail?: string;
			parts?: Array<{ chip: [string, string] } | { text: string }>;
			/** The spelling your notes use, offered when nothing matched: "Did you mean …?". */
			spelling?: boolean;
	  }
	/** The empty state's scopes: the open note's first, with ⇥; then the most used. */
	| { type: "scopes"; label: string; chips: Array<{ scope: ScopeView; here?: boolean }>; more: number }
	/** A message line (nothing found, or how the search stands), not selectable. */
	| {
			type: "notice";
			title: string;
			detail?: string;
			/** How the search stands (still reading, the first lines of more), not "nothing found": no Why?. */
			status?: boolean;
	  }
	/** Create a note named after the text (no-results screen). */
	| { type: "create"; text: string; detail?: string }
	/** Search the same text everywhere (nothing in the scope). */
	| { type: "widen"; label: string; detail?: string }
	/** Hand a structural query to Obsidian's own search. */
	| { type: "core"; query: string; detail?: string }
	/** Several scopes joined by "and" that no note is in at once: ⌫ makes it notes in any of them. `gone`: how
	 * many of them were deleted meanwhile (said after the names). */
	| { type: "join-empty"; names: string[]; gone?: number };

/** A file row's own facts (pure data the layout and the preview draw from). */
export type FileInfo = {
	kind: Kind;
	/** Pages (or windows, slides) in the file. */
	pages: number;
	/** The page the row opens at (its best one, or the page of a `sub` row); 0 is its name. */
	page: number;
	/** Its pages that hold the words, best first, with their place and their line when known. */
	units: ReadonlyArray<FileUnit>;
	/** One of the row's pages, shown under it with ⇥. */
	sub?: boolean;
	size?: number;
};

/** A scope as the modal shows it: its chip, banner and hints. */
export type ScopeView = { id: string; name: string; kind: string; members: number };

/** How several scopes join: notes in all of them (`and`), or in any (`or`). */
export type Join = "and" | "or";

/** What a typed text says about scopes (the parser). */
export type Typed = {
	/**
	 * A name at the start, then more text: `at` is where the name starts in the text. `join`: typed after `and`
	 * or `or` at the start of the text, the way it joins the scopes on.
	 */
	suggest?: { scope: ScopeView; others: ScopeView[]; name: string; rest: string; at: number; join?: Join };
	/** The name alone; `hintOthers`: the other scopes of that name, biggest first. */
	hint?: ScopeView;
	hintOthers?: ScopeView[];
	/** `in:name` or `@name`; `complete` once a space follows it (or it is quoted); `others` share its name. */
	applied?: { scope: ScopeView; text: string; complete: boolean; others?: ScopeView[]; join?: Join };
	/** Two names with a joining word between them: both, joined so (beside the scopes on, if any). */
	pair?: { first: ScopeView; second: ScopeView; join: Join; rest: string; at: number; to: number; lead?: true };
	/** Where the joining word is in the text (it is tinted, as an operator). */
	op?: [number, number];
	/** The suggested (or hinted) scope is on Auto and may apply at once. */
	auto?: boolean;
};

/** The chip's card: its rules with counts. */
export type ScopeCard = {
	name: string;
	kind: string;
	mode: string;
	all?: boolean;
	rules: Array<{ icon: string; text: string; count: number }>;
	total: number;
	aliases: string[];
};

/** What the footer hints depend on, besides the text. */
export type HintState = {
	suggest?: string;
	hint?: string;
	chip?: string;
	selected?: true;
	/** The chip was applied by Auto just now: ⌫ undoes it. */
	auto?: true;
	/** Other scopes share the chip's name: ⇥ moves to the next. */
	more?: true;
	/** The search was widened from this scope: ⇧⇧ goes back. */
	widened?: string;
	/** Filters are on (with no text, Esc clears them first). */
	filters?: true;
	/** Several scopes are on: ⇧↵ creates the note in this one, the first. */
	create?: string;
	/** The selected row is a file: its keys (open at page, more pages, the layout switch). */
	file?: true;
	/** Files are in the results, laid out so: the jump key is offered. */
	files?: FilesLayout;
	/** The selected file has other pages with the words (⇥ shows them). */
	morePages?: true;
	/** The selected result is open in another tab: ↵ switches to it. */
	switchTab?: true;
};

/** Result order. */
export type Sort = "best" | "edited-new" | "edited-old" | "created-new" | "created-old" | "title";

export const SORTS: Array<[Sort, string]> = [
	["best", "Best match"],
	["edited-new", "Last edited: newest first"],
	["edited-old", "Last edited: oldest first"],
	["created-new", "Created: newest first"],
	["created-old", "Created: oldest first"],
	["title", "Title: A → Z"],
];

/** The items in this order (the first header's place kept); "best" leaves them as they came. */
export const sortEntries = (entries: Entry[], sort: Sort): Entry[] => {
	if (sort === "best") return entries;
	type It = Extract<Entry, { type: "item" }>;
	const items = entries.filter((e): e is It => e.type === "item" && !e.dim);
	if (items.length < 2) return entries;
	const key: Record<Exclude<Sort, "best">, (a: It, b: It) => number> = {
		"edited-new": (a, b) => (b.mtime ?? 0) - (a.mtime ?? 0),
		"edited-old": (a, b) => (a.mtime ?? 0) - (b.mtime ?? 0),
		"created-new": (a, b) => (b.ctime ?? 0) - (a.ctime ?? 0),
		"created-old": (a, b) => (a.ctime ?? 0) - (b.ctime ?? 0),
		title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }),
	};
	const sorted = [...items].sort(key[sort]);
	const at = entries.findIndex((e) => e.type === "header" || e.type === "item");
	// Rows above the results (the "in Obsidian's Search" row) stay above them.
	const lead = at > 0 ? entries.slice(0, at).filter((e) => e.type !== "item") : [];
	const rest = entries.slice(Math.max(0, at)).filter((e) => e.type !== "item" && e.type !== "header");
	const first = entries.find((e) => e.type === "header");
	// The first header keeps its switch, label and total; "Titles" becomes "Results".
	const head: Entry =
		first?.type === "header"
			? {
					...first,
					label: first.label === "Titles" ? "Results" : first.label,
					// One header: its total (it may count more than are shown). Several: the rows merged.
					count:
						entries.filter((e) => e.type === "header").length > 1
							? sorted.length
							: (first.count ?? sorted.length),
				}
			: { type: "header", label: "Results", count: sorted.length };
	return [...lead, head, ...sorted, ...rest];
};

/** How to open a note. */
/**
 * This search by words, by meaning or both (`on`: meaning has a part); `auto` says why it went beyond
 * words by itself; `offered`: a question searched by words, the switch shown.
 */
type MeaningNow = { on: boolean; mode: MeaningMode; offered: boolean; auto: "question" | "long" | null };

export type OpenHow = "default" | "other" | "split" | "window";

/** Where in the note: a line of the open note (search in this note), or a character offset in its text. */
export type OpenAt = { line: number; ch: number; len: number } | { offset: number; len: number } | { page: number };

/** Where a row's note should open: its line, or its first hit in the text. */
const openAt = (e: Extract<Entry, { type: "item" }>): OpenAt | undefined => {
	// A file opens at its page (a PDF at `#page=`).
	if (e.file) return e.file.page > 0 ? { page: e.file.page } : undefined;
	if (e.at) return e.at;
	const off = e.hit?.offset;
	if (off === undefined) return undefined;
	const m = e.excerpt?.marks[0];
	return { offset: off, len: m ? m[1] - m[0] : 0 };
};

/** What the modal needs from the plugin. */
export type ModalHost = {
	/**
	 * The list for this text (empty text: recents), inside the scope `scope` when a chip is applied, or
	 * any of several when you added more; `paint` may be called again as results arrive.
	 */
	list(
		text: string,
		paint: (entries: Entry[], status?: string) => void,
		scope?: Where,
		filters?: readonly Filter[],
		meaning?: { on: boolean; offered: boolean; both?: boolean },
		/** The order chosen; the notes kept by filters alone are sorted by it before the first ones are taken. */
		order?: Sort,
	): void;
	/**
	 * Search by meaning: whether it can answer (on, model installed), whether questions use it by
	 * themselves, and whether long searches do too (an opt-in, off by default).
	 */
	meaning?: {
		available(): boolean;
		/** What a question shows by itself (your setting): both (the default), by meaning, or by words. */
		questions(): MeaningMode;
		long?(): boolean;
		/** How both are shown (your setting). */
		layout?(): BothLayout;
	};
	open(path: string, how: OpenHow, at?: OpenAt): void;
	/**
	 * ⌘⇧↵: open in a new tab behind the one you are in (a document in the system's app), Jet staying open.
	 * True when it was opened; false when nothing was (already open in a tab, gone, a file Jet does not
	 * open). Absent (search in this note): the key is left alone.
	 */
	background?(path: string, at?: OpenAt): boolean;
	/** Footer hints for the current text and scope state. */
	hints(text: string, state?: HintState): Array<[key: string, label: string]>;
	/**
	 * The modal closed: its text, whether a note was opened, the first scope if one was applied, its
	 * filters, and the scopes added beside the first.
	 */
	closed(
		text: string,
		opened: boolean,
		scope?: ScopeView,
		filters?: readonly Filter[],
		also?: readonly ScopeView[],
		/** The word typed (or chosen) between the scopes, when one was. */
		join?: Join,
	): void;
	placeholder: string;
	/** The preview pane's setting (⌘. toggles it). */
	previewOn(): boolean;
	setPreviewOn(on: boolean): void;
	/** Copy a link to the note (⌘C, the preview's link button). Absent: ⌘C does nothing. */
	copyLink?(path: string): void;
	/** ⌥↵: put a link to the note where the cursor is in the note being edited. Absent: ⌥↵ is left alone. */
	insertLink?(path: string): void;
	/**
	 * ⇧↵: create a note named after the text and open it, in the chip's scope if any.
	 * Absent (search in this note): ⇧↵ is left alone, Jet stays open.
	 */
	create?(text: string, scope?: string): void;
	/** False when the list has one order only (the lines of one note): no sort control. */
	sortable?: boolean;
	/**
	 * The actions on a note (⌘K), each with its key. `switchTab`: ↵ on it brings another tab forward
	 * (Switch to opened tab), so the first action reads as ↵'s hint does.
	 */
	actions?(path: string, switchTab?: boolean): NoteAction[];
	/** Run one; true when the modal should close. */
	act?(id: string, path: string): boolean;
	/** Open Obsidian's core Search with this query. */
	coreSearch?(query: string): void;
	/** The last scopes and filters to reopen with, or null. */
	restore?(): { scope?: ScopeView; also?: ScopeView[]; filters: Filter[]; join?: Join } | null;
	/** The footer's settings popover, if this host has one. */
	renderSettings?(el: HTMLElement): void;
	/**
	 * Why the results are what they are (⌘⇧E): asked only then. `find` suggests notes by name; `keep` holds the
	 * explanation for the support info. Absent (search in this note): no explanation.
	 */
	explain?: {
		run(req: {
			text: string;
			mode: ExplainMode;
			scope?: Where;
			filters: readonly Filter[];
			sort: Sort;
			path: string | null;
			name: string;
			/** The heading the window lists the note under, when it does. */
			shown: string | null;
		}): Promise<Explained>;
		find(text: string): Candidate[];
		keep(e: Explained): void;
		/** Show the support info, the explanation in it. */
		support(): void;
		/** A file view's own button (Never index, Index anyway, Search again) on that file. */
		act?(id: string, path: string): Promise<void>;
		/** Files are searched too: the pane names files where it names notes. */
		files?(): boolean;
	};
	/**
	 * Your keys in the window, the double tap as the hints write it (null: off), and the number keys'
	 * modifier (null or absent: not set). Absent: the defaults, and ⇧⇧.
	 */
	keys?(): { map: KeyMap; tap: string | null; nth?: NthMod | null };
	/**
	 * Help for the search syntax (its key) and the tip for the syntax at the caret. Each reads only what Jet
	 * already holds. Absent (search in this note): neither.
	 */
	help?: {
		/** A property key your notes use, from the keys Jet already holds; null when it holds none. */
		property(): string | null;
		/** Whether your notes use this property key (from the keys Jet already holds). */
		known(key: string): boolean;
		/** Your scopes' names, the first ones first. */
		scopes(): string[];
		/** The tip under the list is on (your setting). */
		tip(): boolean;
		/** The tab help opens on: the one last used while Obsidian runs. */
		tab: HelpTab;
	};
	/** Scopes typed in the box; absent when there are none. */
	scopes?: {
		typed(text: string): Typed;
		card(id: string): ScopeCard;
		/** Open the scope's settings. */
		edit(id: string): void;
		/** Another scope while one is on: added beside it (the default) or in its place. */
		another?(): "add" | "switch";
		/** Several scopes, nothing typed between them: notes in any of them (the default), or in all of them. */
		join?(): "any" | "all";
		/** How many notes are in every one of these scopes. */
		together?(ids: readonly string[]): number;
	};
	/** The hint that files are not searched: Set up Files… (the Files tab) or never again. */
	filesHint?(what: "setup" | "dismiss"): void;
	/** Results already open in a tab (Switch to opened tab), for one window; null or absent: off, nothing is read. */
	openTabs?(): OpenTabs | null;
	/** Pins, lower ranks and the quick actions on the row under the pointer; absent: none, and no bar. */
	pins?: PinsHost;
	/** Files, while on: this window's layout and its switch, and the Kind menu's counts. */
	files?: {
		layout(): FilesLayout;
		/** For this window and the next until Obsidian restarts; the setting stays the default. */
		setLayout(l: FilesLayout): void;
		/** The Kind menu: every file, then each kind, then notes, with counts. */
		kinds(): Array<{ want: KindWant; label: string; count: number }>;
		/** A page's text from the index, a page's worth around the words, the search's words marked (the preview). */
		text?(
			query: string,
			path: string,
			n: number,
		): Promise<{ label: string; text: string; marks: ReadonlyArray<readonly [number, number]> } | null>;
	};
	/** Filters typed in the box or picked in the bar; absent: no filters. */
	filters?: {
		/** The filters in the text (links resolved), where each is and whether it is finished. */
		find(text: string): Found[];
		/** A property's values with their note counts, inside the scope and filters (most first). */
		values(key: string, scope?: Where, filters?: readonly Filter[]): Array<[value: string, notes: number]>;
		tags(scope?: Where, filters?: readonly Filter[]): Array<[tag: string, notes: number]>;
		/** Property keys your notes use, with their note counts. */
		keys(): Array<[key: string, notes: number]>;
		/** Every scope, for the bar's In menu. */
		scopes(): ScopeView[];
		/** What to list for the piece at the caret, counted inside the scope and filters. */
		complete(text: string, caret: number, scope?: Where, filters?: readonly Filter[]): Completion | null;
		/** An unknown key a used key is two edits from (`stauts:draft`). */
		fix(text: string): FixView | null;
		/** The notes the fixed filter would keep, as rows (shown dimmed under the results). */
		preview(filter: Filter, scope?: Where, filters?: readonly Filter[]): Entry[];
	};
};

/** The autocomplete list: what replaces the piece [from, to) when chosen. */
export type Completion = {
	from: number;
	to: number;
	title: string;
	where?: string;
	items: Array<{ label: string; count?: number; insert: string }>;
	/** Notes with the key set, and all notes, inside the scope and filters. */
	set?: number;
	total?: number;
	/** The same values across the vault, when a scope or filters narrow the counts. */
	vault?: string;
};

/** An action in the ⌘K panel. */
export type NoteAction = {
	id: string;
	label: string;
	icon: string;
	key?: string;
	detail?: string;
	group?: number;
	/** Its name in a menu of its own kind (the bar's Rank lower menu: "This note"). */
	menu?: string;
};

/** A fix for an unknown key. */
export type FixView = { from: number; to: number; wrong: string; key: string; value: string; notes: number };

/** The selection rests this long before the preview renders. */
const PREVIEW_REST_MS = 80;
/** Below this width the preview hides itself. */
const NARROW_PX = 760;
/** Hovering the chip this long opens its card; leaving it this long closes it. */
const CARD_OPEN_MS = 250;
const CARD_CLOSE_MS = 200;

/**
 * Jet's search modal: our own list, not SuggestModal, so rows are
 * reused across keystrokes, results never arrive stale and the selection stays put.
 * Fixed size so nothing jumps. Esc clears the text, then closes.
 */
export class JetModal extends Modal {
	readonly inputEl: HTMLInputElement;
	private readonly listEl: HTMLElement;
	private readonly footEl: HTMLElement;
	private readonly statusEl: HTMLElement;
	private entries: Entry[] = [];
	/** Index into `entries` of the selected row (-1: none). */
	private selected = -1;
	private selectedKey: string | null = null;
	private readonly pool: HTMLElement[] = [];
	private opened = false;
	private readonly preview: Preview;
	/** The explanation, in the preview's place (⌘⇧E); null when the host has none. */
	private readonly explainPane: ExplainPane | null = null;
	/** The quick actions on the row under the pointer: made at the first move over a row; null: none here. */
	private bar: QuickBar | null | undefined;
	/** Where the pointer last moved over the list, and where it was when a pin reordered the list. */
	private pointerAt: { x: number; y: number } | null = null;
	private pointerHeld: { x: number; y: number } | null = null;
	/** Help for the search syntax, in the same place; made the first time it opens. */
	private helpPane: HelpPane | null = null;
	/** Help has the keys (1–4, ←→, ↑↓, ↵ Try); typing in the box gives them back. */
	private helpKeys = false;
	/** The tip for the syntax at the caret, above the hint strip; its line is made at the first tip. */
	private tipLine: TipLine | null = null;
	private readonly bodyEl: HTMLElement;
	/** The text, scope and filters the last list was asked for: what an explanation explains. */
	private ranText = "";
	private ranScope: Where | undefined;
	private ranFilters: readonly Filter[] = [];
	private previewKey: string | null = null;
	private previewTimer: number | null = null;
	private resize: ResizeObserver | null = null;
	/** The open tabs while the window is open (Switch to opened tab), and how to stop following them. */
	private tabs: OpenTabs | null = null;
	private stopTabs: (() => void) | null = null;
	/** The results opened in the background from this window: marked ✓ Opened, and not opened again. */
	private readonly behind = new Set<string>();
	/** The footer's key hints: built once, then only their hints change. */
	private hints!: HintBar;
	/** What the footer shows now, so that the same hints are not drawn again. */
	private footSig = "";
	// Scopes: the applied chip, what the text says, and their elements.
	/** The last scope applied: ⌫ selects it, ⇥ cycles its name, its card opens on hover. */
	private chip: ScopeView | null = null;
	/** The scopes added before it: the search covers them all, first added first. */
	private kept: ScopeView[] = [];
	/**
	 * The word typed (or chosen with ⌘K) between the scopes: notes in all of them (`and`) or in any (`or`). Null:
	 * nothing typed, your setting decides and no word shows between the chips. One join for every scope.
	 */
	private scopeJoin: Join | null = null;
	/** A recent search being applied: each scope it names is added, whatever the setting. */
	private restoring = false;
	private chipSelected = false;
	/** The scopes sharing the chip's name (⇥ cycles them); just the chip otherwise. */
	private choices: ScopeView[] = [];
	/** Auto applied the chip just now: ⌫ at the start undoes it. */
	private autoUndo = false;
	/** Scopes whose Auto was undone in this search: suggested from then on. */
	/** Auto scopes you undid or removed in this search: their names stay text until the box is cleared. */
	private readonly suppressAuto = new Set<string>();
	/** ⌘J's choice for this search: words or meaning; null follows the question rule. */
	private meaningPick: MeaningMode | null = null;
	/** Groups whose "more" row was chosen (both at once); a new search closes them. */
	private readonly expanded = new Set<string>();
	/** The last search's meaning state, for the header switch, the footer and the banner. */
	private meaningNow: MeaningNow = { on: false, mode: "words", offered: false, auto: null };
	private clearEl!: HTMLElement;
	/** The chips an Auto scope replaced just now (Switch to it): ⌫ undoes back to them. */
	private autoPrev: { chip: ScopeView; kept: ScopeView[] } | null = null;
	/** The name as you typed it when Auto applied (`mb`): the undo puts that back. */
	private autoName: string | null = null;
	/** Widened from a chip (⇧⇧): ⇧⇧ again puts it back. */
	private widened: { chip: ScopeView; choices: ScopeView[]; kept: ScopeView[] } | null = null;
	/** Between onOpen and onClose. */
	shown = false;
	// Filters: chips after the scope's, the last one selected by ⌫, and the bar.
	private filters: Filter[] = [];
	private filterSel = false;
	/** `or` between terms of the text: ⇥ makes them either-or chips. */
	private orOffer: OrOffer | null = null;
	/** The tints over each `or` of the offer, made as needed and reused. */
	private readonly tintEls: HTMLElement[] = [];
	private readonly fchipsEl: HTMLElement;
	private readonly barEl: HTMLElement;
	/** Each list request; a paint for an older one is dropped. */
	private listSeq = 0;
	/** Result order for this search. */
	private sort: Sort = "best";
	/** The chips as restored: marked pinned while they stay so. */
	private pinnedKey: string | null = null;
	// The ⌘K panel: its element, actions, query and selection.
	private actPanel: {
		el: HTMLElement;
		input: HTMLInputElement;
		path: string;
		all: NoteAction[];
		shown: NoteAction[];
		i: number;
		/** ↵ on it brings another tab forward: its first action reads Switch to tab. */
		switchTab: boolean;
	} | null = null;
	// Autocomplete and fix-it.
	private ac: Completion | null = null;
	private acIndex = 0;
	private acEl: HTMLElement | null = null;
	/** The piece the list was closed for with Esc: not offered again until it changes. */
	private acClosedFor: string | null = null;
	private fix: FixView | null = null;
	private fixPreview: Entry[] = [];
	private readonly fixEl: HTMLElement;
	private typing: Typed = {};
	private readonly keptEl: HTMLElement;
	private readonly chipEl: HTMLElement;
	private readonly chipLabel: HTMLElement;
	private readonly ghostEl: HTMLElement;
	private readonly ihintEl: HTMLElement;
	private readonly bannerEl: HTMLElement;
	private cardEl: HTMLElement | null = null;
	private cardTimer: number | null = null;
	private measureCtx: CanvasRenderingContext2D | null | undefined;
	/** Your keys, read once per opening: every hint in the window writes them. */
	private readonly k: KeyMap;
	/** Open in background is offered and its key runs it (not a key you saved for another action before). */
	private readonly backgroundHint: boolean;
	/** The double tap as the hints write it (⇧⇧), or null when you turned it off. */
	private readonly tap: string | null;
	/** The number keys (⌃1 to ⌃9 open the rows in view), while they are set. */
	private readonly nth: NthRows | null;
	private lab(a: KeyAction): string {
		return comboLabel(this.k[a]);
	}

	constructor(
		app: App,
		private readonly host: ModalHost,
		private readonly initial = "",
	) {
		super(app);
		const keys = host.keys?.();
		this.k = keys?.map ?? keyMap();
		this.backgroundHint = !!host.background && keyRuns(this.k, "background");
		this.tap = keys ? keys.tap : "⇧⇧";
		this.modalEl.addClass("jet-modal");
		this.modalEl.setAttr("aria-label", "Jet Search");
		this.contentEl.addClass("jet-content");
		const top = this.contentEl.createDiv({ cls: "jet-in" });
		setIcon(top.createSpan({ cls: "jet-sic" }), "search");
		this.keptEl = top.createSpan({ cls: "jet-kept" });
		this.chipEl = top.createSpan({ cls: "jet-chip is-hidden" });
		this.chipLabel = this.chipEl.createSpan({ cls: "jet-chl" });
		const x = this.chipEl.createSpan({ cls: "jet-chx", attr: { "aria-label": "Remove scope", role: "button" } });
		setIcon(x, "x");
		this.fchipsEl = top.createSpan({ cls: "jet-fchips" });
		this.inputEl = top.createEl("input", {
			cls: "jet-q",
			attr: {
				type: "text",
				placeholder: host.placeholder,
				spellcheck: "false",
				role: "combobox",
				"aria-expanded": "true",
				"aria-controls": "jet-list",
				"aria-autocomplete": "list",
			},
		});
		this.ghostEl = top.createSpan({ cls: "jet-ghostbox is-hidden" });
		this.fixEl = top.createSpan({ cls: "jet-ghostbox is-fix is-hidden" });
		this.ihintEl = top.createSpan({ cls: "jet-ihint is-hidden" });
		this.statusEl = top.createSpan({ cls: "jet-status" });
		// × clears the text, the scope and the filters, as the first Esc does.
		this.clearEl = top.createSpan({
			cls: "jet-clear is-hidden",
			attr: { "aria-label": "Clear the search, its scope and filters (Esc)", role: "button" },
		});
		setIcon(this.clearEl, "x-circle");
		this.clearEl.addEventListener("mousedown", (e) => e.preventDefault());
		this.clearEl.addEventListener("click", () => {
			this.clearAll();
			this.inputEl.focus();
		});
		if (host.filters) {
			const fb = top.createSpan({
				cls: "jet-fbtn",
				attr: { "aria-label": `Filters (${this.lab("filters")})`, role: "button" },
			});
			setIcon(fb, "list-filter");
			fb.addEventListener("mousedown", (e) => e.preventDefault());
			fb.addEventListener("click", () => this.toggleBar());
		}
		this.barEl = this.contentEl.createDiv({ cls: "jet-fbar is-hidden" });

		const body = this.contentEl.createDiv({ cls: "jet-body" });
		this.bodyEl = body;
		this.listEl = body.createDiv({ cls: "jet-list", attr: { id: "jet-list", role: "listbox" } });
		const nth = keys?.nth;
		this.nth = nth
			? new NthRows(this.listEl, nth, {
					size: () => this.entries.length,
					row: (i) => this.pool[i],
					counted: (i) => this.entries[i]?.type === "item",
					pinned: (i) => this.entries[i]?.type === "files",
				})
			: null;
		// The banner sits above the rows while a scope is suggested; detached otherwise.
		this.bannerEl = this.listEl.createDiv({ cls: "jet-ban" });
		this.bannerEl.remove();
		this.preview = new Preview(app, body, (a, p) => this.act(a, p), {
			prev: this.lab("prevHit"),
			next: this.lab("nextHit"),
			link: this.lab("copyLink"),
			split: this.lab("split"),
			open: this.lab("open"),
		});
		this.modalEl.toggleClass("is-preview-off", !host.previewOn());
		const ex = host.explain;
		if (ex)
			this.explainPane = new ExplainPane(body, {
				explain: (note, mode) =>
					ex.run({
						text: this.ranText,
						mode,
						scope: this.ranScope,
						filters: [...this.ranFilters],
						sort: this.sort,
						path: note?.path ?? null,
						name: note?.name ?? "",
						shown: note ? this.sectionOf(note.path) : null,
					}),
				find: (text) => ex.find(text),
				keep: (e) => ex.keep(e),
				support: () => ex.support(),
				back: () => this.closeExplain(),
				act: ex.act ? (id, path) => ex.act?.(id, path) ?? Promise.resolve() : undefined,
				files: () => ex.files?.() ?? false,
			});
		this.footEl = this.contentEl.createDiv({ cls: "jet-ft" });
		this.hints = new HintBar(this.footEl);
		this.settingsButton();

		this.inputEl.addEventListener("input", () => {
			this.bar?.hide();
			// Typing goes to the box: the keys are its again (help stays in view).
			if (this.helpKeys) this.helpRelease();
			this.expanded.clear();
			this.chipSelected = false;
			this.filterSel = false;
			this.autoUndo = false;
			this.refresh();
		});
		this.inputEl.addEventListener("scroll", () => this.placeGhost());
		// The caret moved without typing: the list follows the piece it is in.
		this.inputEl.addEventListener("click", () => {
			if (this.helpKeys) this.helpRelease();
			this.updateAC();
		});
		this.inputEl.addEventListener("keyup", (e) => {
			if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") this.updateAC();
		});
		// Any key but the chip's own keeps the chip and unselects it.
		this.inputEl.addEventListener("keydown", (e) => {
			if ((!this.chipSelected && !this.filterSel) || CHIP_KEYS.has(e.key)) return;
			this.chipSelected = false;
			this.filterSel = false;
			this.hideCard();
			this.drawScope();
			this.footer(this.inputEl.value);
		});
		this.chipEl.addEventListener("mousedown", (e) => e.preventDefault());
		x.addEventListener("click", (e) => {
			e.stopPropagation();
			this.removeChip(false);
		});
		this.chipLabel.addEventListener("click", () => (this.cardEl ? this.hideCard() : this.showCard()));
		this.chipEl.addEventListener("mouseenter", () => this.cardSoon(true));
		this.chipEl.addEventListener("mouseleave", () => this.cardSoon(false));
		this.listEl.addEventListener("mousedown", (e) => e.preventDefault());
		this.listEl.addEventListener("click", (e) => {
			const s = (e.target as HTMLElement).closest<HTMLElement>(".jet-sort");
			if (s) {
				e.stopPropagation();
				this.sortMenu(s);
				return;
			}
			if ((e.target as HTMLElement).closest(".jet-nwhy")) {
				e.stopPropagation();
				this.toggleExplain();
				return;
			}
			const hint = (e.target as HTMLElement).closest<HTMLElement>(".fx-hint .fx-setup, .fx-hint .fx-hx");
			if (hint) {
				e.stopPropagation();
				const setup = hint.hasClass("fx-setup");
				this.host.filesHint?.(setup ? "setup" : "dismiss");
				if (setup) this.close();
				else
					this.paint(
						this.lastEntries.filter((x) => x.type !== "files-hint"),
						this.statusEl.textContent ?? "",
					);
				return;
			}
			const fsw = (e.target as HTMLElement).closest<HTMLElement>(".fx-strip [data-files]");
			if (fsw) {
				e.stopPropagation();
				this.setFilesLayout(fsw.dataset.files === "list" ? "list" : "block");
				this.inputEl.focus();
				return;
			}
			const seg = (e.target as HTMLElement).closest<HTMLElement>(".jet-seg [data-mode]");
			if (seg) {
				e.stopPropagation();
				this.setMeaningMode(seg.dataset.mode as MeaningMode);
				this.inputEl.focus();
				return;
			}
			const c = (e.target as HTMLElement).closest<HTMLElement>(".jet-schip");
			if (c) {
				e.stopPropagation();
				this.scopeChipClicked(c);
			}
		});
		this.listEl.addEventListener("click", (e) => {
			const row = (e.target as HTMLElement).closest<HTMLElement>(".jet-row");
			const i = row ? Number(row.dataset.index) : -1;
			if (i < 0) return;
			this.select(i);
			this.choose(e.metaKey || e.ctrlKey ? "other" : "default");
		});
		this.listEl.addEventListener("mousemove", (e) => {
			// After a pin reorders the list, a move the browser makes up where the pointer already was (the
			// rows moved under it) keeps the selection on the pinned note.
			const held = this.pointerHeld;
			if (held && e.clientX === held.x && e.clientY === held.y) return;
			this.pointerHeld = null;
			this.pointerAt = { x: e.clientX, y: e.clientY };
			const row = (e.target as HTMLElement).closest<HTMLElement>(".jet-row");
			if (row && Number(row.dataset.index) !== this.selected) {
				this.moved = true;
				this.select(Number(row.dataset.index), false);
			}
			this.quickBar()?.track(e, row);
		});
		this.listEl.addEventListener("mouseleave", () => this.bar?.hide());
		this.keys();
	}

	onOpen(): void {
		this.shown = true;
		// Marks in the theme's own highlight colours (some themes pair an opaque highlight with dark text).
		this.modalEl.setCssProps(themeMark(this.modalEl.doc));
		this.inputEl.value = this.initial;
		this.inputEl.select();
		// Persisted filters: the last scope and filters, pinned.
		const r = this.initial ? null : (this.host.restore?.() ?? null);
		if (r && (r.scope || r.filters.length)) {
			const all = r.scope ? [r.scope, ...(r.also ?? [])] : [];
			this.chip = all.at(-1) ?? null;
			this.kept = all.slice(0, -1);
			this.choices = this.chip ? [this.chip] : [];
			this.scopeJoin = r.join ?? null;
			this.filters = [...r.filters];
			this.pinnedKey = this.chipsKey();
		}
		// The open tabs, read once before the first paint; again only when the layout changes or you go to
		// another tab.
		this.tabs = this.host.openTabs?.() ?? null;
		this.stopTabs = this.tabs?.watch(() => this.tabsChanged()) ?? null;
		this.refresh(true);
		this.inputEl.focus();
		// The modal's own window (it may be a popout): its ResizeObserver.
		const win = this.modalEl.win as Window & { ResizeObserver: typeof ResizeObserver };
		const ro = new win.ResizeObserver(() => {
			const was = this.modalEl.hasClass("is-narrow");
			this.modalEl.toggleClass("is-narrow", this.modalEl.clientWidth < NARROW_PX);
			this.hints.later();
			// Wide enough again: the preview follows the selection.
			if (was && !this.modalEl.hasClass("is-narrow")) {
				this.preview.path = null;
				this.schedulePreview();
			}
		});
		ro.observe(this.modalEl);
		this.resize = ro;
	}

	onClose(): void {
		this.shown = false;
		this.stopTabs?.();
		this.stopTabs = null;
		this.tabs = null;
		this.resize?.disconnect();
		this.nth?.destroy();
		if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
		this.preview.destroy();
		this.explainPane?.close();
		if (this.cardTimer !== null) window.clearTimeout(this.cardTimer);
		const [first, ...also] = this.where();
		this.host.closed(
			this.inputEl.value,
			this.opened,
			first,
			this.filters,
			also,
			also.length ? (this.scopeJoin ?? undefined) : undefined,
		);
		this.contentEl.empty();
	}

	private previewShown(): boolean {
		return this.host.previewOn() && !this.modalEl.hasClass("is-narrow") && !this.helpPane?.shown;
	}

	/** The selection rested: render it in the preview (only when the pane is shown). */
	private schedulePreview(): void {
		if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
		this.previewTimer = window.setTimeout(() => {
			this.previewTimer = null;
			if (!this.previewShown()) return;
			const e = this.entries[this.selected];
			if (e?.type !== "item") {
				this.preview.clear();
				return;
			}
			const file = this.app.vault.getFileByPath(e.path);
			if (!file) return;
			if (e.file) {
				// A file: its pages from the index, at the row's page (its lines may have come since).
				const key = JSON.stringify([e.path, e.file.page, e.file.units.map((u) => u.text ?? "")]);
				if (this.preview.path === e.path && this.previewKey === key) return;
				this.previewKey = key;
				const query = this.inputEl.value;
				const text = this.host.files?.text?.bind(this.host.files);
				this.preview.showFile(
					file,
					{
						badge: e.badge ?? "",
						...e.file,
						terms: e.hit?.terms ?? [],
						...(text ? { more: (n: number) => text(query, e.path, n) } : {}),
					},
					e.file.page,
				);
				return;
			}
			// The same note with other words, or the full-text answer: drawn again.
			const key = JSON.stringify([e.path, e.hit?.terms ?? [], e.hit?.offset ?? null, e.answer?.line ?? null]);
			if (this.preview.path === e.path && this.previewKey === key) return;
			this.previewKey = key;
			void this.preview.show(
				file,
				e.hit?.terms ?? [],
				e.hit?.offset,
				e.answer?.line ? { line: e.answer.line, question: this.inputEl.value } : undefined,
			);
		}, PREVIEW_REST_MS);
	}

	private act(a: PreviewAction, path: string): void {
		if (a === "link") {
			this.host.copyLink?.(path);
			return;
		}
		this.opened = true;
		// At the hit the preview shows, when it is the selected row's.
		const e = this.entries[this.selected];
		this.host.open(
			path,
			a === "split" ? "split" : "default",
			e?.type === "item" && e.path === path ? openAt(e) : undefined,
		);
		this.close();
	}

	/** Paint a list (called by the host, maybe several times per keystroke as tiers answer). */
	/** The entries as the host gave them (re-sorted without asking again). */
	private lastEntries: Entry[] = [];
	/** Answers (experiment): the list shown is the notes by the line that answers the question. */
	private answersShown = false;
	/** You moved the selection in this list (keys or the pointer): a later paint does not take it back. */
	private moved = false;
	/** The search (`listSeq`) last painted: a paint for the same one is not its first. */
	private paintedSeq = -1;
	/** Files whose other pages ⇥ shows under their row; a new search closes them. */
	private readonly morePages = new Set<string>();

	paint(entries: Entry[], status = ""): void {
		// An answer that arrives after Jet closed draws nothing (and loads no preview).
		if (!this.shown) return;
		// The rows change under the bar: it comes back on the next move.
		this.bar?.hide();
		this.explainPane?.refresh();
		this.lastEntries = entries;
		// The first header says where the search runs (inside the chip's scope, or everywhere while one
		// is suggested) and how many filters narrow it (an either-or chip of words alone is no filter).
		const n = this.filters.filter((f) => f.kind !== "either" || f.choices.some((c) => "filter" in c)).length;
		const where = this.chip
			? `in ${joinNames(
					this.where().map((s) => s.name),
					this.joinAll(),
				)}`
			: this.typing.suggest
				? "everywhere"
				: "";
		const note = [where, n ? `${n} filter${n === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") || undefined;
		// Sorting is for a search (text or filters), not the recents with nothing typed (an unfinished filter is not
		// searched for, so it lists the recents too).
		const searching = !nothingTyped(this.ranText, this.ranFilters);
		// By words and by meaning at once: grouped as you chose (each group in the order chosen).
		// Answers (experiment): one list, in the order of the lines that answer the question.
		const answers = entries.some((e) => e.type === "header" && e.answers);
		if (answers !== this.answersShown) {
			// The answers replace the lists: their first row is selected, unless you moved the selection.
			if (answers && !this.moved) this.selectedKey = null;
			this.answersShown = answers;
			this.drawBanner();
		}
		const searched = searchedOf(entries);
		const both = searching && this.meaningNow.mode === "both" && !answers;
		// Pins and lower ranks, when there are some: in every order, or in Best match only.
		const pins = searching ? this.host.pins : undefined;
		const view = (file: boolean) => pins?.view(file) ?? null;
		const ranked = !!pins && (!!view(false) || !!view(true));
		const grouped = ranked && !!pins?.rankedIn(this.sort);
		if (both)
			entries = layoutBoth(
				entries,
				this.host.meaning?.layout?.() ?? "groups",
				this.sort,
				this.expanded,
				grouped ? (xs) => inGroups(xs, view) : undefined,
				grouped ? (i) => view(!!i.file)?.group(i.path) === LOWER : undefined,
			);
		else if (searching && this.host.sortable !== false) entries = sortEntries(entries, this.sort);
		if (ranked) entries = rankRows(entries, view, grouped);
		const h = entries.findIndex((e) => e.type === "header" && !e.plain);
		const first = entries[h];
		if (note && first?.type === "header") entries = entries.map((e, i) => (i === h ? { ...first, note } : e));
		entries = withSearched(entries, searched);
		// The switch (words, meaning, both) on the first header, whenever meaning has a part or is offered.
		const sw = this.host.meaning?.available() && (this.meaningNow.on || this.meaningNow.offered);
		const hw = entries.findIndex((e) => e.type === "header");
		const fw = entries[hw];
		if (sw && fw?.type === "header")
			entries = entries.map((e, i) => (i === hw ? { ...fw, switch: this.meaningNow.mode } : e));
		// The sort control sits on the first header, once there is something to order.
		const hs = entries.findIndex((e) => e.type === "header" && !e.plain);
		const hh = entries[hs];
		if (
			searching &&
			this.host.sortable !== false &&
			hh?.type === "header" &&
			entries.filter((e) => e.type === "item").length > 1
		)
			entries = entries.map((e, i) =>
				i === hs ? { ...hh, sort: SORTS.find(([k]) => k === this.sort)?.[1] ?? "" } : e,
			);
		// A fix for an unknown key: what it would find, dimmed, under the results.
		if (this.fix && this.fixPreview.length)
			entries = [
				...entries,
				{
					type: "header",
					label: `With the fix — ${this.fix.key}: ${this.fix.value}`,
					count: this.fixPreview.length,
				},
				...this.fixPreview,
			];
		// A file's other pages, under its row, once ⇥ asked for them.
		if (this.morePages.size)
			entries = entries.flatMap((e) =>
				e.type === "item" && e.file && !e.file.sub && this.morePages.has(e.path)
					? [e, ...subRows(e as FileItem)]
					: [e],
			);
		// After a search's first paint, a file never lands above the selected row: it joins below it.
		const later = this.paintedSeq === this.listSeq;
		if (later) entries = keepBelowSelection(entries, this.entries, this.selectedKey);
		this.paintedSeq = this.listSeq;
		this.entries = entries;
		this.statusEl.setText(status);
		// The selected note stays selected if it is still listed; else the first row.
		let sel = this.selectedKey ? entries.findIndex((e) => keyOf(e) === this.selectedKey) : -1;
		if (sel < 0) sel = entries.findIndex(selectable);
		this.render();
		// Only under the Ranked lower line can a late file land above the selected row (it stays above the
		// line): the row, moved down, is kept in view.
		this.select(sel, later && underLowerLine(entries, sel));
	}

	/**
	 * The text changed: what it says about scopes, then its list. `final`: the text was set whole (a
	 * recent search, the prefill), so an explicit `in:name` at its end applies without a space after it.
	 */
	/** The sort menu, at the header's control. */
	private sortMenu(at: HTMLElement): void {
		this.bar?.hide();
		const m = new Menu();
		for (const [k, label] of SORTS)
			m.addItem((i) =>
				i
					.setTitle(label)
					.setChecked(k === this.sort)
					.onClick(() => this.setSort(k)),
			);
		const r = at.getBoundingClientRect();
		m.showAtPosition({ x: r.left, y: r.bottom + 4 });
	}

	private setSort(k: Sort): void {
		const was = this.sort;
		this.sort = k;
		// Filters with no text list a window of the notes they keep: ask again in the new order.
		if (!this.ranText.trim() && this.ranFilters.length) {
			this.refresh();
			return;
		}
		// Pins in Best match only keep other results in another order: ask again, the same row selected.
		if (!nothingTyped(this.ranText, this.ranFilters) && this.host.pins?.asksAgain(was, k)) {
			this.refresh(false, true);
			return;
		}
		this.paint(this.lastEntries, this.statusEl.textContent ?? "");
	}

	/** `keepSelection`: the same search in another order, so the selected row and the scroll stay. */
	private refresh(final = false, keepSelection = false): void {
		let raw = this.inputEl.value;
		// One scope left: no join to keep (the word went with the chip).
		if (this.where().length < 2) this.scopeJoin = null;
		// Filters first: finished ones become chips; unfinished ones are left out of the search.
		let pending: Found[] = [];
		/** Finished filters held as text for the or offer: searched as filters until ⇥ or the or goes. */
		let held: Found[] = [];
		this.orOffer = null;
		// The scopes in the text, read once per text: the or offer and the scope chips ask the same.
		let read: { text: string; typed: Typed | undefined } | null = null;
		const typedIn = (text: string): Typed | undefined =>
			(read?.text === text ? read : (read = { text, typed: this.host.scopes?.typed(text) })).typed;
		const fs = this.host.filters;
		if (fs) {
			// A recent search's chips, written `(a or b)`, are chips again.
			if (final) {
				const back = chipsIn(raw, (t) => fs.find(t));
				if (back.chips.length) {
					for (const c of back.chips) if (!this.filters.some((x) => sameFilter(x, c))) this.filters.push(c);
					raw = back.text;
					this.inputEl.value = raw;
				}
			}
			// Only a text with `or` as a word can make an offer: the others cost one test.
			const offerOf = (text: string, found: readonly Found[]): OrOffer | null => {
				if (!OR_WORD.test(text) || this.meaningState(text).mode !== "words") return null;
				const t = typedIn(text);
				// A leading `or` adds to the last chip, unless a scope's name follows it while a scope is on: that
				// joins the scopes. Two names joined by a word are the scopes' offer.
				const last = this.chip && t?.suggest?.join ? null : (this.filters.at(-1) ?? null);
				return findOr(text, found, last, t?.pair ? [t.pair.at, t.pair.to] : undefined);
			};
			const found = fs.find(raw);
			const offered = new Set(this.offerPieces(offerOf(raw, found)));
			const done = found.filter((f) => (f.complete || final) && !offered.has(`${f.from}:${f.to}`));
			let now = found;
			if (done.length) {
				for (const d of done)
					if (!this.filters.some((x) => sameFilter(x, d.filter))) this.filters.push(d.filter);
				// The space you typed after a chip stays, and so does the caret.
				const cut = cutPieces(raw, done, this.inputEl.selectionStart ?? raw.length);
				raw = cut.text;
				this.inputEl.value = raw;
				this.inputEl.setSelectionRange(cut.caret, cut.caret);
				now = fs.find(raw);
			}
			this.orOffer = offerOf(raw, now);
			const inOffer = new Set(this.offerPieces(this.orOffer));
			held = now.filter((f) => (f.complete || final) && inOffer.has(`${f.from}:${f.to}`));
			pending = now.filter((f) => !f.complete && !held.includes(f));
		}
		this.drawFilters();
		const fx = this.host.filters?.fix(raw) ?? null;
		this.fix = fx;
		this.fixPreview = fx
			? (this.host.filters?.preview(
					{ kind: "prop", key: fx.key, value: fx.value },
					this.whereArg(),
					this.filters,
				) ?? [])
			: [];
		this.typing = {};
		// A cleared box is a new search: Auto scopes you turned off apply again.
		if (!raw.trim() && !this.chip && !this.filters.length) this.suppressAuto.clear();
		if (this.host.scopes) {
			// With a chip on too: `@name`, an Auto name or a suggestion switch scopes (they were ignored).
			const t = typedIn(raw) ?? {};
			const current = this.chip;
			const on = this.where();
			const same = (v: ScopeView | undefined): boolean => !!v && on.some((x) => x.id === v.id);
			// The space you typed after the name stays, so the next word does not stick to the last one.
			const keep = (rest: string): string => (rest && /\s$/u.test(raw) && !/\s$/u.test(rest) ? `${rest} ` : rest);
			if (t.applied && (t.applied.complete || final)) {
				// After `and` or `or` (a recent search writes it so): added beside the scopes on, joined so.
				const join = current ? t.applied.join : undefined;
				if (join) this.scopeJoin = join;
				this.applyChip(
					t.applied.scope,
					keep(t.applied.text),
					[t.applied.scope, ...(t.applied.others ?? [])],
					join ? "add" : this.another(),
				);
				return;
			}
			// Auto: once a space follows the name, the scope applies without Tab. An or offer wins over a name.
			// A joining word before the name with no chip on: words, nothing applies.
			const joinWords = !!t.suggest?.join && !current;
			// Two names joined by a word wait for ⇥, even when one is on Auto.
			const pairing = !!t.pair;
			const auto = t.auto && !this.orOffer && !joinWords && !pairing ? (t.suggest?.scope ?? t.hint) : undefined;
			// The chip's own name is just a word (it is already applied).
			if (auto && !same(auto) && !this.suppressAuto.has(auto.id)) {
				const s = t.suggest;
				const spaced = s ? /\s/u.test(raw[s.at + s.name.length] ?? "") : /\s$/u.test(raw);
				if (spaced) {
					// Switching: ⌫ puts back the chips it replaced. Adding: ⌫ just removes it.
					const join = s?.join;
					const before =
						current && !join && this.another() === "switch"
							? { chip: current, kept: [...this.kept] }
							: null;
					if (join) this.scopeJoin = join;
					this.applyChip(auto, keep(s?.rest ?? ""), [auto], join ? "add" : this.another());
					this.autoUndo = true;
					this.autoPrev = before;
					this.autoName = s ? s.name : raw.trim();
					this.drawScope();
					this.footer(this.inputEl.value);
					return;
				}
			}
			// The chip's own name is just a word.
			if (!t.applied && !same(t.suggest?.scope) && !same(t.hint) && !this.orOffer && !joinWords) this.typing = t;
			// Two names joined by a word: offered together, the chip's own name among them too.
			else if (t.pair && !this.orOffer) this.typing = { pair: t.pair, ...(t.op ? { op: t.op } : {}) };
		}
		const shown = this.inputEl.value;
		const out = [...pending, ...held];
		const text = out.length ? withoutPieces(shown, out) : shown;
		this.meaningNow = this.meaningState(text);
		this.drawScope();
		const scope = this.whereArg();
		if (!keepSelection) {
			this.selectedKey = null;
			this.moved = false;
			this.morePages.clear();
			// A new list starts at its top: the selected first row is in view.
			this.listEl.scrollTop = 0;
			this.nth?.top();
		}
		const seq = ++this.listSeq;
		const filters = [
			...this.filters,
			...held.map((h) => h.filter).filter((f) => !this.filters.some((x) => sameFilter(x, f))),
		];
		this.ranText = text;
		this.ranScope = scope;
		this.ranFilters = filters;
		this.host.list(
			text,
			(entries, status) => {
				if (seq === this.listSeq) this.paint(entries, status);
			},
			scope,
			filters,
			this.host.meaning
				? { on: this.meaningNow.on, offered: this.meaningNow.offered, both: this.meaningNow.mode === "both" }
				: undefined,
			this.sort,
		);
		this.footer(shown);
		this.updateAC();
	}

	// ── Autocomplete and fix-it ────────────────────────────────────────

	private updateAC(): void {
		const f = this.host.filters;
		const v = this.inputEl.value;
		const caret = this.inputEl.selectionStart ?? v.length;
		this.tipNow(v, caret);
		const c = f ? f.complete(v, caret, this.whereArg(), this.filters) : null;
		const piece = c ? v.slice(c.from, c.to) : null;
		if (!c || piece === this.acClosedFor) {
			this.closeAC();
			return;
		}
		this.acClosedFor = null;
		const same = this.ac && this.ac.from === c.from && this.ac.items.length === c.items.length;
		if (!same) this.acIndex = 0;
		this.ac = c;
		this.drawAC();
		this.footer(v);
	}

	private closeAC(): void {
		const was = !!this.ac;
		this.ac = null;
		this.acEl?.remove();
		this.acEl = null;
		if (was) this.footer(this.inputEl.value);
	}

	private drawAC(): void {
		const c = this.ac;
		if (!c) return;
		this.acEl?.remove();
		const el = this.inputEl.parentElement?.createDiv({ cls: "jet-ac" });
		if (!el) return;
		this.acEl = el;
		// Under the piece, as the box is scrolled (a long search).
		el.style.left = `${Math.max(0, this.inputEl.offsetLeft + this.textWidth(this.inputEl.value.slice(0, c.from)) - this.inputEl.scrollLeft - 8)}px`;
		el.addEventListener("mousedown", (e) => e.preventDefault());
		const h = el.createDiv({ cls: "jet-ach" });
		h.createSpan({ text: c.where ? `${c.title} · in ${c.where}` : c.title });
		if (c.set !== undefined && c.total !== undefined)
			h.createSpan({ cls: "jet-acs", text: `${c.set.toLocaleString()} of ${c.total.toLocaleString()} set` });
		const max = Math.max(1, ...c.items.map((i) => i.count ?? 0));
		c.items.forEach((it, i) => {
			const r = el.createDiv({ cls: `jet-acr${i === this.acIndex ? " is-selected" : ""}` });
			r.createSpan({ cls: "jet-acl", text: it.label });
			if (it.count !== undefined) {
				r.createSpan({ cls: "jet-acn", text: it.count.toLocaleString() });
				const bar = r.createSpan({ cls: "jet-acb" });
				bar.createSpan({ cls: "jet-acbf" }).style.width = `${Math.round((100 * it.count) / max)}%`;
			}
			r.addEventListener("mousemove", () => {
				if (this.acIndex === i) return;
				this.acIndex = i;
				this.drawAC();
			});
			r.addEventListener("click", () => {
				this.acIndex = i;
				this.acceptAC();
			});
		});
		if (c.set !== undefined && c.total !== undefined && c.total > c.set)
			el.createDiv({ cls: "jet-acf", text: `Not set · ${(c.total - c.set).toLocaleString()}` });
		if (c.vault) el.createDiv({ cls: "jet-acv", text: c.vault });
	}

	private acceptAC(): void {
		const c = this.ac;
		const it = c?.items[this.acIndex];
		if (!c || !it) return;
		const v = this.inputEl.value;
		// The space after is dropped only when the insert brings its own (a key is not finished).
		const tail = v.slice(c.to);
		const next = v.slice(0, c.from) + it.insert + (/\s$/u.test(it.insert) ? tail.replace(/^\s+/u, "") : tail);
		this.closeAC();
		this.inputEl.value = next;
		const at = c.from + it.insert.length;
		this.inputEl.setSelectionRange(at, at);
		this.refresh();
		this.inputEl.focus();
	}

	/** ⇥ on a fix: the used key in place of the typed one, finished, so it becomes a chip. */
	private applyFix(): void {
		const f = this.fix;
		if (!f) return;
		const v = this.inputEl.value;
		const end = f.to - f.wrong.length + f.key.length;
		let next = v.slice(0, f.from) + f.key + v.slice(f.from + f.wrong.length);
		if (!/\s/u.test(next[end] ?? "")) next = `${next.slice(0, end)} ${next.slice(end)}`;
		this.inputEl.value = next;
		this.inputEl.setSelectionRange(next.length, next.length);
		this.refresh();
	}

	// ── Filters ────────────────────────────────────

	private chipsKey(): string {
		return JSON.stringify([this.where().map((s) => s.id), this.filters]);
	}

	private pinned(): boolean {
		return this.pinnedKey !== null && this.pinnedKey === this.chipsKey();
	}

	/** A chip in the empty state's scopes row: that scope; "All" lists every one. */
	private scopeChipClicked(el: HTMLElement): void {
		const row = this.entries.find((e) => e.type === "scopes");
		if (row?.type !== "scopes") return;
		if (el.hasClass("is-all")) {
			const all = this.host.filters?.scopes() ?? row.chips.map((c) => c.scope);
			const m = new Menu();
			for (const v of all) m.addItem((i) => i.setTitle(scopeListLabel(v)).onClick(() => this.applyChip(v, "")));
			const r = el.getBoundingClientRect();
			m.showAtPosition({ x: r.left, y: r.bottom + 4 });
			return;
		}
		const c = row.chips[Number(el.dataset.i)];
		if (c) this.applyChip(c.scope, this.inputEl.value);
		this.inputEl.focus();
	}

	private drawFilters(): void {
		this.fchipsEl.empty();
		const pinned = this.pinned();
		this.filters.forEach((f, i) => {
			const last = i === this.filters.length - 1;
			const c = this.fchipsEl.createSpan({
				cls: `jet-fchip${last && this.filterSel ? " is-selected" : ""}${pinned ? " is-pinned" : ""}`,
			});
			fillChip(c, f);
			const x = c.createSpan({ cls: "jet-chx", attr: { "aria-label": "Remove filter", role: "button" } });
			setIcon(x, "x");
			c.addEventListener("mousedown", (e) => e.preventDefault());
			x.addEventListener("click", () => {
				this.filters = this.filters.filter((y) => y !== f);
				this.filterSel = false;
				this.refresh();
			});
		});
		this.drawBar();
	}

	private addFilter(f: Filter): void {
		// A second Edited or Created window replaces the first: beside it, it would change nothing.
		if (f.kind === "edited" || f.kind === "created") this.filters = this.filters.filter((x) => x.kind !== f.kind);
		if (!this.filters.some((x) => sameFilter(x, f))) this.filters.push(f);
		this.filterSel = false;
		this.refresh();
		this.inputEl.focus();
	}

	/** Where the filter pieces of an or offer are in the text ("from:to"), so they stay text until ⇥. */
	private offerPieces(o: OrOffer | null): string[] {
		if (!o) return [];
		return [...o.groups, ...(o.extend ? [o.extend] : [])].flatMap((g) => g.pieces.map((p) => `${p.from}:${p.to}`));
	}

	/**
	 * ⇥ on an or offer: each group of the text becomes an either-or chip, and the words after a leading `or`
	 * join the last chip; the rest of the text stays.
	 */
	private makeChips(): void {
		const o = this.orOffer;
		if (!o) return;
		const raw = this.inputEl.value;
		const spans: OrGroup[] = [...(o.extend ? [o.extend] : []), ...o.groups];
		if (o.extend) {
			const last = this.filters.pop();
			if (last) {
				const before = last.kind === "either" ? last.choices : [{ filter: last }];
				this.filters.push({ kind: "either", choices: [...before, ...o.extend.choices] });
			}
		}
		for (const g of o.groups) {
			const chip: Filter = { kind: "either", choices: g.choices };
			if (!this.filters.some((x) => sameFilter(x, chip))) this.filters.push(chip);
		}
		const cut = cutPieces(
			raw,
			spans.map((g) => ({ filter: { kind: "title" }, from: g.from, to: g.to, complete: true })),
			this.inputEl.selectionStart ?? raw.length,
		);
		this.filterSel = false;
		// The space before the chip's words goes with them unless you typed one after them too.
		const rest = /\s$/u.test(raw) ? cut.text : cut.text.trimEnd();
		this.inputEl.value = rest.trim() ? rest : "";
		this.inputEl.setSelectionRange(this.inputEl.value.length, this.inputEl.value.length);
		this.refresh();
	}

	/** The or offer as the hint at the right of the box says it: the last group, and how many more. */
	private drawOrHint(el: HTMLElement): void {
		const o = this.orOffer;
		if (!o) return;
		const raw = this.inputEl.value;
		el.createEl("kbd", { text: this.lab("accept") });
		const t = el.createSpan();
		const said = (g: OrGroup, k: number): string => {
			const c = g.choices[k];
			const piece = c && "filter" in c ? g.pieces.find((p) => sameFilter(p.filter, c.filter)) : undefined;
			return piece ? raw.slice(piece.from, piece.to) : c ? choiceLabel(c) : "";
		};
		const names = (items: string[], join: string): void =>
			items.forEach((x, i) => {
				if (i) t.appendText(i === items.length - 1 ? ` ${join} ` : ", ");
				t.createEl("b", { text: x });
			});
		const last = o.groups.at(-1);
		const others = o.groups.length - 1 + (o.extend ? 1 : 0);
		const chip = this.filters.at(-1);
		if (last) {
			t.appendText("Either ");
			names(
				last.choices.map((_, k) => said(last, k)),
				"or",
			);
		} else if (o.extend && chip?.kind === "either") {
			const ext = o.extend;
			t.appendText("Add ");
			names(
				ext.choices.map((_, k) => said(ext, k)),
				"and",
			);
			t.appendText(ext.choices.length === 1 ? " as another choice" : " as other choices");
		} else if (o.extend && chip) {
			const ext = o.extend;
			t.appendText("Either ");
			names([choiceLabel({ filter: chip }), ...ext.choices.map((_, k) => said(ext, k))], "or");
		}
		if (last && others > 0) t.appendText(` (+${others})`);
	}

	/** A tint over each `or` of the offer: the text does not move. */
	private placeTints(): void {
		const o = this.orOffer;
		// The joining word of a scope offer is tinted too.
		const op = this.scopeOp();
		const at = [...(o?.tints ?? []), ...(op ? [op] : [])];
		const raw = this.inputEl.value;
		at.forEach(([from, to], i) => {
			let el = this.tintEls[i];
			if (!el) {
				el = (this.inputEl.parentElement ?? this.contentEl).createSpan({ cls: "jet-tint" });
				this.tintEls[i] = el;
			}
			el.removeClass("is-hidden");
			const left = this.inputEl.offsetLeft + this.textWidth(raw.slice(0, from)) - this.inputEl.scrollLeft;
			el.style.left = `${left - 3}px`;
			el.style.width = `${this.textWidth(raw.slice(from, to)) + 6}px`;
		});
		for (let i = at.length; i < this.tintEls.length; i++) this.tintEls[i]?.addClass("is-hidden");
	}

	/** Where the word joining scopes is in the text, while one is offered (it is tinted, as an operator). */
	private scopeOp(): [number, number] | null {
		const t = this.typing;
		return t.op && ((this.chip && t.suggest?.join) || t.pair) ? t.op : null;
	}

	/** ⌘F or the filter icon: the bar (Title only, In, Type, Tags, Edited, + Filter, Clear). */
	private toggleBar(): void {
		this.barEl.toggleClass("is-hidden", !this.barEl.hasClass("is-hidden"));
		this.modalEl.toggleClass("has-fbar", !this.barEl.hasClass("is-hidden"));
		this.drawBar();
		this.inputEl.focus();
	}

	private drawBar(): void {
		const f = this.host.filters;
		const bar = this.barEl;
		if (!f || bar.hasClass("is-hidden")) return;
		bar.empty();
		const button = (label: string, icon: string, on: boolean, click: (el: HTMLElement) => void): void => {
			const b = bar.createSpan({ cls: `jet-fb${on ? " is-on" : ""}`, attr: { role: "button" } });
			setIcon(b.createSpan({ cls: "jet-fbi" }), icon);
			b.appendText(label);
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", () => click(b));
		};
		const menu = (el: HTMLElement, items: Array<[string, () => void]>): void => {
			const m = new Menu();
			if (!items.length) m.addItem((i) => i.setTitle("Nothing to pick here"));
			for (const [title, run] of items) m.addItem((i) => i.setTitle(title).onClick(run));
			const r = el.getBoundingClientRect();
			m.showAtPosition({ x: r.left, y: r.bottom + 4 });
		};
		const scope = this.whereArg();
		const title = this.filters.some((x) => x.kind === "title");
		button("Title only", "type", title, () =>
			title
				? ((this.filters = this.filters.filter((x) => x.kind !== "title")), this.refresh())
				: this.addFilter({ kind: "title" }),
		);
		const inLabel = this.chip
			? `In: ${joinNames(
					this.where().map((s) => s.name),
					this.joinAll(),
				)}`
			: "In";
		button(inLabel, "scan-search", !!this.chip, (el) =>
			menu(
				el,
				f
					.scopes()
					.map((v) => [
						`${v.name}${v.kind ? ` · ${v.kind}` : ""} · ${v.members}`,
						() => this.applyChip(v, this.inputEl.value),
					]),
			),
		);
		if (f.keys().some(([k]) => k.toLowerCase() === "type"))
			button(
				"Type",
				"shapes",
				this.filters.some((x) => x.kind === "prop" && x.key.toLowerCase() === "type"),
				(el) =>
					menu(
						el,
						f
							.values("type", scope, this.filters)
							.map(([v, n]) => [
								`${v} · ${n}`,
								() => this.addFilter({ kind: "prop", key: "type", value: v }),
							]),
					),
			);
		button(
			"Tags",
			"hash",
			this.filters.some((x) => x.kind === "tag"),
			(el) =>
				menu(
					el,
					f
						.tags(scope, this.filters)
						.map(([t, n]) => [`${t} · ${n}`, () => this.addFilter({ kind: "tag", tag: t })]),
				),
		);
		button(
			"Edited",
			"calendar",
			this.filters.some((x) => x.kind === "edited"),
			(el) =>
				menu(
					el,
					(
						[
							["Today", 1],
							["Past 7 days", 7],
							["Past 30 days", 30],
							["Past 90 days", 90],
						] as Array<[string, number]>
					).map(([t, days]) => [t, () => this.addFilter({ kind: "edited", days })]),
				),
		);
		// Kind: every file, one kind, or notes (with Files on).
		const fx = this.host.files;
		if (fx)
			button(
				"Kind",
				"files",
				this.filters.some((x) => x.kind === "kind"),
				(el) => {
					const m = new Menu();
					// Lit while its menu is open.
					el.addClass("is-on");
					(m as Menu & { onHide?: (f: () => void) => void }).onHide?.(() => this.drawBar());
					const all = fx.kinds();
					const on = this.filters.find((x) => x.kind === "kind");
					all.forEach((k, i) => {
						// Files first, then each kind, then notes: a line between.
						if (i === 1 || (k.want === "note" && i > 0)) m.addSeparator();
						m.addItem((it) =>
							it
								.setTitle(`${k.label} · ${k.count.toLocaleString()}`)
								.setChecked(on?.kind === "kind" && on.value === k.want)
								.onClick(() => {
									this.filters = this.filters.filter((x) => x.kind !== "kind");
									this.addFilter({ kind: "kind", value: k.want });
								}),
						);
					});
					const r = el.getBoundingClientRect();
					m.showAtPosition({ x: r.left, y: r.bottom + 4 });
				},
			);
		button("Filter", "plus", false, (el) =>
			menu(
				el,
				f.keys().map(([k, n]) => [
					`${k} · ${n}`,
					() => {
						const v = this.inputEl.value;
						this.inputEl.value = `${v ? `${v} ` : ""}${k}:`;
						this.inputEl.focus();
						this.refresh();
					},
				]),
			),
		);
		bar.createSpan({ cls: "jet-sp" });
		if (this.filters.length || this.chip)
			button("Clear", "x", false, () => {
				this.filters = [];
				this.filterSel = false;
				this.chip = null;
				this.kept = [];
				this.choices = [];
				this.refresh();
			});
	}

	// ── Scopes ─────────────────────────────────────

	/** Every scope the search covers, first added first (none: everywhere). */
	private where(): ScopeView[] {
		return this.chip ? [...this.kept, this.chip] : [];
	}

	/** The same, as the host takes it: one id, or several (in all of them, or in any). */
	private whereArg(): Where | undefined {
		const w = this.where();
		if (w.length < 2) return w[0]?.id;
		const ids = w.map((s) => s.id);
		return this.joinAll() ? { all: ids } : ids;
	}

	/** Several scopes keep only the notes in all of them: `and` typed or chosen, else your setting. */
	private joinAll(): boolean {
		return this.scopeJoin ? this.scopeJoin === "and" : this.host.scopes?.join?.() === "all";
	}

	/** Several scopes joined by "and" with no note in all of them (the list says so). */
	private joinEmpty(): boolean {
		return this.entries.some((e) => e.type === "join-empty");
	}

	/**
	 * ⇥ on two names joined by a word: both become chips, after the scopes on (one already on stays where it
	 * is), and every scope joins by the word. A joining word before them, with a scope on, is used up too.
	 */
	private applyPair(p: NonNullable<Typed["pair"]>): void {
		const on = this.where();
		const all = this.withPair(p);
		const chip = all.at(-1) ?? p.second;
		if (chip.id !== this.chip?.id) this.choices = [chip];
		this.kept = all.slice(0, -1);
		this.chip = chip;
		this.scopeJoin = p.join;
		const rest = on.length && p.lead ? p.rest.replace(/^(?:and|or)(?:\s+|$)/iu, "") : p.rest;
		this.widened = null;
		this.autoUndo = false;
		this.autoPrev = null;
		this.chipSelected = false;
		this.hideCard();
		this.inputEl.value = rest;
		this.inputEl.setSelectionRange(rest.length, rest.length);
		this.refresh();
	}

	/**
	 * The scopes on, then the pair's names not yet on. A name is on when a scope of that name is (the one you
	 * chose of two that share it).
	 */
	private withPair(p: NonNullable<Typed["pair"]>): ScopeView[] {
		const all = this.where();
		for (const s of [p.first, p.second]) if (!all.some((x) => x.id === s.id || x.name === s.name)) all.push(s);
		return all;
	}

	/** Another scope while one is on: your setting, Add it by default; a recent search adds each it names. */
	private another(): "add" | "switch" {
		return this.restoring ? "add" : (this.host.scopes?.another?.() ?? "add");
	}

	/**
	 * Tab, `in:name` or a recent search: the scope becomes the chip; the box keeps the rest. With a chip
	 * on, `add` keeps it beside the new one, `switch` replaces every chip.
	 */
	private applyChip(
		scope: ScopeView,
		text: string,
		choices: ScopeView[] = [scope],
		how: "add" | "switch" = this.another(),
	): void {
		const cur = this.chip;
		// A scope already on stays where it is (the first one is where ⇧↵ creates): only its name is used up.
		const on = cur && how === "add" && this.kept.some((s) => s.id === scope.id);
		if (on) scope = cur;
		else if (cur && how === "add" && cur.id !== scope.id) this.kept = [...this.kept, cur];
		else if (how === "switch") this.kept = [];
		if (on) choices = this.choices;
		this.chip = scope;
		this.choices = choices;
		this.widened = null;
		this.autoUndo = false;
		this.autoPrev = null;
		this.chipSelected = false;
		this.hideCard();
		this.inputEl.value = text;
		this.inputEl.setSelectionRange(text.length, text.length);
		// A recent search names its scopes one after the other: each applies as typed whole.
		this.refresh(this.restoring);
	}

	/** × on a chip added before the last one: the search no longer covers it; the text stays. */
	private removeKept(id: string): void {
		this.kept = this.kept.filter((s) => s.id !== id);
		this.suppressAuto.add(id);
		this.refresh();
	}

	/**
	 * × keeps the text; the second ⌫ puts the name back in front of it, as you typed it. The chip added
	 * before it, if any, becomes the last one.
	 */
	private removeChip(nameBack: boolean, typedName?: string): void {
		const chip = this.chip;
		if (!chip) return;
		const back = this.kept.pop() ?? null;
		this.chip = back;
		this.choices = back ? [back] : [];
		this.autoUndo = false;
		this.autoPrev = null;
		this.chipSelected = false;
		this.hideCard();
		// Removed on purpose: its name, if Auto, must not re-apply it at once (for this search).
		this.suppressAuto.add(chip.id);
		this.autoName = null;
		if (nameBack) {
			const name = typedName ?? chip.name;
			this.inputEl.value = `${name} ${this.inputEl.value}`;
			this.inputEl.setSelectionRange(name.length + 1, name.length + 1);
		}
		this.refresh();
	}

	/** ⇥ again, or ⇧⇥: the next (or previous) scope of the chip's name. */
	private cycle(step: number): void {
		const n = this.choices.length;
		const i = this.chip ? this.choices.findIndex((c) => c.id === this.chip?.id) : -1;
		const next = this.choices[(i + step + n) % n];
		if (!next || i < 0) return;
		this.chip = next;
		this.kept = this.kept.filter((s) => s.id !== next.id);
		this.refresh();
	}

	/**
	 * ⇧⇧ while open: with a chip, drop it and search the same text everywhere; after
	 * that, put it back. False when there is nothing to widen (⇧⇧ then does what it always does).
	 */
	widen(): boolean {
		if (this.chip) {
			this.widened = { chip: this.chip, choices: this.choices, kept: this.kept };
			this.chip = null;
			this.kept = [];
			this.choices = [];
			this.chipSelected = false;
			this.autoUndo = false;
			this.hideCard();
			this.refresh();
			return true;
		}
		const w = this.widened;
		if (!w) return false;
		this.widened = null;
		this.chip = w.chip;
		this.kept = w.kept;
		this.choices = w.choices;
		this.refresh();
		return true;
	}

	/**
	 * By meaning or by words: ⌘J's choice for this search, else a question goes by meaning when
	 * questions use it by themselves; a question searched by words is offered meaning.
	 */
	private meaningState(text: string): MeaningNow {
		const m = this.host.meaning;
		if (!text.trim()) this.meaningPick = null;
		if (!m?.available() || !text.trim()) return { on: false, mode: "words", offered: false, auto: null };
		const question = isQuestion(text);
		// Long searches go by meaning too, when you opted in; a long question is still a question.
		const long = !question && m.long?.() === true && isLongSearch(text);
		const asked = m.questions();
		// A question shows what you chose (both, by default); a long search, opted in, at least meaning.
		const own: MeaningMode = question ? asked : long ? (asked === "both" ? "both" : "meaning") : "words";
		const auto = this.meaningPick !== null || own === "words" ? null : question ? "question" : "long";
		const mode = this.meaningPick ?? own;
		return { on: mode !== "words", mode, offered: mode === "words" && (question || long), auto };
	}

	/** ⌘J: the next kind of results for this search, words → meaning → both → words. */
	private toggleMeaning(): void {
		const next: Record<MeaningMode, MeaningMode> = { words: "meaning", meaning: "both", both: "words" };
		this.setMeaningMode(next[this.meaningNow.mode]);
	}

	/** The Files line's switch, ⌘L or ⌘K: files in their own block or in one list, for this window. */
	private setFilesLayout(l: FilesLayout): void {
		const fx = this.host.files;
		if (!fx || fx.layout() === l) return;
		fx.setLayout(l);
		this.refresh();
	}

	private toggleFilesLayout(): void {
		const fx = this.host.files;
		if (fx) this.setFilesLayout(fx.layout() === "list" ? "block" : "list");
	}

	/** ⌘⇧↓: the first file (their own block), or the next file after the selection (one list). */
	private jumpToFiles(): void {
		this.bar?.hide();
		const isFile = (e: Entry | undefined): boolean => e?.type === "item" && !!e.file && !e.file.sub;
		const n = this.entries.length;
		if (!this.entries.some(isFile)) return;
		let i = this.host.files?.layout() === "list" ? this.selected : -1;
		for (let k = 0; k < n; k++) {
			i = (i + 1 + n) % n;
			if (isFile(this.entries[i])) {
				this.moved = true;
				this.select(i);
				return;
			}
		}
	}

	/** ⇥ on a file with other pages holding the words: they show under its row, or hide. */
	private toggleMorePages(): boolean {
		const e = this.entries[this.selected];
		if (e?.type !== "item" || !e.file) return false;
		const path = e.path;
		if (this.morePages.has(path)) this.morePages.delete(path);
		else if (subRows(e as FileItem).length) this.morePages.add(path);
		else return false;
		// The file's own row stays selected; its pages come into view under it.
		this.selectedKey = rowKey({ ...e, file: { ...e.file, sub: false } });
		this.paint(this.lastEntries, this.statusEl.textContent ?? "");
		const last = this.entries.findLastIndex((x) => x.type === "item" && x.path === path);
		this.pool[last]?.scrollIntoView({ block: "nearest" });
		this.pool[this.selected]?.scrollIntoView({ block: "nearest" });
		return true;
	}

	/** The header's switch, or ⌘J: this search by words, by meaning or both. */
	private setMeaningMode(mode: MeaningMode): void {
		if (!this.host.meaning?.available() || !this.inputEl.value.trim()) return;
		this.meaningPick = mode;
		this.refresh();
	}

	/** Empty box, no scope, no filters: a new search. */
	private clearAll(): void {
		this.inputEl.value = "";
		// Nothing left selected: the next Esc closes the empty search.
		this.chipSelected = false;
		this.filterSel = false;
		this.widened = null;
		this.chip = null;
		this.kept = [];
		this.choices = [];
		this.filters = [];
		this.refresh();
	}

	private drawScope(): void {
		const chip = this.chip;
		this.clearEl?.toggleClass("is-hidden", !chip && !this.inputEl.value && !this.filters.length);
		this.chipEl.toggleClass("is-hidden", !chip);
		this.chipEl.toggleClass("is-selected", !!chip && this.chipSelected);
		this.chipEl.toggleClass("is-pinned", !!chip && this.pinned());
		this.chipLabel.setText(
			chip ? (this.choices.length > 1 && chip.kind ? `${chip.name} · ${chip.kind}` : chip.name) : "",
		);
		this.drawKept();
		const names = this.where().map((s) => s.name);
		this.inputEl.placeholder = chip ? `Search in ${joinNames(names, this.joinAll())}…` : this.host.placeholder;
		const hint = !chip ? this.typing.hint : undefined;
		this.ihintEl.toggleClass("is-hidden", !hint && !this.orOffer);
		this.ihintEl.empty();
		if (this.orOffer) this.drawOrHint(this.ihintEl);
		else if (hint) {
			this.ihintEl.createEl("kbd", { text: this.lab("accept") });
			this.ihintEl.appendText(`Search in ${hint.name}`);
		}
		this.drawBanner();
		this.placeGhost();
		if (!chip) this.hideCard();
	}

	/** The chips added before the last one: each with its ×. */
	private drawKept(): void {
		const el = this.keptEl;
		el.empty();
		const pinned = this.pinned();
		for (const s of this.chip ? this.kept : []) {
			if (s !== this.kept[0] && this.scopeJoin) el.createSpan({ cls: "jet-join", text: this.scopeJoin });
			const c = el.createSpan({ cls: `jet-chip is-kept${pinned ? " is-pinned" : ""}` });
			c.createSpan({ cls: "jet-chl", text: s.name });
			const x = c.createSpan({ cls: "jet-chx", attr: { "aria-label": `Remove ${s.name}`, role: "button" } });
			setIcon(x, "x");
			c.addEventListener("mousedown", (e) => e.preventDefault());
			x.addEventListener("click", (e) => {
				e.stopPropagation();
				this.removeKept(s.id);
			});
		}
		// The word before the last chip, when one was typed.
		if (this.chip && this.kept.length && this.scopeJoin) el.createSpan({ cls: "jet-join", text: this.scopeJoin });
	}

	/** The banner above the rows: widened, Auto's undo, the scopes of one name, or the suggestion. */
	private drawBanner(): void {
		// Above the rows: they may move, so the number keys count them again.
		this.nth?.later();
		const b = this.bannerEl;
		const chip = this.chip;
		const s = this.typing.suggest;
		const keys = (pairs: Array<[string, string]>): void => {
			const k = b.createSpan({ cls: "jet-bk" });
			for (const [key, label] of pairs) {
				k.createEl("kbd", { text: key });
				k.appendText(label);
			}
		};
		const head = (icon: string): HTMLElement => {
			setIcon(b.createSpan({ cls: "jet-bic" }), icon);
			return b.createSpan({ cls: "jet-bt" });
		};
		const pills = (all: ScopeView[], active: string | null): void => {
			const row = b.createDiv({ cls: "jet-pills" });
			for (const v of all)
				row.createSpan({
					cls: `jet-pill${v.id === active ? " is-active" : ""}`,
					text: `${v.name} · ${v.kind || "Scope"} · ${v.members.toLocaleString()}`,
				});
		};
		const notes = (n: number): string => `${n.toLocaleString()} note${n === 1 ? "" : "s"}`;
		/** Scope names in bold, the last two joined by the word, the others by commas. */
		const bold = (t: HTMLElement, xs: string[], join: string): void =>
			xs.forEach((x, i) => {
				if (i) t.appendText(i === xs.length - 1 ? ` ${join} ` : ", ");
				t.createEl("b", { text: x });
			});
		/** How many notes are in all of the scopes. */
		const together = (t: HTMLElement, ids: string[]): void => {
			const n = this.host.scopes?.together?.(ids);
			if (n !== undefined) t.appendText(` · ${notes(n)}`);
		};
		b.empty();
		b.removeClass("is-multi");
		if (!chip && this.widened) {
			const t = head("globe");
			t.appendText("Searching everywhere · was in ");
			t.createEl("b", { text: this.widened.chip.name });
			if (this.tap) keys([[this.tap, "Back"]]);
		} else if (chip && this.autoUndo) {
			const t = head("undo-2");
			t.appendText("Scoped to ");
			t.createEl("b", { text: chip.name });
			t.appendText(" · Auto");
			keys([["⌫", "Undo"]]);
		} else if (this.typing.pair) {
			// Two names joined by a word: both, after the scopes on (if any), every scope joined by the word.
			const p = this.typing.pair;
			const all = this.withPair(p);
			const added = all.length - this.where().length;
			const t = head("plus");
			if (all.length > 2) t.appendText(p.join === "and" ? "Notes in all of " : "Notes in any of ");
			else t.appendText(p.join === "and" ? "Notes in both " : "Notes in ");
			bold(
				t,
				all.map((x) => x.name),
				p.join,
			);
			if (p.join === "and")
				together(
					t,
					all.map((x) => x.id),
				);
			// Both already on: ⇥ only joins them by the word.
			keys([[this.lab("accept"), added === 2 ? "Add both" : added ? "Add" : "Join"]]);
		} else if (chip && s && !s.others.length && s.join) {
			// A joining word before the name: the scopes on and this one, in all of them or in any.
			const names = [...this.where().map((x) => x.name), s.scope.name];
			const ids = [...this.where().map((x) => x.id), s.scope.id];
			const t = head("plus");
			if (s.join === "and") {
				t.appendText(names.length === 2 ? "Notes in both " : "Notes in all of ");
				bold(t, names, "and");
				together(t, ids);
			} else if (names.length === 2) {
				t.appendText("Add ");
				t.createEl("b", { text: s.scope.name });
				t.appendText(" (notes in either)");
			} else {
				t.appendText("Notes in any of ");
				bold(t, names, "or");
			}
			keys([
				[this.lab("accept"), "Add"],
				[this.lab("back"), `Only ${s.scope.name}`],
			]);
		} else if (chip && s && !s.others.length && this.another() === "add") {
			// A scope named in the text while one is on: ⇥ adds it, ⇧⇥ searches it alone.
			const t = head("plus");
			t.appendText("Add ");
			t.createEl("b", { text: s.scope.name });
			t.appendText(" to this search");
			keys([
				[this.lab("accept"), "Add"],
				[this.lab("back"), `Only ${s.scope.name}`],
			]);
		} else if (chip && s && !s.others.length) {
			// Switch to it (your setting): ⇥ switches, ⇧⇥ adds it instead.
			const t = head("scan-search");
			t.appendText("Search in ");
			t.createEl("b", { text: s.scope.name });
			t.appendText(
				` instead of ${joinNames(
					this.where().map((x) => x.name),
					this.joinAll(),
				)} for “${s.rest}” · ${notes(s.scope.members)}`,
			);
			keys([
				[this.lab("accept"), "Switch"],
				[this.lab("back"), "Add it"],
			]);
		} else if (chip && this.choices.length > 1) {
			b.addClass("is-multi");
			head("scan-search").appendText(
				`${this.choices.length} scopes are named “${chip.name}”`.replace(/^2 /, "Two "),
			);
			keys([
				[this.lab("accept"), "next"],
				[this.lab("back"), "back"],
			]);
			pills(this.choices, chip.id);
		} else if (s && s.others.length) {
			b.addClass("is-multi");
			const all = [s.scope, ...s.others];
			head("scan-search").appendText(`${all.length} scopes are named “${s.scope.name}”`.replace(/^2 /, "Two "));
			keys([["⇥", "Tab"]]);
			pills(all, null);
		} else if (s) {
			const t = head("scan-search");
			t.appendText("Search in ");
			t.createEl("b", { text: s.scope.name });
			if (chip) t.appendText(` instead of ${chip.name}`);
			t.appendText(` for “${s.rest}” · ${notes(s.scope.members)}`);
			keys([["⇥", "Tab"]]);
		} else if (this.meaningNow.auto && !chip) {
			// A question (or a long search, opted in) went beyond words by itself: say so, once per search.
			const long = this.meaningNow.auto === "long";
			head("sparkles").appendText(
				this.answersShown
					? "A question: notes by the line that answers it"
					: this.meaningNow.mode === "both"
						? long
							? "A long search: by words and by meaning"
							: "A question: by words and by meaning"
						: long
							? "A long search, so by meaning: notes about what you wrote, even in other words"
							: "A question, so by meaning: notes about what you asked, even in other words",
			);
			keys([[this.lab("meaning"), "Words · Meaning · Both"]]);
		} else if (this.fix) {
			const t = head("lightbulb");
			t.appendText("Did you mean ");
			t.createEl("code", { text: `${this.fix.key}:` });
			t.appendText(`? · on ${notes(this.fix.notes)}`);
			keys([[this.lab("accept"), "Fix"]]);
		} else {
			b.remove();
			return;
		}
		if (b.parentElement !== this.listEl) this.listEl.prepend(b);
	}

	/** A dashed box around the typed name; the text itself does not move. */
	private placeGhost(): void {
		this.placeTints();
		const f = this.fix;
		this.fixEl.toggleClass("is-hidden", !f);
		if (f) {
			const raw = this.inputEl.value;
			const left = this.inputEl.offsetLeft + this.textWidth(raw.slice(0, f.from)) - this.inputEl.scrollLeft;
			this.fixEl.style.left = `${left}px`;
			this.fixEl.style.width = `${this.textWidth(f.wrong)}px`;
		}
		const s = this.typing.suggest;
		this.ghostEl.toggleClass("is-hidden", !s);
		if (!s) return;
		const raw = this.inputEl.value;
		const left = this.inputEl.offsetLeft + this.textWidth(raw.slice(0, s.at)) - this.inputEl.scrollLeft;
		this.ghostEl.style.left = `${left - 5}px`;
		this.ghostEl.style.width = `${this.textWidth(raw.slice(s.at, s.at + s.name.length)) + 10}px`;
	}

	private textWidth(text: string): number {
		if (this.measureCtx === undefined) {
			const canvas = this.contentEl.createEl("canvas");
			canvas.remove();
			this.measureCtx = canvas.getContext?.("2d") ?? null;
		}
		const ctx = this.measureCtx;
		if (!ctx) return text.length * 9;
		const cs = this.inputEl.win.getComputedStyle(this.inputEl);
		ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
		return ctx.measureText(text).width;
	}

	/**
	 * The open tabs changed while the window is open (the layout, or the tab you are in): the rows' marks,
	 * the ↵ hint and, with the ⌘K panel open, its first action follow them.
	 */
	private tabsChanged(): void {
		const tabs = this.tabs;
		if (!tabs) return;
		this.entries.forEach((e, i) => {
			const el = this.pool[i];
			if (el && e.type === "item") this.markRow(el, e);
		});
		const a = this.actPanel;
		if (!a) {
			this.footer(this.inputEl.value);
			return;
		}
		// The panel's first action reads as ↵ does: asked again only when that flips.
		const switchTab = tabs.switches(a.path);
		if (switchTab === a.switchTab) return;
		a.switchTab = switchTab;
		const now = this.host.actions?.(a.path, switchTab).find((x) => x.id === "open");
		if (!now) return;
		const picked = a.shown[a.i]?.id;
		a.all = a.all.map((x) => (x.id === "open" ? now : x));
		// Filtered again by what is typed (the new label may match it or not), the same action kept selected.
		this.filterActions(picked);
	}

	private hintState(): HintState {
		const st = this.scopeHints();
		const e = this.entries[this.selected];
		if (e?.type === "item" && this.tabs?.switches(e.path)) st.switchTab = true;
		if (e?.type === "item" && e.file) {
			st.file = true;
			if (e.file.sub || subRows(e as FileItem).length) st.morePages = true;
		}
		// The jump key and the switch, while the Files line is there (files only has none).
		if (this.entries.some((x) => x.type === "files") && this.entries.some((x) => x.type === "item" && !!x.file))
			st.files = this.host.files?.layout() ?? "block";
		return st;
	}

	private scopeHints(): HintState {
		const c = this.chip;
		if (c) {
			const st: HintState = { chip: c.name };
			if (this.chipSelected) st.selected = true;
			if (this.autoUndo) st.auto = true;
			if (this.choices.length > 1) st.more = true;
			if (this.kept[0]) st.create = this.kept[0].name;
			return st;
		}
		if (this.widened) return { widened: this.widened.chip.name };
		if (this.typing.suggest) return { suggest: this.typing.suggest.scope.name };
		if (this.typing.hint) return { hint: this.typing.hint.name };
		return this.filters.length ? { filters: true } : {};
	}

	private cardSoon(open: boolean): void {
		if (this.cardTimer !== null) window.clearTimeout(this.cardTimer);
		this.cardTimer = window.setTimeout(
			() => {
				this.cardTimer = null;
				if (open) this.showCard();
				else this.hideCard();
			},
			open ? CARD_OPEN_MS : CARD_CLOSE_MS,
		);
	}

	/** The chip's rules with counts, under the chip. */
	private showCard(): void {
		const chip = this.chip;
		if (!chip || !this.host.scopes || this.cardEl) return;
		const c = this.host.scopes.card(chip.id);
		const card = this.chipEl.parentElement?.createDiv({ cls: "jet-card" });
		if (!card) return;
		this.cardEl = card;
		card.style.left = `${this.chipEl.offsetLeft}px`;
		card.addEventListener("mousedown", (e) => e.preventDefault());
		card.addEventListener("mouseenter", () => this.cardSoon(true));
		card.addEventListener("mouseleave", () => this.cardSoon(false));
		const h = card.createDiv({ cls: "jet-c1", text: c.name });
		h.createSpan({ text: ` · ${[c.kind, c.mode].filter(Boolean).join(" · ")}` });
		card.createDiv({ cls: "jet-cm", text: c.all ? "Notes matching all of" : "Notes matching any of" });
		for (const r of c.rules) {
			const row = card.createDiv({ cls: "jet-cr2" });
			setIcon(row.createSpan({ cls: "jet-ci" }), r.icon);
			row.createSpan({ text: r.text });
			row.createSpan({ cls: "jet-cn", text: r.count.toLocaleString() });
		}
		// Several scopes: what this search keeps of them, said as the header says it.
		const on = this.where();
		if (on.length > 1)
			card.createDiv({
				cls: "jet-cj",
				text: `This search: notes in ${joinNames(
					on.map((x) => x.name),
					this.joinAll(),
				)}`,
			});
		const f = card.createDiv({ cls: "jet-cf" });
		const aliases = c.aliases.length ? ` · aliases ${c.aliases.join(", ")}` : "";
		f.createSpan({ text: `${c.total.toLocaleString()} notes in all${aliases}` });
		const edit = f.createSpan({ cls: "jet-ce", attr: { role: "button" } });
		setIcon(edit, "settings");
		edit.appendText("Edit scope");
		edit.addEventListener("click", () => {
			this.host.scopes?.edit(chip.id);
			this.close();
		});
	}

	private hideCard(): void {
		this.cardEl?.remove();
		this.cardEl = null;
	}

	private footer(text: string): void {
		if (this.helpHasKeys()) {
			this.footerHelp();
			return;
		}
		if (this.explainPane?.shown && !this.ac && !this.actPanel) {
			this.footerExplain();
			return;
		}
		const hints: Array<[string, string, (() => void)?]> = this.ac
			? [
					["↑↓", "Choose value"],
					[this.lab("accept"), "Accept"],
					["Esc", "Close list"],
				]
			: this.fix && !this.typing.suggest
				? [
						[this.lab("accept"), `Fix to ${this.fix.key}:`],
						[this.lab("open"), this.hintState().switchTab ? "Switch to tab" : "Open"],
						["Esc", "Clear"],
					]
				: this.host.hints(text, this.hintState());
		// No note in all the scopes: ⌫ makes it notes in any of them, as the list says.
		if (this.joinEmpty())
			for (const h of hints)
				if (h[0] === "⌫") h[1] = this.where().length === 2 ? "Notes in either" : "Notes in any of them";
		// ⌘J, whenever meaning can answer.
		if (!this.ac && this.host.meaning?.available() && text.trim())
			hints.splice(Math.min(3, hints.length), 0, [
				this.lab("meaning"),
				{ words: "By meaning", meaning: "Both", both: "By words" }[this.meaningNow.mode],
			]);
		// ⌘⇧E, whenever there is a search to explain.
		if (!this.ac && this.host.explain && this.explainable())
			hints.splice(Math.min(4, hints.length), 0, [this.lab("explain"), "Explain"]);
		if (!this.ac) this.nth?.hint(hints, this.lab("open"));
		// ⌘⇧↵ right after ↵, before the number keys (the bar slides when it has no room), as ⌘↵ is: whichever
		// row is selected, so an answer that moves the selection draws the footer no more often than before.
		if (!this.ac && this.backgroundHint) {
			const open = this.lab("open");
			const at = hints.findIndex(([k]) => k === open);
			if (at >= 0) hints.splice(at + 1, 0, [this.lab("background"), "Background"]);
		}
		// Help, last: a click on it opens it too.
		if (!this.ac && this.host.help)
			hints.push([this.lab("help"), this.helpPane?.shown ? "Close help" : "Help", () => this.toggleHelp()]);
		// The same hints as already shown: nothing to draw again (and a bar that was slid stays where it is).
		const sig = hints.map((h) => `${h[0]}\u0000${h[1]}`).join("\u0001");
		if (sig === this.footSig) return;
		this.footSig = sig;
		this.showHints(hints, true);
	}

	/** Show these hints in the footer, with the settings button or without it. */
	private showHints(keys: ReadonlyArray<Hint>, settings: boolean): void {
		this.footEl.toggleClass("no-settings", !settings);
		this.hints.set(keys);
	}

	/** The footer's settings button and its popover, after the key hints (made once). */
	private settingsButton(): void {
		const render = this.host.renderSettings?.bind(this.host);
		if (!render) return;
		this.footEl.createSpan({ cls: "jet-fsep" });
		const btn = this.footEl.createSpan({
			cls: "jet-fbt",
			attr: { "aria-label": "Search settings", role: "button" },
		});
		setIcon(btn, "sliders-horizontal");
		btn.addEventListener("mousedown", (e) => e.preventDefault());
		btn.addEventListener("click", () => {
			const open = this.contentEl.querySelector(".jet-setp");
			if (open) {
				open.remove();
				btn.removeClass("is-on");
				return;
			}
			btn.addClass("is-on");
			render(this.contentEl.createDiv({ cls: "jet-setp" }));
		});
	}

	/** The keys the rows show (the suggestion cards, the scopes row, the meaning switch). */
	private get rowKeys(): RowKeys {
		return {
			open: this.lab("open"),
			create: this.lab("create"),
			accept: this.lab("accept"),
			meaning: this.lab("meaning"),
			sort: this.lab("sort"),
			explain: this.host.explain ? this.lab("explain") : "",
			jump: this.lab("jumpFiles"),
			layout: this.lab("filesLayout"),
		};
	}

	/** Text selected in the search box, or anywhere in the window (the preview): ⌘C copies it. */
	private textSelected(): boolean {
		const i = this.inputEl;
		if ((i.selectionStart ?? 0) !== (i.selectionEnd ?? 0)) return true;
		const sel = this.modalEl.win?.getSelection?.() ?? window.getSelection?.();
		return !!sel && !sel.isCollapsed && this.modalEl.contains(sel.anchorNode) && !!sel.toString();
	}

	private render(): void {
		const list = this.listEl;
		const tabs = this.tabs;
		const behind = this.behind;
		this.entries.forEach((e, i) => {
			let el = this.pool[i];
			if (!el) {
				el = list.createDiv();
				this.pool[i] = el;
			} else if (el.parentElement !== list) list.append(el);
			fillRow(el, e, i, this.rowKeys);
			// One lookup per row; a row filled anew has no mark to take away.
			if (e.type !== "item") return;
			if (behind.size && behind.has(e.path)) openedMark(el);
			else if (tabs) {
				const n = tabs.count(e.path);
				if (n) openMark(el, e, n);
			}
		});
		// Rows beyond this list are kept for reuse, detached.
		for (let i = this.entries.length; i < this.pool.length; i++) this.pool[i]?.remove();
		if (!this.entries.length) list.scrollTop = 0;
		// The Files line stays at the top as the list scrolls: a row scrolled to stops below it.
		list.toggleClass("has-strip", this.entries[0]?.type === "files");
		this.nth?.drawn();
	}

	private select(i: number, scroll = true): void {
		const prev = this.pool[this.selected];
		prev?.removeClass("is-selected");
		prev?.setAttr("aria-selected", "false");
		this.selected = i;
		const e = this.entries[i];
		const el = this.pool[i];
		if (!e || !el || !selectable(e)) {
			this.selectedKey = null;
			this.inputEl.removeAttribute("aria-activedescendant");
			// No note selected: the preview lets go of the last one.
			this.schedulePreview();
			this.explainSelect();
			return;
		}
		this.selectedKey = keyOf(e);
		this.schedulePreview();
		this.explainSelect();
		// A file's keys differ from a note's (open at page, more pages): the footer follows the row.
		if (!this.actPanel) this.footer(this.inputEl.value);
		el.addClass("is-selected");
		el.setAttr("aria-selected", "true");
		this.inputEl.setAttr("aria-activedescendant", el.id);
		if (scroll) el.scrollIntoView({ block: "nearest" });
	}

	private move(step: number): void {
		this.bar?.hide();
		const n = this.entries.length;
		if (!n) return;
		let i = this.selected;
		for (let k = 0; k < n; k++) {
			i = (i + step + n) % n;
			const e = this.entries[i];
			if (e && selectable(e)) {
				this.moved = true;
				this.select(i);
				return;
			}
		}
	}

	/** Open the selected row (or row `i`) as `how` says. */
	private choose(how: OpenHow, i = this.selected): void {
		const e = this.entries[i];
		if (!e) return;
		if (e.type === "search") {
			this.inputEl.value = e.query;
			this.restoring = true;
			try {
				this.refresh(true);
			} finally {
				this.restoring = false;
			}
			return;
		}
		if (e.type === "create") {
			if (!this.host.create) return;
			this.opened = true;
			this.host.create(e.text, this.where()[0]?.id);
			this.close();
			return;
		}
		if (e.type === "widen") {
			this.widen();
			return;
		}
		if (e.type === "more") {
			// The rest of the group, in place; the row that was "more" is now its next note.
			this.expanded.add(e.group);
			this.paint(this.lastEntries, this.statusEl.textContent ?? "");
			return;
		}
		if (e.type === "core") {
			this.opened = true;
			this.host.coreSearch?.(e.query);
			this.close();
			return;
		}
		if (e.type !== "item") return;
		this.opened = true;
		// A note found by its text opens at the hit, not at the top.
		this.host.open(e.path, how, openAt(e));
		this.close();
	}

	/**
	 * The selected result opened in the background, at its hit; Jet stays as it is (text, results, selection,
	 * scroll) for the next one. Its rows read ✓ Opened until Jet closes, and pressing again on one does
	 * nothing. One the host did not open (already open in a tab) stays as it was.
	 */
	private openBehind(path?: string): void {
		const sel = this.entries[this.selected];
		// From the ⌘K panel: its note, which a later answer may have moved off the selected row.
		const e =
			path === undefined || (sel?.type === "item" && sel.path === path)
				? sel
				: this.entries.find((x) => x.type === "item" && x.path === path);
		if (e?.type !== "item" || this.behind.has(e.path) || !this.host.background?.(e.path, openAt(e))) return;
		this.opened = true;
		this.behind.add(e.path);
		this.entries.forEach((x, i) => {
			const el = this.pool[i];
			if (el && x.type === "item" && x.path === e.path) this.markRow(el, x);
		});
	}

	/** A row's mark at the end of its second line: ✓ Opened (from this window), else Already open. */
	private markRow(el: HTMLElement, e: Extract<Entry, { type: "item" }>): void {
		if (this.behind.has(e.path)) openedMark(el);
		else openMark(el, e, this.tabs?.count(e.path) ?? 0);
	}

	private keys(): void {
		// Our Escape replaces the Modal's: it clears the text first, then closes.
		const scope = this.scope as unknown as { keys?: Array<{ key: string | null }>; unregister(h: unknown): void };
		const escapes = (scope.keys ?? []).filter((k) => k.key === "Escape");
		for (const k of escapes) scope.unregister(k);
		this.scope.register([], "Escape", (e) => {
			// An input method's Esc is its own.
			if (e.isComposing) return;
			if (this.actPanel) {
				this.closeActions();
				return false;
			}
			if (this.explainPane?.shown) {
				if (!this.explainPane.escape()) this.closeExplain();
				return false;
			}
			// Only help closes (the value list first, while the box has the keys).
			if (this.helpPane?.shown && (this.helpKeys || !this.ac)) {
				this.closeHelp();
				return false;
			}
			if (this.ac) {
				this.acClosedFor = this.inputEl.value.slice(this.ac.from, this.ac.to);
				this.closeAC();
				return false;
			}
			if (this.filterSel) {
				this.filterSel = false;
				this.drawFilters();
				return false;
			}
			if (this.chipSelected) {
				this.chipSelected = false;
				this.hideCard();
				this.drawScope();
				this.footer(this.inputEl.value);
			}
			// Results opened in the background: Esc closes, the search kept as it is (it is remembered).
			else if (this.behind.size) this.close();
			else if (this.inputEl.value || this.chip || this.filters.length) this.clearAll();
			else this.close();
			return false;
		});
		// Your keys: each action on the key you gave it, the default otherwise.
		const reg = (a: KeyAction, fn: (e: KeyboardEvent) => false | undefined | void): void => {
			const combo = this.k[a];
			// A tap of a modifier is read by the plugin's key watch (`tapped`), not the Scope.
			if (isTap(combo)) return;
			// On ⌘C (your default for Copy link), text you selected (in the box, the preview) is copied as usual.
			const copy = systemCopy(combo);
			this.scope.register(combo.mods, combo.key, (e) => (copy && this.textSelected() ? undefined : fn(e)));
		};
		// Tab accepts the suggestion, or the name alone with nothing typed yet.
		reg("back", (e) => {
			if (e.isComposing) return;
			if (this.explainPane?.shown && !this.ac) {
				this.explainPane.cycle(-1);
				return false;
			}
			// Two names joined by a word have one choice: ⇥'s.
			if (this.typing.pair) return false;
			// A scope offered while one is on: the other choice than ⇥'s.
			const s = this.typing.suggest;
			if (this.chip && s && !s.others.length) {
				// A joining word's offer: ⇧⇥ searches the new scope alone.
				this.applyChip(s.scope, s.rest, [s.scope], s.join || this.another() === "add" ? "switch" : "add");
				return false;
			}
			if (!this.chip || this.choices.length < 2) return;
			this.cycle(-1);
			return false;
		});
		reg("accept", (e) => {
			if (e.isComposing) return;
			if (this.ac) {
				this.acceptAC();
				return false;
			}
			if (this.explainPane?.shown) {
				this.explainPane.cycle(1);
				return false;
			}
			// `or` between terms: they become an either-or chip (before a scope's name or a fix).
			if (this.orOffer) {
				this.makeChips();
				return false;
			}
			// Two names joined by a word: both scopes, beside the ones on.
			if (this.typing.pair) {
				this.applyPair(this.typing.pair);
				return false;
			}
			if (this.fix && !this.typing.suggest) {
				this.applyFix();
				return false;
			}
			// A file with other pages that hold the words: ⇥ shows them under it (again: hides them).
			if (!this.typing.suggest && !this.typing.hint && this.toggleMorePages()) return false;
			if (this.chip && !this.typing.suggest && !this.typing.hint) {
				if (this.choices.length < 2) return;
				this.cycle(1);
				return false;
			}
			// Nothing typed: the open note's scope (the empty state's first chip).
			if (!this.inputEl.value.trim()) {
				const row = this.entries.find((x) => x.type === "scopes");
				const here = row?.type === "scopes" ? row.chips.find((c) => c.here) : undefined;
				if (here) {
					this.applyChip(here.scope, "");
					return false;
				}
			}
			const s = this.typing.suggest;
			if (s) {
				// After a joining word: added beside the scopes on, every scope joined so.
				if (s.join) this.scopeJoin = s.join;
				this.applyChip(s.scope, s.rest, [s.scope, ...s.others], s.join ? "add" : this.another());
				return false;
			}
			if (this.typing.hint) {
				this.applyChip(this.typing.hint, "", [this.typing.hint, ...(this.typing.hintOthers ?? [])]);
				return false;
			}
		});
		// ⌫ at the start selects the chip, then removes it; ← at the start opens its card.
		this.scope.register([], "Backspace", (e) => {
			// ⌫ goes to the box: the keys are its again.
			if (this.helpKeys) this.helpRelease();
			// In the ⌘K panel's box, ⌫ edits that box, not the search's chips.
			if (this.actPanel || e.isComposing || !this.atStart()) return;
			// No note in all the scopes: notes in any of them.
			if (this.joinEmpty()) {
				this.scopeJoin = "or";
				this.refresh();
				return false;
			}
			// The last chip first: filters, then the scope.
			if (this.filters.length) {
				if (!this.filterSel) {
					this.filterSel = true;
					this.chipSelected = false;
					this.drawFilters();
					return false;
				}
				// Removed, as a chip's × does (putting it back as text re-made a quoted one at once).
				this.filters.pop();
				this.filterSel = false;
				this.refresh();
				return false;
			}
			if (!this.chip) return;
			if (this.autoUndo) {
				// Back to the chip Auto replaced, if any, with the name as text.
				const prev = this.autoPrev;
				this.removeChip(true, this.autoName ?? undefined);
				if (prev) {
					this.chip = prev.chip;
					this.kept = prev.kept;
					this.choices = [prev.chip];
					this.refresh();
				}
				return false;
			}
			if (!this.chipSelected) {
				this.chipSelected = true;
				this.drawScope();
				this.footer(this.inputEl.value);
			} else this.removeChip(true);
			return false;
		});
		this.scope.register([], "ArrowLeft", (e) => {
			if (this.helpHasKeys()) {
				this.helpPane?.cycle(-1);
				return false;
			}
			if (this.actPanel || e.isComposing || !this.chip || !this.atStart()) return;
			this.chipSelected = true;
			this.drawScope();
			this.showCard();
			this.footer(this.inputEl.value);
			return false;
		});
		this.scope.register([], "ArrowDown", (e) => {
			if (e.isComposing || this.findingNote(e)) return;
			if (this.actPanel) {
				this.moveAction(1);
				return false;
			}
			if (this.helpKeys) {
				this.helpPane?.move(1);
				return false;
			}
			if (this.ac) {
				this.acIndex = (this.acIndex + 1) % this.ac.items.length;
				this.drawAC();
			} else this.move(1);
			return false;
		});
		this.scope.register([], "ArrowUp", (e) => {
			if (e.isComposing || this.findingNote(e)) return;
			if (this.actPanel) {
				this.moveAction(-1);
				return false;
			}
			if (this.helpKeys) {
				this.helpPane?.move(-1);
				return false;
			}
			if (this.ac) {
				this.acIndex = (this.acIndex - 1 + this.ac.items.length) % this.ac.items.length;
				this.drawAC();
			} else this.move(-1);
			return false;
		});
		this.scope.register(["Ctrl"], "n", () => {
			if (this.actPanel) this.moveAction(1);
			else this.move(1);
			return false;
		});
		this.scope.register(["Ctrl"], "p", () => {
			if (this.actPanel) this.moveAction(-1);
			else this.move(-1);
			return false;
		});
		// A page at a time.
		const page = (step: number): false => {
			const h = this.listEl.clientHeight;
			const rows = h > 0 ? Math.max(1, Math.floor(h / 44) - 1) : 8;
			for (let k = 0; k < rows; k++) this.move(step);
			return false;
		};
		this.scope.register([], "PageDown", () => page(1));
		this.scope.register([], "PageUp", () => page(-1));
		// While help has the keys: → the next tab, a digit a tab (1–4), not a character in the box.
		this.scope.register([], "ArrowRight", () => {
			if (!this.helpHasKeys()) return;
			this.helpPane?.cycle(1);
			return false;
		});
		for (const d of "0123456789")
			this.scope.register([], d, () => {
				if (!this.helpHasKeys()) return;
				this.helpPane?.goTo(Number(d));
				return false;
			});
		reg("open", (e) => {
			if (e.isComposing) return false;
			if (this.findingNote(e)) return;
			if (this.helpHasKeys() && plainEnter(e)) {
				this.helpPane?.tryRow();
				return false;
			}
			if (this.actPanel) this.runAction();
			else if (this.ac) this.acceptAC();
			else this.choose("default");
			return false;
		});
		// The number keys: the Nth result in view opens as ↵ opens it; in the ⌘K panel and a value list they
		// do nothing.
		this.nth?.register(this.scope, (n, e) => {
			if (this.findingNote(e)) return;
			if (e.isComposing || this.actPanel || this.ac) return false;
			const i = this.nth?.at(n) ?? -1;
			if (i >= 0) this.choose("default", i);
			return false;
		});
		// Open moved off ↵: ↵ still runs the ⌘K panel's action and takes a value from the list.
		if (this.k.open.key !== "Enter" || this.k.open.mods.length)
			this.scope.register([], "Enter", (e) => {
				if (e.isComposing) return false;
				if (this.helpHasKeys()) this.helpPane?.tryRow();
				else if (this.actPanel) this.runAction();
				else if (this.ac) this.acceptAC();
				else return;
				return false;
			});
		reg("openOther", () => {
			this.choose("other");
			return false;
		});
		reg("split", () => {
			this.choose("split");
			return false;
		});
		// ⌘⇧↓: the files (their block), or in one list the next file.
		reg("jumpFiles", () => {
			this.jumpToFiles();
			return false;
		});
		// ⌘L: files in their own block or in one list, for this window.
		reg("filesLayout", () => {
			if (!this.host.files) return;
			this.toggleFilesLayout();
			return false;
		});
		// ⌘J: by meaning or by words, for this search.
		reg("meaning", () => {
			this.toggleMeaning();
			return false;
		});
		// ⌘⇧S: the next order.
		reg("sort", () => {
			const i = SORTS.findIndex(([k]) => k === this.sort);
			this.setSort((SORTS[(i + 1) % SORTS.length] as [Sort, string])[0]);
			return false;
		});
		// ⌘K: the selected note's actions.
		reg("actions", () => {
			if (this.actPanel) this.closeActions();
			else this.openActions();
			return false;
		});
		// ⌘⇧L: copy the note's obsidian:// URL.
		reg("copyUrl", () => {
			const e = this.entries[this.selected];
			if (e?.type === "item") this.host.act?.("copy-url", e.path);
			return false;
		});
		// ⌘⌃C: the note's full path on disk.
		reg("copyPath", () => {
			const e = this.entries[this.selected];
			if (e?.type === "item") this.host.act?.("copy-path", e.path);
			return false;
		});
		reg("filters", () => {
			if (!this.host.filters) return;
			this.toggleBar();
			return false;
		});
		reg("nextHit", () => {
			this.preview.step(1);
			return false;
		});
		reg("prevHit", () => {
			this.preview.step(-1);
			return false;
		});
		this.scope.register(["Alt"], "ArrowDown", () => {
			this.preview.scroll(1);
			return false;
		});
		this.scope.register(["Alt"], "ArrowUp", () => {
			this.preview.scroll(-1);
			return false;
		});
		reg("explain", () => {
			this.toggleExplain();
			return false;
		});
		// Help's key, when it is a key (a tap is the plugin's: `tapped`).
		reg("help", () => {
			if (!this.host.help) return;
			this.toggleHelp();
			return false;
		});
		reg("preview", () => {
			this.host.setPreviewOn(!this.host.previewOn());
			// As the host has it now: a host with no preview (search in this note) stays without.
			const on = this.host.previewOn();
			this.modalEl.toggleClass("is-preview-off", !on);
			this.preview.path = null;
			if (on) this.schedulePreview();
			return false;
		});
		reg("copyLink", () => {
			const e = this.entries[this.selected];
			if (e?.type === "item") this.host.copyLink?.(e.path);
			return false;
		});
		reg("insertLink", () => {
			const e = this.entries[this.selected];
			if (e?.type !== "item" || !this.host.insertLink) return false;
			this.opened = true;
			this.host.insertLink(e.path);
			this.close();
			return false;
		});
		reg("create", () => {
			const text = this.inputEl.value.trim();
			if (!text || !this.host.create) return false;
			this.opened = true;
			this.host.create(text, this.where()[0]?.id);
			this.close();
			return false;
		});
		// Registered last: a key you saved for another action before it was one of these defaults still runs
		// that action (the settings show the clash). A new window: the desktop app only.
		if (Platform.isDesktopApp)
			reg("window", () => {
				this.choose("window");
				return false;
			});
		if (this.host.background)
			reg("background", () => {
				// With the ⌘K panel open, its note, as its own Open in background.
				const panel = this.actPanel?.path;
				if (panel === undefined && this.entries[this.selected]?.type !== "item") return;
				if (this.actPanel) this.closeActions();
				this.openBehind(panel);
				return false;
			});
	}

	// ── Explain (⌘⇧E) ────────────────────────────────

	/** Which search the pane explains: by words, by meaning, or (both shown) the selected row's. */
	private explainMode(): { mode: ExplainMode; both: boolean } {
		const m = this.meaningNow;
		if (!m.on) return { mode: "words", both: false };
		if (m.mode === "meaning") return { mode: "meaning", both: false };
		const e = this.entries[this.selected];
		return { mode: e?.type === "item" && e.meaning ? "meaning" : "words", both: true };
	}

	/** The heading a note is listed under now (one ranked lower: its own section's), or null when it is not listed. */
	private sectionOf(path: string): string | null {
		let label: string | null = null;
		for (const e of this.entries) {
			if (e.type === "header" && !e.lower) label = e.label;
			else if (e.type === "item" && e.path === path) return e.dim ? null : (e.under ?? label);
		}
		return null;
	}

	/** The arrows and Enter typed in the pane's note box are its own, not the list's. */
	private findingNote(e: KeyboardEvent): boolean {
		return !!this.explainPane?.shown && (e.target as HTMLElement | null)?.classList?.contains("jet-ex-in") === true;
	}

	/** The selected row, for the pane (it follows the arrows). */
	private explainSelect(): void {
		const pane = this.explainPane;
		if (!pane?.shown) return;
		const e = this.entries[this.selected];
		pane.select(
			e?.type === "item" ? { path: e.path, name: e.title } : null,
			e?.type === "item" && e.meaning ? "meaning" : "words",
		);
	}

	/** The explanation, opened from outside the window (the command, the Support card). */
	explainNow(): void {
		if (!this.explainPane?.shown) this.toggleExplain();
	}

	/**
	 * There is a search to explain: words or a filter the list ran with, or a scope it ran in (a scope alone lists
	 * its notes). An unfinished filter alone is nothing typed, as the list has it. The key, the ⌘K action and the
	 * footer's hint all ask this; it reads state the window already has.
	 */
	private explainable(): boolean {
		return !nothingTyped(this.ranText, this.ranFilters) || this.ranScope !== undefined;
	}

	private toggleExplain(): void {
		const pane = this.explainPane;
		if (!pane) return;
		if (pane.shown) {
			this.closeExplain();
			return;
		}
		if (!this.explainable()) return;
		// Explain takes help's place.
		if (this.helpPane?.shown) this.closeHelp();
		const e = this.entries[this.selected];
		const { mode, both } = this.explainMode();
		this.modalEl.addClass("is-explaining");
		pane.open(e?.type === "item" ? { path: e.path, name: e.title } : null, mode, both);
		this.footer(this.inputEl.value);
	}

	private closeExplain(): void {
		this.explainPane?.close();
		this.modalEl.removeClass("is-explaining");
		// The preview comes back on the selected row.
		this.preview.path = null;
		this.schedulePreview();
		this.inputEl.focus();
		this.footer(this.inputEl.value);
	}

	private footerExplain(): void {
		if (this.footSig === "explain") return;
		this.footSig = "explain";
		const keys: Array<[string, string]> = [
			["↑↓", "Choose"],
			["Tab", "Next tab"],
			[this.lab("explain"), "Back to preview"],
			["Esc", "Back"],
		];
		this.showHints(keys, true);
	}

	// ── Help for the search syntax (a tap of ⌃) ─────────────

	/**
	 * A modifier tapped alone, from the plugin's key watch: help opens or closes when its key is that tap.
	 * True when it was.
	 */
	tapped(key: string): boolean {
		const k = this.k.help;
		if (!this.host.help || !isTap(k) || k.key !== key || this.actPanel) return false;
		this.toggleHelp();
		return true;
	}

	/** Help has the keys now (the ⌘K panel takes them while it is open). */
	private helpHasKeys(): boolean {
		return this.helpKeys && !!this.helpPane?.shown && !this.actPanel;
	}

	private toggleHelp(): void {
		if (this.helpPane?.shown) this.closeHelp();
		else this.openHelp();
	}

	private openHelp(): void {
		const h = this.host.help;
		if (!h) return;
		// Help takes Explain's place; the value list would hold ↑↓ ↵.
		if (this.explainPane?.shown) this.closeExplain();
		this.closeAC();
		this.helpPane ??= new HelpPane(this.bodyEl, this.helpIo(h), h.tab);
		this.modalEl.addClass("is-helping");
		this.helpPane.open();
		this.helpKeys = true;
		this.helpPane.keys(true);
		this.footer(this.inputEl.value);
	}

	private closeHelp(): void {
		this.helpPane?.close();
		this.helpKeys = false;
		this.modalEl.removeClass("is-helping");
		// The preview comes back on the selected row.
		this.preview.path = null;
		this.schedulePreview();
		this.inputEl.focus();
		this.footer(this.inputEl.value);
	}

	/** The box has the keys again; help stays in view. */
	private helpRelease(): void {
		this.helpKeys = false;
		this.helpPane?.keys(false);
		this.footer(this.inputEl.value);
	}

	private helpIo(h: NonNullable<ModalHost["help"]>): ConstructorParameters<typeof HelpPane>[1] {
		return {
			facts: () => ({ property: h.property(), scopes: h.scopes() }),
			key: (a) => this.lab(a),
			try: (insert) => this.tryExample(insert),
			back: () => this.closeHelp(),
			press: () => {
				if (this.helpKeys) return;
				this.helpKeys = true;
				this.helpPane?.keys(true);
				this.footer(this.inputEl.value);
			},
			tabbed: (tab) => {
				h.tab = tab;
				this.footer(this.inputEl.value);
			},
		};
	}

	/**
	 * A row's example in the box at the caret, a space after it (a filter becomes its chip), and the search
	 * run. Help stays beside the results; where it covers the list, the results come back.
	 */
	private tryExample(insert: string): void {
		const v = this.inputEl.value;
		const from = this.inputEl.selectionStart ?? v.length;
		const to = this.inputEl.selectionEnd ?? from;
		const before = v.slice(0, from);
		const lead = before && !/\s$/u.test(before) ? " " : "";
		this.inputEl.value = `${before}${lead}${insert} ${v.slice(to).replace(/^\s+/u, "")}`;
		const at = before.length + lead.length + insert.length + 1;
		this.inputEl.setSelectionRange(at, at);
		this.refresh();
		if (!this.host.previewOn() || this.modalEl.hasClass("is-narrow")) this.closeHelp();
		else this.inputEl.focus();
	}

	/** The hint strip while help has the keys. */
	private footerHelp(): void {
		const tryable = !!this.helpPane?.tryable;
		const sig = `help\u0000${tryable}`;
		if (this.footSig === sig) return;
		this.footSig = sig;
		this.showHints(
			[
				["1–4", "Tabs"],
				["↑↓", "Rows"],
				...(tryable ? [["↵", "Try"] as const] : []),
				// The help key and Esc share one Close.
				[this.lab("help"), ""],
				["Esc", "Close"],
				["", "Type to search"],
			],
			true,
		);
	}

	/** The tip for the piece at the caret, when it is on. */
	private tipNow(text: string, caret: number): void {
		const h = this.host.help;
		if (!h) return;
		if (!h.tip()) {
			this.tipLine?.hide();
			return;
		}
		this.tipLine ??= new TipLine(this.contentEl, this.footEl, {
			key: (a) => this.lab(a),
			help: () => this.toggleHelp(),
		});
		this.tipLine.update(text, caret, { known: (k) => h.known(k), scopeOp: this.scopeOp() });
	}

	// ── The ⌘K panel ──────────────────────────────────

	private openActions(): void {
		const e = this.entries[this.selected];
		if (e?.type !== "item" || !this.host.actions) return;
		this.bar?.hide();
		const switchTab = this.tabs?.switches(e.path) ?? false;
		const all = [...this.host.actions(e.path, switchTab)];
		if (!all.length) return;
		// The layout switch, whenever files are listed: the same as ⌘L.
		const lay = this.hintState().files;
		if (lay && this.host.files)
			all.push({
				id: "files-layout",
				label: lay === "list" ? "Show files in their own block" : "Show files in one list",
				icon: "list",
				key: this.lab("filesLayout"),
				group: 9,
			});
		// Several scopes: the other join, for this search.
		if (this.where().length > 1)
			all.push({
				id: "scope-join",
				label: this.joinAll() ? "Notes in any scope" : "Notes in all scopes",
				icon: "layers",
				group: 9,
			});
		const el = this.contentEl.createDiv({ cls: "jet-act" });
		el.createDiv({ cls: "jet-acth" }).appendText(`Actions for ${e.title}`);
		const row = el.createDiv({ cls: "jet-actin" });
		setIcon(row.createSpan({ cls: "jet-actsi" }), "search");
		const input = row.createEl("input", {
			cls: "jet-actq",
			attr: { type: "text", placeholder: "Search actions…" },
		});
		el.createDiv({ cls: "jet-actl" });
		input.addEventListener("input", () => this.filterActions());
		el.addEventListener("mousedown", (ev) => {
			if (ev.target !== input) ev.preventDefault();
		});
		this.actPanel = { el, input, path: e.path, all, shown: all, i: 0, switchTab };
		this.drawActions();
		this.footerActions();
		input.focus();
	}

	private closeActions(): void {
		this.actPanel?.el.remove();
		this.actPanel = null;
		this.inputEl.focus();
		this.footer(this.inputEl.value);
	}

	/** The actions that match what is typed; the first selected, or `keep` while it is still listed. */
	private filterActions(keep?: string): void {
		const a = this.actPanel;
		if (!a) return;
		const q = a.input.value.trim().toLowerCase();
		a.shown = q ? a.all.filter((x) => x.label.toLowerCase().includes(q)) : a.all;
		a.i = Math.max(0, keep ? a.shown.findIndex((x) => x.id === keep) : 0);
		this.drawActions();
	}

	private moveAction(step: number): void {
		const a = this.actPanel;
		if (!a || !a.shown.length) return;
		a.i = (a.i + step + a.shown.length) % a.shown.length;
		this.drawActions();
		// The selected action in view, as list rows are.
		this.modalEl.querySelector<HTMLElement>(".jet-act .is-selected")?.scrollIntoView?.({ block: "nearest" });
	}

	private runAction(): void {
		const a = this.actPanel;
		const x = a?.shown[a.i];
		if (!a || !x) return;
		this.closeActions();
		this.runNoteAction(x.id, a.path);
	}

	/** A row's action, from ⌘K or the quick actions: some are the window's own, the rest the host's. */
	private runNoteAction(id: string, path: string): void {
		if (id === "explain") {
			if (!this.explainPane?.shown) this.toggleExplain();
			return;
		}
		if (id === "files-layout") {
			this.toggleFilesLayout();
			return;
		}
		if (id === "scope-join") {
			this.scopeJoin = this.joinAll() ? "or" : "and";
			this.refresh();
			return;
		}
		// As ⌘⇧↵: the row is marked here, and Jet stays open.
		if (id === "background") {
			this.openBehind(path);
			return;
		}
		const close = this.host.act?.(id, path) ?? false;
		if (close) {
			this.opened = true;
			this.close();
			return;
		}
		// Pinned or ranked lower: the list in its new order, the same row selected.
		if (RANK_ACTIONS.has(id)) this.reordered(path);
	}

	/** A pin or a lower rank changed: the list in its new order, the same row selected, the bar on it. */
	private reordered(path: string): void {
		const e = this.entries.find((x) => x.type === "item" && x.path === path);
		if (e) this.selectedKey = keyOf(e);
		this.moved = true;
		this.pointerHeld = this.pointerAt;
		// The order changed on purpose: no file is held below the selection.
		this.paintedSeq = -1;
		// A search's rows are grouped again; the recents (nothing to search for) are listed again (their Pinned section).
		if (!nothingTyped(this.ranText, this.ranFilters)) {
			this.paint(this.lastEntries, this.statusEl.textContent ?? "");
		} else {
			const seq = this.listSeq;
			this.host.list(
				"",
				(e, st) => seq === this.listSeq && this.paint(e, st),
				this.whereArg(),
				[],
				undefined,
				this.sort,
			);
		}
		const el = this.pool[this.selected];
		if (!el) return;
		el.scrollIntoView({ block: "nearest" });
		this.bar?.showAt(this.selected, el);
	}

	/** The quick actions bar, made at the first pointer move over a row; none on a phone, where nothing hovers. */
	private quickBar(): QuickBar | null {
		if (this.bar !== undefined) return this.bar;
		const pins = this.host.pins;
		this.bar =
			pins && !Platform.isMobile
				? new QuickBar(this.listEl, {
						entries: () => this.entries,
						pins,
						key: (id) => this.quickKey(id),
						explainable: () => !!this.explainPane && this.explainable(),
						windows: Platform.isDesktopApp,
						run: (id, path) => this.runNoteAction(id, path),
						actions: (i) => {
							if (i !== this.selected) this.select(i, false);
							this.openActions();
						},
					})
				: null;
		return this.bar;
	}

	/** The key a quick action has in the window, when its key runs it. */
	private quickKey(id: string): string | null {
		const a: KeyAction | null =
			id === "background" ? "background" : id === "window" ? "window" : id === "actions" ? "actions" : null;
		return a && keyRuns(this.k, a) ? this.lab(a) : null;
	}

	private drawActions(): void {
		const a = this.actPanel;
		if (!a) return;
		const list = a.el.querySelector<HTMLElement>(".jet-actl");
		if (!list) return;
		list.empty();
		let group = a.shown[0]?.group ?? 0;
		a.shown.forEach((x, i) => {
			if ((x.group ?? 0) !== group) {
				list.createDiv({ cls: "jet-actsep" });
				group = x.group ?? 0;
			}
			const r = list.createDiv({ cls: `jet-actr${i === a.i ? " is-selected" : ""}` });
			setIcon(r.createSpan({ cls: "jet-acti" }), x.icon);
			r.createSpan({ cls: "jet-actn", text: x.label });
			if (x.detail) r.createSpan({ cls: "jet-actd", text: x.detail });
			if (x.key) r.createEl("kbd", { text: x.key });
			r.addEventListener("mousemove", () => {
				if (a.i === i) return;
				a.i = i;
				this.drawActions();
			});
			r.addEventListener("click", () => {
				a.i = i;
				this.runAction();
			});
		});
		if (!a.shown.length) list.createDiv({ cls: "jet-actnone", text: "No such action" });
	}

	private footerActions(): void {
		this.footSig = "actions";
		const keys: Array<[string, string]> = [
			[this.lab("open"), "Run"],
			["↑↓", "Choose"],
			["Esc", "Back to results"],
		];
		this.showHints(keys, false);
	}

	private atStart(): boolean {
		return this.inputEl.selectionStart === 0 && this.inputEl.selectionEnd === 0;
	}
}

/** The keys a row shows, as you set them. */
type RowKeys = {
	open: string;
	create: string;
	accept: string;
	meaning: string;
	sort: string;
	explain: string;
	jump: string;
	layout: string;
};

/** A scope in a list: "Cobalt · [Projects] (34)". */
export const scopeListLabel = (v: ScopeView): string =>
	`${v.name}${v.kind ? ` · [${v.kind}]` : ""} (${v.members.toLocaleString()})`;

/** `or` as a word, in any case: the text may hold an either-or offer. */
const OR_WORD = /(^|\s)or(?=\s|$)/iu;

/** ↵ alone (help's Try), not a key held with it. */
const plainEnter = (e: KeyboardEvent): boolean =>
	e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;

/** Keys the chip handles itself; any other key unselects it. */
const CHIP_KEYS = new Set(["Backspace", "ArrowLeft", "Escape", "Tab", "Shift", "Meta", "Alt", "Control"]);

const selectable = (e: Entry): boolean =>
	e.type !== "header" &&
	e.type !== "notice" &&
	e.type !== "scopes" &&
	e.type !== "files" &&
	e.type !== "files-hint" &&
	e.type !== "join-empty";
const MODE_NAMES: ReadonlyArray<[MeaningMode, string]> = [
	["words", "Words"],
	["meaning", "Meaning"],
	["both", "Both"],
];
export const keyOf = (e: Entry): string | null =>
	e.type === "item"
		? rowKey(e)
		: e.type === "search"
			? `s:${e.query}`
			: e.type === "create"
				? `c:${e.text}`
				: e.type === "widen"
					? `w:${e.label}`
					: e.type === "core"
						? `o:${e.query}`
						: e.type === "more"
							? `m:${e.group}`
							: null;

/** The row at `i` is under the Ranked lower line. */
const underLowerLine = (entries: readonly Entry[], i: number): boolean => {
	for (let k = i - 1; k >= 0; k--) {
		const e = entries[k];
		if (e?.type === "header" && e.lower) return true;
	}
	return false;
};

/** A header's count as drawn: "3", "3 files", "2 so far". */
const countWords = (n: number, unit?: "file" | "so far"): string =>
	unit === "file" ? `${n} file${n === 1 ? "" : "s"}` : unit === "so far" ? `${n} so far` : String(n);

/** Fill a pooled row element for an entry (rebuilt each time: rows are few and small). */
const fillRow = (el: HTMLElement, e: Entry, i: number, keys: RowKeys): void => {
	el.replaceChildren();
	el.className = "";
	el.dataset.index = String(i);
	el.id = `jet-row-${i}`;
	if (e.type === "header") {
		el.className = e.lower ? "jet-h jet-lower" : "jet-h";
		el.removeAttribute("role");
		// The quiet line above the results ranked lower.
		if (e.lower) {
			setIcon(el.createSpan({ cls: "jet-lowi" }), "arrow-down-to-line");
			// Several reasons end in "…" when they do not fit; the whole line on hover.
			el.createSpan({ cls: "jet-lowl", text: e.label, attr: { title: e.label } });
		} else el.createSpan({ text: e.label });
		if (e.note) el.createSpan({ cls: "jet-hscope", text: `· ${e.note}` });
		if (e.searched) drawSearched(el, e.searched);
		if (e.switch) {
			// Words, meaning or both, one click away; ⌘J (your key) moves to the next.
			const seg = el.createSpan({
				cls: "jet-seg",
				attr: { role: "group", "aria-label": `Words, meaning or both (${keys.meaning})` },
			});
			for (const [m, name] of MODE_NAMES)
				seg.createSpan({
					cls: `jet-segb${m === e.switch ? " is-on" : ""}`,
					text: name,
					attr: { role: "button", "data-mode": m, "aria-pressed": String(m === e.switch) },
				});
		}
		if (e.sort) {
			el.addClass("has-sort");
			const s = el.createSpan({ cls: "jet-sort", attr: { role: "button", "aria-label": `Sort (${keys.sort})` } });
			s.appendText(e.sort);
			setIcon(s.createSpan({ cls: "jet-sorti" }), "chevron-down");
		}
		if (e.count !== undefined) el.createSpan({ cls: "jet-hs", text: countWords(e.count, e.unit) });
		return;
	}
	if (e.type === "scopes") {
		// One line that slides: ‹ › at the ends while there is more that way, a fade, counts.
		el.className = "jet-scrow is-slide";
		el.removeAttribute("role");
		el.createSpan({ cls: "jet-scl", text: e.label });
		const fadeL = el.createSpan({ cls: "jet-scfade is-l" });
		const fadeR = el.createSpan({ cls: "jet-scfade is-r" });
		const prev = el.createSpan({
			cls: "jet-scarrow is-l",
			attr: { role: "button", "aria-label": "Earlier scopes" },
		});
		const next = el.createSpan({ cls: "jet-scarrow is-r", attr: { role: "button", "aria-label": "More scopes" } });
		setIcon(prev, "chevron-left");
		setIcon(next, "chevron-right");
		const row = el.createDiv({ cls: "jet-schips" });
		e.chips.forEach((c, i) => {
			const chip = row.createSpan({
				cls: `jet-schip${c.here ? " is-here" : ""}`,
				attr: { "data-i": String(i), role: "button" },
			});
			chip.appendText(c.scope.name);
			chip.createSpan({ cls: "jet-scn", text: c.scope.members.toLocaleString() });
			if (c.here) chip.createEl("kbd", { text: keys.accept });
		});
		row.createSpan({
			cls: "jet-schip is-all",
			text: `All ${(e.chips.length + e.more).toLocaleString()} ▾`,
			attr: { role: "button" },
		});
		const ends = (): void => {
			const more = row.scrollWidth - row.clientWidth > 1;
			const atL = row.scrollLeft <= 1;
			const atR = row.scrollLeft >= row.scrollWidth - row.clientWidth - 1;
			prev.toggleClass("is-hidden", !more || atL);
			fadeL.toggleClass("is-hidden", !more || atL);
			next.toggleClass("is-hidden", !more || atR);
			fadeR.toggleClass("is-hidden", !more || atR);
		};
		const slide = (dir: number) => (ev: MouseEvent) => {
			ev.preventDefault();
			ev.stopPropagation();
			row.scrollBy({ left: dir * Math.max(120, row.clientWidth * 0.7), behavior: "smooth" });
		};
		prev.addEventListener("mousedown", slide(-1));
		next.addEventListener("mousedown", slide(1));
		// Resting the pointer on an arrow slides the line that way, until it leaves or the end shows;
		// no click is needed.
		const win = row.win ?? window;
		let gliding = 0;
		const glide = (dir: number): void => {
			win.cancelAnimationFrame(gliding);
			const step = (): void => {
				const before = row.scrollLeft;
				row.scrollLeft += dir * 6;
				if (row.scrollLeft !== before) gliding = win.requestAnimationFrame(step);
			};
			gliding = win.requestAnimationFrame(step);
		};
		const stop = (): void => win.cancelAnimationFrame(gliding);
		prev.addEventListener("mouseenter", () => glide(-1));
		next.addEventListener("mouseenter", () => glide(1));
		prev.addEventListener("mouseleave", stop);
		next.addEventListener("mouseleave", stop);
		row.addEventListener("scroll", ends, { passive: true });
		// A vertical wheel slides the line sideways (most mice have no sideways wheel).
		row.addEventListener(
			"wheel",
			(ev) => {
				if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
				// Nothing to slide: the wheel scrolls the list.
				if (row.scrollWidth - row.clientWidth <= 1) return;
				ev.preventDefault();
				row.scrollLeft += ev.deltaY;
			},
			{ passive: false },
		);
		window.requestAnimationFrame(ends);
		return;
	}
	if (e.type === "files") {
		fillLine(el, e.line, keys);
		return;
	}
	if (e.type === "files-hint") {
		el.className = "jet-ban fx-hint";
		el.removeAttribute("role");
		setIcon(el.createSpan({ cls: "jet-bic" }), "files");
		const t = el.createSpan({ cls: "jet-bt" });
		t.createEl("b", { text: e.lead });
		t.appendText(` ${e.rest}`);
		el.createSpan({ cls: "jet-bk fx-setup", text: "Set up Files…", attr: { role: "button" } });
		setIcon(el.createSpan({ cls: "fx-hx", attr: { role: "button", "aria-label": "Do not show this again" } }), "x");
		return;
	}
	if (e.type === "notice" || e.type === "join-empty") {
		// Nothing found is never an error: every notice looks the same, calm, with an info icon.
		el.className = "jet-notice";
		el.removeAttribute("role");
		setIcon(el.createSpan({ cls: "jet-ic" }), "info");
		const b = el.createDiv({ cls: "jet-rb" });
		const t = b.createDiv({ cls: "jet-nt" });
		if (e.type === "notice") {
			t.setText(e.title);
			if (e.detail) b.createDiv({ cls: "jet-nd", text: e.detail });
		} else {
			// Scopes joined by "and" with no note in all of them: their names, and the key that makes it "or".
			for (const p of noneHeldSaid(e.names, true, true, e.gone))
				if (typeof p === "string") t.appendText(p);
				else t.createEl("b", { text: p.name });
			const k = b.createDiv({ cls: "jet-nd" });
			k.createEl("kbd", { text: "⌫" });
			k.appendText(e.names.length + (e.gone ?? 0) === 2 ? "Notes in either" : "Notes in any of them");
		}
		// Nothing found is where people are most puzzled: the explanation is one key away.
		if ((e.type === "join-empty" || !e.status) && keys.explain) {
			const why = b.createDiv({ cls: "jet-nwhy", attr: { role: "button" } });
			why.appendText("Why? ");
			why.createEl("kbd", { text: keys.explain });
		}
		return;
	}
	el.setAttr("role", "option");
	el.setAttr("aria-selected", "false");
	// Suggestions: tinted cards, the accent on their icon and title, the key on the right.
	const card = (icon: string, title: string, detail: string | undefined, key: string): void => {
		el.className = "jet-row jet-rowt jet-sugg";
		setIcon(el.createSpan({ cls: "jet-ic" }), icon);
		const b = el.createDiv({ cls: "jet-rb" });
		const l1 = b.createDiv({ cls: "jet-l1" });
		l1.createSpan({ cls: "jet-rt", text: title });
		l1.createSpan({ cls: `jet-skey${key === keys.open ? " is-enter" : ""}` }).createEl("kbd", { text: key });
		if (detail) b.createDiv({ cls: "jet-l2" }).createSpan({ cls: "jet-cr", text: detail });
	};
	if (e.type === "more") {
		el.className = "jet-row jet-more";
		const t = el.createDiv({ cls: "jet-moret" });
		t.appendText(`${e.n.toLocaleString()} more ${e.label.toLowerCase()} · `);
		t.createSpan({ cls: "jet-morel", text: "Show them" });
		return;
	}
	if (e.type === "core") return card("search-code", "Search with Obsidian Search", e.detail ?? e.query, keys.open);
	if (e.type === "widen") return card("globe", e.label, e.detail, keys.open);
	if (e.type === "search" && e.spelling)
		return card("spell-check", `Did you mean “${e.query}”?`, e.detail, keys.open);
	if (e.type === "create" && e.detail) return card("file-plus", `Create “${e.text}”`, e.detail, keys.create);
	if (e.type === "search" || e.type === "create") {
		el.className = `jet-row ${e.detail ? "jet-rowt" : "jet-row-search"}`;
		setIcon(el.createSpan({ cls: "jet-ic" }), e.type === "create" ? "file-plus" : e.detail ? "search" : "history");
		const b = el.createDiv({ cls: "jet-rb" });
		const label = e.type === "create" ? `Create “${e.text}”` : e.detail ? `Search for “${e.query}”` : e.query;
		const l1 = b.createDiv({ cls: "jet-l1" });
		if (e.type === "search" && e.parts?.length && !e.detail) {
			const t = l1.createSpan({ cls: "jet-rt" });
			for (const p of e.parts)
				if ("chip" in p) {
					const c = t.createSpan({ cls: "jet-mchip" });
					if (p.chip[0]) c.createSpan({ cls: "jet-fh", text: p.chip[0] });
					c.createSpan({ cls: "jet-fv", text: p.chip[1] });
				} else t.appendText(` ${p.text}`);
		} else l1.createSpan({ cls: "jet-rt", text: label });
		if (e.detail) b.createDiv({ cls: "jet-l2" }).createSpan({ cls: "jet-cr", text: e.detail });
		return;
	}
	const content = !!e.excerpt;
	el.className = `${content ? "jet-row jet-rowc" : "jet-row jet-rowt"}${e.dim ? " is-dim" : ""}${e.file?.sub ? " fx-sub" : ""}`;
	setIcon(el.createSpan({ cls: "jet-ic" }), e.icon);
	const body = el.createDiv({ cls: "jet-rb" });
	const l1 = body.createDiv({ cls: "jet-l1" });
	if (e.pinned) setIcon(l1.createSpan({ cls: "jet-pinm", attr: { "aria-label": "Pinned" } }), "pin");
	highlight(l1.createSpan({ cls: "jet-rt" }), e.title, e.titleRanges, "jet-th");
	if (e.badge) {
		// Found by meaning; found both ways (by words and meaning); by words, in a list of both.
		const kind = e.meaning
			? " is-meaning"
			: e.badge === "both" || e.badge === "also by meaning"
				? " is-both"
				: e.badge === "by words"
					? " is-words"
					: "";
		l1.createSpan({ cls: `jet-bdg${kind}`, text: e.badge });
	}
	if (e.answer) {
		// Answers (experiment): how much of the question the row's line holds.
		const c = closeness(e.answer.strength);
		const m = l1.createSpan({
			cls: `jet-close is-${c.word}`,
			attr: { "aria-label": `How close its line is to your question: ${c.pct}% of the first row's` },
		});
		m.createSpan({ cls: "jet-cbar" }).createSpan({ cls: "jet-cfill" }).style.width = `${c.pct}%`;
		m.appendText(c.word);
	}
	l1.createSpan({ cls: "jet-rm", text: e.meta });
	const l2 = body.createDiv({ cls: "jet-l2" });
	if (e.crumb) l2.createSpan({ cls: "jet-cr", text: e.crumb });
	for (const r of e.reasons ?? []) l2.createSpan({ cls: "jet-rsn", text: r });
	// A file's other pages with the words: ⇥ shows them under the row.
	const more = e.file && !e.file.sub ? fileMore(e as FileItem) : "";
	if (more) l2.createSpan({ cls: "jet-more", text: more });
	if (e.excerpt) {
		if (e.excerpt.more) l2.createSpan({ cls: "jet-more", text: `+${e.excerpt.more} more` });
		const l3 = body.createDiv({ cls: "jet-l3" });
		if (e.answer) answerHighlight(l3, e.excerpt.text, e.excerpt.marks, e.answer.nums);
		else highlight(l3, e.excerpt.text, e.excerpt.marks, "jet-mark", "mark");
	}
};

/**
 * A result open in `n` tabs: a tab icon and "Already open" at the end of its second line, with a count
 * badge on the icon for two or more. Dimmed rows and a file's page rows are not marked. Set again in
 * place when the layout changes.
 */
const openMark = (el: HTMLElement, e: Extract<Entry, { type: "item" }>, n: number): void => {
	const l2 = el.querySelector<HTMLElement>(".jet-l2");
	l2?.querySelector(".jet-open")?.remove();
	if (!l2 || n < 1 || e.dim || e.file?.sub) return;
	const m = l2.createSpan({
		cls: `jet-open${n > 1 ? " has-count" : ""}`,
		attr: { "aria-label": n > 1 ? `Already open in ${n} tabs` : "Already open in a tab" },
	});
	const ico = m.createSpan({ cls: "jet-open-ico" });
	setIcon(ico, "app-window");
	if (n > 1) ico.createSpan({ cls: "jet-open-n", text: n > 99 ? "99+" : String(n) });
	m.createSpan({ cls: "jet-open-t", text: "Already open" });
};

/** A result opened in the background from this window: ✓ Opened where Already open goes, on any of its rows. */
const openedMark = (el: HTMLElement): void => {
	const l2 = el.querySelector<HTMLElement>(".jet-l2");
	l2?.querySelector(".jet-open")?.remove();
	if (!l2) return;
	const m = l2.createSpan({ cls: "jet-open is-opened", attr: { "aria-label": "Opened in the background" } });
	setIcon(m.createSpan({ cls: "jet-open-ico" }), "check");
	m.createSpan({ cls: "jet-open-t", text: "Opened" });
};

/**
 * An answer line (experiment): the question's words marked as in any excerpt, the answer's figures
 * coloured; a figure that is also a question word is coloured.
 */
const answerHighlight = (el: HTMLElement, text: string, marks: Ranges, nums: Ranges): void => {
	el.replaceChildren();
	const kind = new Uint8Array(text.length);
	for (const [a, b] of marks) kind.fill(1, Math.max(0, a), Math.min(text.length, b));
	for (const [a, b] of nums) kind.fill(2, Math.max(0, a), Math.min(text.length, b));
	let at = 0;
	while (at < text.length) {
		const k = kind[at] as number;
		let end = at + 1;
		while (end < text.length && kind[end] === k) end++;
		const piece = text.slice(at, end);
		if (k === 1) el.createEl("mark", { cls: "jet-mark", text: piece });
		else if (k === 2) el.createSpan({ cls: "jet-num", text: piece });
		else el.appendText(piece);
		at = end;
	}
};

/**
 * The Files line: its icon, the count, where the files are, the jump key and the Block | List switch
 * (Jet's segmented control). The same element is filled again as the answer comes: only its words change.
 */
const fillLine = (el: HTMLElement, l: LineView, keys: RowKeys): void => {
	el.className = `fx-strip${l.cls ? ` ${l.cls}` : ""}`;
	el.removeAttribute("role");
	el.setAttr("aria-live", "polite");
	setIcon(el.createSpan({ cls: "fx-si" }), "files");
	el.createEl("b", { text: "Files" });
	if (l.n) el.createSpan({ cls: "fx-n", text: l.n });
	el.createSpan({ cls: "fx-st", text: l.text });
	el.createSpan({ cls: "fx-sp" });
	if (l.key) {
		const k = el.createSpan({ cls: "fx-sk" });
		k.createEl("kbd", { text: keys.jump });
		k.appendText(l.key);
	}
	const seg = el.createSpan({
		cls: "jet-seg",
		attr: { role: "group", "aria-label": `Files: own block or one list (${keys.layout})` },
	});
	for (const [m, name] of [
		["block", "Block"],
		["list", "List"],
	] as const) {
		const on = (m === "list") === l.list;
		seg.createSpan({
			cls: `jet-segb${on ? " is-on" : ""}`,
			text: name,
			attr: { role: "button", "data-files": m, "aria-pressed": String(on) },
		});
	}
};

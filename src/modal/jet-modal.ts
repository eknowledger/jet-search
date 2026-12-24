import { type App, Menu, Modal, Platform, setIcon } from "obsidian";
import { choiceFilters, type Filter, filterText, type Found } from "../filters/filter";
import { type Piece, pieceAt } from "../filters/complete";
import { isLongSearch, isQuestion } from "../meaning/question";
import { typingWord } from "../engine/query";
import { joinNames, noneHeldSaid, type Where } from "../scopes/where";
import {
	comboLabel,
	isTap,
	type KeyAction,
	type KeyMap,
	keyMap,
	keyRuns,
	systemCopy,
	tapLabel,
	type TapKey,
} from "../keys/keymap";
import { type BothLayout, layoutBoth, type MeaningMode } from "./both";
import { Preview, type PreviewAction } from "../preview/preview";
import type { Explained } from "../explain/explainer";
import { type Hint, HintBar } from "./hint-strip";
import type { NthMod } from "../keys/nth";
import { NthRows } from "./nth-rows";
import { HelpControl, type HelpSource } from "./help-control";
import { type Candidate, ExplainPane, type Mode as ExplainMode } from "./explain-pane";
import { highlight } from "./format";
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
import { type BoxEvents, BoxKeeper, type SearchBox } from "./search-box";
import { type ReaderContext, readerContext } from "../query/read";
import { beside } from "../query/joins";
import type { Read, Token } from "../query/types";
import { eitherOf, hostPlan } from "../query/host-query";
import { adding, filtersOnly, removing, replacing } from "../query/edit";
import { type TabFacts, tabRow } from "./tab-order";
import { dateFixOf, readout, searchWords } from "../query/readout";
import { type LineHint, ReadoutLine } from "./readout-line";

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
	/** After an update: the row's words (the version and its first changes), or null. Asked once per window. */
	whatsNewRow?(): { version: string; line: string } | null;
	/** The row was chosen ("open": What's new opens) or hidden with × ("hide"). */
	whatsNew?(what: "open" | "hide"): void;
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
	 * Nothing to search yet (a filter being typed is all the box holds): the last search is let go, so nothing runs
	 * it again; the window keeps the list it shows until the filter is finished.
	 */
	idle?(): void;
	/**
	 * The modal closed: its text, whether a note was opened, the first scope if one was applied, its
	 * filters as written (its words left out), and the scopes added beside the first.
	 */
	closed(
		text: string,
		opened: boolean,
		scope?: ScopeView,
		filters?: string,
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
	restore?(): { scope?: ScopeView; also?: ScopeView[]; filters: string; join?: Join } | null;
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
	help?: HelpSource;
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
		/**
		 * A page's text from the index, a page's worth around the words, the search's words marked (the preview):
		 * `terms`, the search's own, as its row's line was marked.
		 */
		text?(
			query: string,
			path: string,
			n: number,
			terms?: readonly string[],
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
		/** `at` is the piece at the caret, when the window has read it already. */
		complete(
			text: string,
			caret: number,
			scope?: Where,
			filters?: readonly Filter[],
			at?: Piece,
		): Completion | null;
		/** How the line under the box says what the search reads as (the readout setting). */
		readout?(): "icons" | "text" | "none";
		/** An unknown key a used key is two edits from (`stauts:draft`). */
		fix(text: string): FixView | null;
		/** Whether your notes use a property key: `status:draft` is a filter only then (absent: the keys listed). */
		known?(key: string): boolean;
		/** A filter as the search takes it (a link's note found); absent: as read. */
		resolve?(f: Filter): Filter;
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
	/** The search box: the text you type, a one-line editor. */
	readonly box: SearchBox;
	/** What this window hears from the box while it holds it. */
	private readonly boxOn: BoxEvents;
	/** The row the box sits in, with the chips before it and the marks drawn over it. */
	private readonly inEl: HTMLElement;
	private readonly listEl: HTMLElement;
	private readonly footEl: HTMLElement;
	private readonly statusEl: HTMLElement;
	private entries: Entry[] = [];
	/** Index into `entries` of the selected row (-1: none). */
	private selected = -1;
	/** The row offering What's new, above the list; selected with ↑ from the first result. */
	private wnRow: HTMLElement | null = null;
	private wnSelected = false;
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
	/** Help for the search syntax in the same place, and the tip at the caret; null when the host has none. */
	private readonly help: HelpControl | null = null;
	/** The text, scope and filters the last list was asked for: what an explanation explains. */
	private ranText = "";
	/** The refresh is for your edit (not the window's own): a piece still being typed may keep the list. */
	private typed = false;
	/** The list shows a search that was not run (said why instead): it is never kept for the text typed next. */
	private ranStop = false;
	private ranScope: Where | undefined;
	private ranFilters: readonly Filter[] = [];
	/** The last reading's search, so it is worked out once per text. */
	private planned: { read: Read; plan: Plan } | null = null;
	private previewKey: string | null = null;
	private previewTimer: number | null = null;
	private resize: ResizeObserver | null = null;
	/** Stops hearing the window lose focus (which finishes the piece being typed). */
	private stopBlur: (() => void) | null = null;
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
	// The filters bar, and the tint over a word joining two scope names.
	/** The tints over each `or` of the offer, made as needed and reused. */
	private readonly tintEls: HTMLElement[] = [];
	private readonly barEl: HTMLElement;
	private readonly line: ReadoutLine | null;
	/** How many times the footer was drawn (a search's own draw is skipped when its first paint drew it). */
	private footers = 0;
	/** Each list request; a paint for an older one is dropped. */
	private listSeq = 0;
	/**
	 * ↵ finished a piece: how to open the selected row once the search that holds it paints one (`openByKey`);
	 * `seq` is that search, -1 until it is asked.
	 */
	private openOnPaint: { how: OpenHow; seq: number; until: number } | null = null;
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
	/** Your keys, read once per opening: every hint in the window writes them. */
	private readonly k: KeyMap;
	/** Open in background is offered and its key runs it (not a key you saved for another action before). */
	private readonly backgroundHint: boolean;
	/** The double tap as the hints write it (⇧⇧), or null when you turned it off. */
	private readonly tap: string | null;
	/** The number keys (⌃1 to ⌃9 open the rows in view), while they are set. */
	private readonly nth: NthRows | null;
	/** An action's key as the hints write it; the window's keys are fixed while it is open, so each is written once. */
	private lab(a: KeyAction): string {
		let l = this.labs.get(a);
		if (l === undefined) {
			l = comboLabel(this.k[a]);
			this.labs.set(a, l);
		}
		return l;
	}

	private readonly labs = new Map<KeyAction, string>();

	constructor(
		app: App,
		private readonly host: ModalHost,
		private readonly initial = "",
		/** The session's search box, shared by every opening; none: this window makes its own and ends it. */
		private readonly boxes: BoxKeeper | null = null,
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
		this.inEl = top;
		setIcon(top.createSpan({ cls: "jet-sic" }), "search");
		this.keptEl = top.createSpan({ cls: "jet-kept" });
		this.chipEl = top.createSpan({ cls: "jet-chip is-hidden" });
		this.chipLabel = this.chipEl.createSpan({ cls: "jet-chl" });
		const x = this.chipEl.createSpan({ cls: "jet-chx", attr: { "aria-label": "Remove scope", role: "button" } });
		setIcon(x, "x");
		// After an update, the row offering What's new (asked once per window).
		const wn = host.whatsNewRow?.() ?? null;
		this.boxOn = {
			edited: () => {
				// An open still waiting for its list is let go: what is typed now is another search.
				this.openOnPaint = null;
				this.bar?.hide();
				// Typing goes to the box: the keys are its again (help stays in view).
				this.help?.release();
				this.expanded.clear();
				this.chipSelected = false;
				this.autoUndo = false;
				this.typed = true;
				try {
					this.refresh();
				} finally {
					this.typed = false;
				}
			},
			// The caret moved without typing: the list follows the piece it is in (while help has the keys, ← →
			// switch its tabs and the caret stays).
			moved: () => {
				// Moving on finishes the piece being typed: when the search reads otherwise now, it is asked.
				this.openOnPaint = null;
				if (this.readsOtherwise()) this.refresh();
				else if (!this.helpHasKeys()) this.updateAC();
			},
			// × on a chip: the piece goes with its joiner, as ⌘⌫ takes it out.
			removeAt: (from) => {
				const r = this.box.read;
				const e = r && removing(r, from);
				if (!e) return;
				this.box.edit(e, e.from);
				this.refresh();
			},
			// A click in the box gives it the keys again.
			clicked: () => {
				this.help?.release();
				this.updateAC();
			},
			// Any key but the chip's own keeps the chip and unselects it.
			keydown: (e) => {
				// A key after ↵ (↑ ↓, another key): the open it was waiting to make is let go.
				if (e.key !== "Enter") this.openOnPaint = null;
				if (!this.chipSelected || CHIP_KEYS.has(e.key)) return;
				this.chipSelected = false;
				this.hideCard();
				this.drawScope();
				this.footer(this.box.text);
			},
			scrolled: () => this.placeGhost(),
		};
		this.box = (boxes ?? new BoxKeeper()).take(top, {
			placeholder: host.placeholder,
			attrs: {
				role: "combobox",
				"aria-expanded": "true",
				"aria-autocomplete": "list",
			},
			controls: wn ? "jet-list jet-wn-offers" : "jet-list",
			on: this.boxOn,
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
			this.box.focus();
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
		// The line under the box: how the search reads, and what ⇥ would do (where the box reads filters).
		this.line = host.filters ? new ReadoutLine(this.contentEl, this.barEl) : null;

		const body = this.contentEl.createDiv({ cls: "jet-body" });
		// Only while the row is offered does the list sit in a column under it: any box around the list makes
		// its layout dearer each time the window opens, so without the row the window is built as it always was.
		let lcol = body;
		if (wn) {
			lcol = body.createDiv({ cls: "jet-lcol" });
			this.drawWhatsNew(lcol, wn);
		}
		this.listEl = lcol.createDiv({ cls: "jet-list", attr: { id: "jet-list", role: "listbox" } });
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
		if (host.help) this.help = new HelpControl(this.helpWindow(host.help, body));
		this.settingsButton();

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
				this.box.focus();
				return;
			}
			const seg = (e.target as HTMLElement).closest<HTMLElement>(".jet-seg [data-mode]");
			if (seg) {
				e.stopPropagation();
				this.setMeaningMode(seg.dataset.mode as MeaningMode);
				this.box.focus();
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
		// The window was made in the main document; it may open in a pop-out's.
		this.box.shownIn(this.modalEl.doc);
		// Marks in the theme's own highlight colours (some themes pair an opaque highlight with dark text).
		this.modalEl.setCssProps(themeMark(this.modalEl.doc));
		// What the box reads its text with: your property keys; no syntax where the host has no filters.
		this.box.setReader(this.readerFor());
		// The chips say what they keep as the line does: in icons (also with no readout) or in words.
		this.box.setFace(this.lineStyle() === "text" ? "text" : "icons");
		this.box.setText(this.initial);
		this.box.selectAll();
		// Focused before the list is drawn, as the input was selected then: the editor reads the page's selection
		// once, on the window alone, and not again when the list's first row is named for screen readers.
		this.box.focus();
		// Persisted filters: the last scope and filters, pinned.
		const r = this.initial ? null : (this.host.restore?.() ?? null);
		if (r && (r.scope || r.filters.length)) {
			const all = r.scope ? [r.scope, ...(r.also ?? [])] : [];
			this.chip = all.at(-1) ?? null;
			this.kept = all.slice(0, -1);
			this.choices = this.chip ? [this.chip] : [];
			this.scopeJoin = r.join ?? null;
			// The kept filters, written as you would type them (only where the box reads filters).
			if (r.filters && this.host.filters) this.box.setText(`${r.filters} `);
			this.pinnedKey = this.chipsKey();
		}
		// The open tabs, read once before the first paint; again only when the layout changes or you go to
		// another tab.
		this.tabs = this.host.openTabs?.() ?? null;
		this.stopTabs = this.tabs?.watch(() => this.tabsChanged()) ?? null;
		this.refresh(true);
		this.box.focus();
		// The modal's own window (it may be a popout): its ResizeObserver.
		const win = this.modalEl.win as Window & { ResizeObserver: typeof ResizeObserver };
		// Going to another app or window finishes the piece being typed (the modal's own panels do not: they are in
		// this window).
		const blur = (): void => {
			if (this.finishTyping()) this.refresh();
		};
		win.addEventListener("blur", blur);
		this.stopBlur = () => win.removeEventListener("blur", blur);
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
		this.stopBlur?.();
		this.stopBlur = null;
		this.nth?.destroy();
		if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
		this.preview.destroy();
		this.explainPane?.close();
		this.help?.destroy();
		if (this.cardTimer !== null) window.clearTimeout(this.cardTimer);
		const [first, ...also] = this.where();
		this.host.closed(
			this.box.text,
			this.opened,
			first,
			this.box.read ? filtersOnly(this.box.read) : "",
			also,
			also.length ? (this.scopeJoin ?? undefined) : undefined,
		);
		// The box is kept for the next window, or ends with this one when it is its own.
		if (this.boxes) this.box.release(this.boxOn);
		else this.box.destroy();
		this.contentEl.empty();
	}

	private previewShown(): boolean {
		return this.host.previewOn() && !this.modalEl.hasClass("is-narrow") && !this.help?.shown;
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
				// The text the search ran with (a filter being typed is not in it), as the row's line was marked.
				const query = this.ranText;
				const typing = typingWord(query);
				const terms = e.hit?.terms ?? [];
				// The same file with other words, or the word being typed done, is marked again.
				const key = JSON.stringify([
					e.path,
					e.file.page,
					e.file.units.map((u) => u.text ?? ""),
					terms,
					typing ?? null,
				]);
				if (this.preview.path === e.path && this.previewKey === key) return;
				this.previewKey = key;
				const text = this.host.files?.text?.bind(this.host.files);
				this.preview.showFile(
					file,
					{
						badge: e.badge ?? "",
						...e.file,
						terms,
						// The word still being typed, as the files index marks the list's lines.
						...(typing ? { typing } : {}),
						...(text ? { more: (n: number) => text(query, e.path, n, terms) } : {}),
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
				e.answer?.line ? { line: e.answer.line, question: this.ranText } : undefined,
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
		// A tip waiting to be drawn comes after these rows are on screen.
		this.help?.painted();
		this.lastEntries = entries;
		// The first header says where the search runs (inside the chip's scope, or everywhere while one
		// is suggested) and how many filters narrow it (an either-or chip of words alone is no filter).
		const n = this.filtersNow().filter(
			(f) => f.kind !== "either" || f.choices.some((c) => choiceFilters(c).length),
		).length;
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
		// The row above the list stays chosen while the same search paints again; a new search lets it go.
		if (this.wnSelected && !later) this.selectWhatsNew(false);
		// The selected note stays selected if it is still listed; else the first row.
		let sel = this.selectedKey ? entries.findIndex((e) => keyOf(e) === this.selectedKey) : -1;
		if (sel < 0) sel = entries.findIndex(selectable);
		this.render();
		if (this.wnSelected) return;
		// Only under the Ranked lower line can a late file land above the selected row (it stays above the
		// line): the row, moved down, is kept in view.
		this.select(sel, later && underLowerLine(entries, sel));
		// ↵ waits for a row of the search that holds the piece it finished; another search lets it go.
		const open = this.openOnPaint;
		if (open && ((open.seq >= 0 && open.seq !== this.listSeq) || Date.now() > open.until)) this.openOnPaint = null;
		else if (open && sel >= 0) {
			this.openOnPaint = null;
			this.choose(open.how);
		}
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
		const raw = this.box.text;
		// One scope left: no join to keep (the word went with the chip).
		if (this.where().length < 2) this.scopeJoin = null;
		// The scopes in the text, read once per text: the scope chips and offers ask it.
		let scoped: { text: string; typed: Typed | undefined } | null = null;
		const typedIn = (text: string): Typed | undefined =>
			(scoped?.text === text ? scoped : (scoped = { text, typed: this.host.scopes?.typed(text) })).typed;
		// What the text reads as: finished filters are searched where they stand; one being typed is not yet.
		const plan = this.planNow();
		// The bar's buttons say which filters the text holds.
		this.drawBar();
		const fx = this.host.filters?.fix(raw) ?? null;
		this.fix = fx;
		this.fixPreview = fx
			? (this.host.filters?.preview(
					{ kind: "prop", key: fx.key, value: fx.value },
					this.whereArg(),
					this.filtersNow(),
				) ?? [])
			: [];
		this.typing = {};
		// A cleared box is a new search: Auto scopes you turned off apply again.
		if (!raw.trim() && !this.chip) this.suppressAuto.clear();
		if (this.host.scopes) {
			// With a chip on too: `@name`, an Auto name or a suggestion switch scopes (they were ignored).
			const t = offeredScopes(typedIn(raw) ?? {}, this.box.read);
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
			// Auto: once a space follows the name, the scope applies without Tab.
			// A joining word before the name with no chip on: words, nothing applies.
			const joinWords = !!t.suggest?.join && !current;
			// Two names joined by a word wait for ⇥, even when one is on Auto.
			const pairing = !!t.pair;
			const auto = t.auto && !joinWords && !pairing ? (t.suggest?.scope ?? t.hint) : undefined;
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
					this.footer(this.box.text);
					return;
				}
			}
			// The chip's own name is just a word.
			if (!t.applied && !same(t.suggest?.scope) && !same(t.hint) && !joinWords) this.typing = t;
			// Two names joined by a word: offered together, the chip's own name among them too.
			else if (t.pair) this.typing = { pair: t.pair, ...(t.op ? { op: t.op } : {}) };
		}
		const shown = this.box.text;
		// The words to rank by and the filters, as the text reads; plain text when the box reads no syntax.
		const text = plan ? (plan.t === "query" ? plan.text : "") : shown;
		this.meaningNow = this.meaningState(text);
		this.drawScope();
		const scope = this.whereArg();
		const filters = plan?.t === "query" ? plan.filters : [];
		// A piece being typed is not searched yet: while only it changes, the list shown stays, and nothing is
		// asked again.
		if (
			this.typed &&
			plan?.t === "query" &&
			!this.ranStop &&
			this.box.read?.typing &&
			text === this.ranText &&
			JSON.stringify(scope) === JSON.stringify(this.ranScope) &&
			sameFilters(filters, this.ranFilters)
		) {
			this.footer(shown);
			this.updateAC();
			this.drawLine();
			return;
		}
		// A filter being typed is all the box holds, after a search: there is nothing to search yet. The host lets go
		// of that search (nothing runs it again), and the list says it waits for the filter, in one calm row, instead
		// of drawing the recent notes again for the key that started it. (Typed into an empty box, the recents the
		// box shows stay: they are what nothing typed lists.)
		if (
			this.typed &&
			this.host.idle &&
			plan?.t === "query" &&
			this.box.read?.typing &&
			!text.trim() &&
			!filters.length &&
			scope === undefined &&
			!this.chip &&
			(this.ranStop || !nothingTyped(this.ranText, this.ranFilters))
		) {
			this.host.idle();
			// A late answer of the search let go is dropped.
			this.listSeq++;
			this.ranText = "";
			this.ranScope = undefined;
			this.ranFilters = [];
			this.ranStop = false;
			this.paint([{ type: "notice", title: WAITING, status: true }]);
			this.footer(shown);
			this.updateAC();
			this.drawLine();
			return;
		}
		if (!keepSelection) {
			this.selectedKey = null;
			this.moved = false;
			this.morePages.clear();
			// A new list starts at its top: the selected first row is in view.
			this.listEl.scrollTop = 0;
			this.nth?.top();
		}
		const seq = ++this.listSeq;
		this.ranText = text;
		this.ranScope = scope;
		this.ranFilters = filters;
		this.ranStop = !!plan && plan.t !== "query";
		// A search the engine cannot run (more choices than it holds, a left-out word or Title only in a choice):
		// said, not run.
		if (plan && plan.t !== "query") {
			this.paint([
				{ type: "notice", title: plan.says, status: true, ...(plan.detail ? { detail: plan.detail } : {}) },
			]);
			this.footer(shown);
			this.updateAC();
			this.drawLine();
			return;
		}
		const footed = this.footers;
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
		// The list painted at once already drew the footer for this search (its selected row's keys): once is enough.
		if (this.footers === footed) this.footer(shown);
		this.updateAC();
		this.drawLine();
	}

	/** What a note made from the search is named: its words, without the filters (the box's text where it reads none). */
	private noteName(text: string): string {
		const r = this.box.read;
		if (!r) return text.trim();
		// Once per reading (the hints ask for it several times a key).
		if (this.named?.read !== r) this.named = { read: r, name: searchWords(r).trim() };
		return this.named.name;
	}

	private named: { read: Read; name: string } | null = null;

	/** The readout setting: icons, words or none (icons where the host does not say). */
	private lineStyle(): "icons" | "text" | "none" {
		return this.host.filters?.readout?.() ?? "icons";
	}

	/** The line under the box: the reading, and the hint for what ⇥ does now when it fixes or joins the text. */
	private drawLine(): void {
		const line = this.line;
		if (!line) return;
		const r = this.box.read;
		const hints: LineHint[] = [];
		// A hint is only for a fix or a joiner to write: with neither in the text there is no ⇥ to say.
		const may =
			!!this.fix ||
			!!r?.tokens.some(
				(t) =>
					(t.t === "join" && t.state === "offer") ||
					// A finished miss, or a near miss still being typed: ⇥ offers its fix while it waits.
					(t.t === "piece" && t.read.t === "miss" && (t.finished || !!t.read.fix)),
			);
		if (!may) {
			line.draw(r, this.lineStyle(), hints);
			return;
		}
		const key = this.lab("accept");
		// The value list and the explain pane take ⇥ for a moment; the hint says what it does in the text.
		const row = tabRow({ ...this.tabFacts(this.hereScope()), values: false, explain: false });
		const fix = row === "date-fix" && r ? dateFixOf(r) : null;
		if (fix) hints.push({ key, text: fix.text });
		else if (row === "brackets" && r) {
			const join = this.box.readOther(`(${r.text.trim()})`);
			const say = join && readout(join)?.must[0];
			if (say) hints.push({ key, join: say });
		} else if (row === "key-fix" && this.fix) hints.push({ key, text: `Fix to ${this.fix.key}:` });
		line.draw(r, this.lineStyle(), hints);
	}

	/** What the box reads its text with: your property keys (scopes are read apart, as before). */
	private readerFor(): ReaderContext | null {
		const f = this.host.filters;
		if (!f) return null;
		// One context for a host's filters: each opening gives the box the same one, so it has nothing to read again.
		let ctx = READERS.get(f);
		if (!ctx) {
			const known = f.known
				? (k: string) => f.known?.(k) ?? false
				: (k: string) => f.keys().some(([x]) => x.toLowerCase() === k.toLowerCase());
			ctx = readerContext({ known, scopes: [], scopeJoin: "any" });
			READERS.set(f, ctx);
		}
		return ctx;
	}

	/** The search the box's text reads as, worked out once per reading; null while it reads no syntax. */
	private planNow(): Plan | null {
		const r = this.box.read;
		if (!r) return null;
		if (this.planned?.read === r) return this.planned.plan;
		const plan = planOf(r, (f) => this.host.filters?.resolve?.(f) ?? f);
		this.planned = { read: r, plan };
		return plan;
	}

	/** The filters the text reads as now (an either-or chip among them), for the bar and the value list. */
	private filtersNow(): Filter[] {
		const p = this.planNow();
		if (p?.t === "query") return p.filters;
		// A search not run (one the engine cannot hold): the filters its chips hold, for the bar and the pins.
		const resolve = (f: Filter): Filter => this.host.filters?.resolve?.(f) ?? f;
		return (this.box.read?.tokens ?? []).flatMap((t) =>
			t.t === "piece" && t.finished && t.read.t === "filter" ? [resolve(t.read.filter)] : [],
		);
	}

	/** The search the text reads as is not the one the list was asked for (a piece finished by moving on). */
	private readsOtherwise(): boolean {
		const p = this.planNow();
		if (!p) return false;
		if (p.t !== "query") return !this.ranStop;
		return this.ranStop || p.text !== this.ranText || !sameFilters(p.filters, this.ranFilters);
	}

	// ── Autocomplete and fix-it ────────────────────────────────────────

	private updateAC(): void {
		const f = this.host.filters;
		const v = this.box.text;
		const caret = this.box.from;
		// The piece at the caret is read once, for the value list and the tip.
		const at = f || this.help ? pieceAt(v, caret) : null;
		if (at) this.help?.tipAt(v, caret, at);
		const c = f && at ? f.complete(v, caret, this.whereArg(), this.filtersNow(), at) : null;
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
		if (was) this.footer(this.box.text);
	}

	private drawAC(): void {
		const c = this.ac;
		if (!c) return;
		this.acEl?.remove();
		const el = this.inEl.createDiv({ cls: "jet-ac" });
		this.acEl = el;
		// Under the piece, as the box is scrolled (a long search).
		this.box.place("ac", [[c.from, c.from]], ([at]) => {
			if (at) el.style.left = `${Math.max(0, at.left - 8)}px`;
		});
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
		const tail = this.box.text.slice(c.to);
		// The space after is dropped only when the insert brings its own (a key is not finished: its values come next).
		const done = /\s$/u.test(it.insert);
		const spaces = done ? tail.length - tail.replace(/^\s+/u, "").length : 0;
		this.closeAC();
		this.box.edit({ from: c.from, to: c.to + spaces, insert: it.insert }, c.from + it.insert.length, !done);
		this.refresh();
		this.box.focus();
	}

	/** ⇥ on a fix: the used key in place of the typed one, finished, so it becomes a chip. */
	private applyFix(): void {
		const f = this.fix;
		if (!f) return;
		const v = this.box.text;
		// The key in place of the typed one, and a space after the piece when none follows, so it is finished.
		const space = /\s/u.test(v[f.to] ?? "") ? "" : " ";
		const e = { from: f.from, to: f.to, insert: f.key + v.slice(f.from + f.wrong.length, f.to) + space };
		this.box.edit(e, v.length - (f.to - f.from) + e.insert.length);
		this.refresh();
	}

	// ── Filters ────────────────────────────────────

	private chipsKey(): string {
		return JSON.stringify([this.where().map((s) => s.id), this.filtersNow()]);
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
		if (c) this.applyChip(c.scope, this.box.text);
		this.box.focus();
	}

	/**
	 * A filter from the bar, written into the text: at the end, after a space (after a dangling joiner, it joins
	 * there, as typed). A second Edited or Created window replaces the first, in place.
	 */
	private addFilter(f: Filter): void {
		const r = this.box.read;
		const text = this.box.text;
		const typed = filterText(f);
		const same =
			r && (f.kind === "edited" || f.kind === "created")
				? r.tokens.find(
						(t) => t.t === "piece" && t.read.t === "filter" && t.read.filter.kind === f.kind && t.finished,
					)
				: undefined;
		const e = same && r ? replacing(r, same.from, typed) : null;
		this.box.edit(e ?? adding(text, typed));
		this.refresh();
		this.box.focus();
	}

	/**
	 * ⇥ on an `or` or `and` between plain words only (dotted, searched as words): brackets around the search make
	 * it join. False when there is none.
	 */
	private bracketOffer(): boolean {
		const r = this.box.read;
		if (!r?.tokens.some((t) => t.t === "join" && t.state === "offer")) return false;
		const text = r.text;
		const from = text.length - text.trimStart().length;
		const to = text.trimEnd().length;
		this.box.edit({ from, to, insert: `(${text.slice(from, to)})` });
		this.refresh();
		return true;
	}

	/** What ⇥ may do now (`tab-order.ts` picks the row). */
	private tabFacts(here: ScopeView | null): TabFacts {
		const r = this.box.read;
		return {
			values: !!this.ac,
			explain: !!this.explainPane?.shown,
			dateFix: !!r && dateFixOf(r) !== null,
			pair: !!this.typing.pair,
			// Not while a bracket closes nothing: brackets written round it would not read either.
			brackets: !!r && !r.stray && r.tokens.some((t) => t.t === "join" && t.state === "offer"),
			keyFix: !!this.fix,
			pages: this.hasMorePages(),
			scopeOn: !!this.chip,
			suggest: !!this.typing.suggest,
			hint: !!this.typing.hint,
			here: !!here,
		};
	}

	/** Nothing typed: the open note's scope, the empty state's first chip. */
	private hereScope(): ScopeView | null {
		if (this.box.text.trim()) return null;
		const row = this.entries.find((x) => x.type === "scopes");
		return (row?.type === "scopes" ? row.chips.find((c) => c.here)?.scope : undefined) ?? null;
	}

	/** ⇥ on a date that does not read: the form that does in its place, an undo step; the caret keeps its place. */
	private fixDate(): void {
		const r = this.box.read;
		const f = r && dateFixOf(r);
		if (!f) return;
		const head = this.box.from;
		const grow = f.text.length - (f.to - f.from);
		this.box.edit({ from: f.from, to: f.to, insert: f.text }, head >= f.to ? head + grow : f.from + f.text.length);
		this.refresh();
	}

	/** ⌘⌫ on a selected chip: it goes, with the joiner that joined it. False when no chip is selected. */
	private removeChosen(): boolean {
		const c = this.box.chosen;
		const r = this.box.read;
		const e = c && r ? removing(r, c.from) : null;
		if (!e) return false;
		this.box.edit(e, e.from);
		this.refresh();
		return true;
	}

	/** The pieces of the text the filter `is` says, taken out with their joiners (last first, so places hold). */
	private removeFilters(is: (f: Filter) => boolean): void {
		for (;;) {
			const r = this.box.read;
			const t = [...(r?.tokens ?? [])]
				.reverse()
				.find((x) => x.t === "piece" && x.read.t === "filter" && is(x.read.filter));
			const e = t && r ? removing(r, t.from) : null;
			if (!e) break;
			this.box.edit(e, e.from);
		}
	}

	/** A tint over the word joining two scope names while they are offered: the text does not move. */
	private placeTints(): void {
		const op = this.scopeOp();
		const at = op ? [op] : [];
		const els = at.map((_, i) => {
			let el = this.tintEls[i];
			if (!el) {
				el = this.inEl.createSpan({ cls: "jet-tint" });
				this.tintEls[i] = el;
			}
			el.removeClass("is-hidden");
			return el;
		});
		for (let i = at.length; i < this.tintEls.length; i++) this.tintEls[i]?.addClass("is-hidden");
		if (at.length)
			this.box.place("tints", at, (spans) =>
				spans.forEach((s, i) => {
					const el = els[i];
					if (!el) return;
					el.style.left = `${s.left - 3}px`;
					el.style.width = `${s.width + 6}px`;
				}),
			);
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
		this.box.focus();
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
		const now = this.filtersNow();
		const title = now.some((x) => x.kind === "title");
		button("Title only", "type", title, () => {
			if (!title) return this.addFilter({ kind: "title" });
			this.removeFilters((x) => x.kind === "title");
			this.refresh();
		});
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
						() => this.applyChip(v, this.box.text),
					]),
			),
		);
		if (f.keys().some(([k]) => k.toLowerCase() === "type"))
			button(
				"Type",
				"shapes",
				now.some((x) => x.kind === "prop" && x.key.toLowerCase() === "type"),
				(el) =>
					menu(
						el,
						f
							.values("type", scope, now)
							.map(([v, n]) => [
								`${v} · ${n}`,
								() => this.addFilter({ kind: "prop", key: "type", value: v }),
							]),
					),
			);
		button(
			"Tags",
			"hash",
			now.some((x) => x.kind === "tag"),
			(el) =>
				menu(
					el,
					f.tags(scope, now).map(([t, n]) => [`${t} · ${n}`, () => this.addFilter({ kind: "tag", tag: t })]),
				),
		);
		button(
			"Edited",
			"calendar",
			now.some((x) => x.kind === "edited"),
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
				now.some((x) => x.kind === "kind"),
				(el) => {
					const m = new Menu();
					// Lit while its menu is open.
					el.addClass("is-on");
					(m as Menu & { onHide?: (f: () => void) => void }).onHide?.(() => this.drawBar());
					const all = fx.kinds();
					const on = now.find((x) => x.kind === "kind");
					all.forEach((k, i) => {
						// Files first, then each kind, then notes: a line between.
						if (i === 1 || (k.want === "note" && i > 0)) m.addSeparator();
						m.addItem((it) =>
							it
								.setTitle(`${k.label} · ${k.count.toLocaleString()}`)
								.setChecked(on?.kind === "kind" && on.value === k.want)
								.onClick(() => {
									this.removeFilters((x) => x.kind === "kind");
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
						// The key alone, for its value list: still open.
						this.box.edit(adding(this.box.text, `${k}:`, true));
						this.box.focus();
						this.refresh();
					},
				]),
			),
		);
		bar.createSpan({ cls: "jet-sp" });
		if (now.length || this.chip)
			button("Clear", "x", false, () => {
				this.removeFilters(() => true);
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
		this.writeRest(rest);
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

	/**
	 * The text left once a scope took its name out of it, the caret at its end. A chip it ends with gets a space
	 * after it, so what you type next is not part of it.
	 */
	private writeRest(text: string): void {
		this.box.setText(text, text.length);
		const last = this.box.read?.tokens.at(-1);
		if (last?.t === "piece" && last.to === text.length) this.box.setText(`${text} `);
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
		this.writeRest(text);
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
			this.box.setText(`${name} ${this.box.text}`, name.length + 1);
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
	/** The selected row is a file whose other pages hold the words (or shows them). */
	private hasMorePages(): boolean {
		const e = this.entries[this.selected];
		return e?.type === "item" && !!e.file && (this.morePages.has(e.path) || subRows(e as FileItem).length > 0);
	}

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
		if (!this.host.meaning?.available() || !this.box.text.trim()) return;
		this.meaningPick = mode;
		this.refresh();
	}

	/** Empty box, no scope, no filters: a new search. */
	private clearAll(): void {
		// An undo step, as every edit the window makes (the scopes are not in the text yet: they stay cleared).
		if (this.box.text) this.box.edit({ from: 0, to: this.box.text.length, insert: "" });
		// Nothing left selected: the next Esc closes the empty search.
		this.chipSelected = false;
		this.widened = null;
		this.chip = null;
		this.kept = [];
		this.choices = [];
		this.refresh();
	}

	private drawScope(): void {
		const chip = this.chip;
		this.clearEl?.toggleClass("is-hidden", !chip && !this.box.text);
		this.chipEl.toggleClass("is-hidden", !chip);
		this.chipEl.toggleClass("is-selected", !!chip && this.chipSelected);
		this.chipEl.toggleClass("is-pinned", !!chip && this.pinned());
		this.box.setPinned(this.pinned());
		this.chipLabel.setText(
			chip ? (this.choices.length > 1 && chip.kind ? `${chip.name} · ${chip.kind}` : chip.name) : "",
		);
		this.drawKept();
		const names = this.where().map((s) => s.name);
		this.box.placeholder = chip ? `Search in ${joinNames(names, this.joinAll())}…` : this.host.placeholder;
		const hint = !chip ? this.typing.hint : undefined;
		this.ihintEl.toggleClass("is-hidden", !hint);
		this.ihintEl.empty();
		if (hint) {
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
		if (f)
			this.box.place("fix", [[f.from, f.from + f.wrong.length]], ([at]) => {
				if (!at) return;
				this.fixEl.style.left = `${at.left}px`;
				this.fixEl.style.width = `${at.width}px`;
			});
		const s = this.typing.suggest;
		this.ghostEl.toggleClass("is-hidden", !s);
		if (!s) return;
		this.box.place("ghost", [[s.at, s.at + s.name.length]], ([at]) => {
			if (!at) return;
			this.ghostEl.style.left = `${at.left - 5}px`;
			this.ghostEl.style.width = `${at.width + 10}px`;
		});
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
			this.footer(this.box.text);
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
		return this.filtersNow().length ? { filters: true } : {};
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
		this.footers++;
		if (this.help && this.helpHasKeys()) {
			const h = this.help.hints();
			if (h.sig !== this.footSig) {
				this.footSig = h.sig;
				this.showHints(h.hints, true);
			}
			return;
		}
		if (this.wnSelected && !this.ac && !this.actPanel) {
			// What Esc does now, as its handler decides: help first, then the search, then the window.
			const esc = this.help?.shown
				? "Close help"
				: !this.behind.size && (this.box.text || this.chip)
					? "Clear"
					: "Close";
			const hints: Array<[string, string]> = [
				[this.lab("open"), "What's new"],
				["↑↓", "Choose"],
				["Esc", esc],
			];
			const entry = this.help?.entry();
			let sig = hints.map((h) => h.join("\u0000")).join("\u0001");
			if (entry) sig += `\u0001${entry[0]}\u0000${entry[1]}`;
			if (sig === this.footSig) return;
			this.footSig = sig;
			this.showHints(hints, true, entry);
			return;
		}
		if (this.explainPane?.shown && !this.ac && !this.actPanel) {
			this.footerExplain();
			return;
		}
		const hints: Array<[string, string]> = this.ac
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
				: this.host.hints(this.noteName(text), this.hintState());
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
		const entry = !this.ac ? this.help?.entry() : undefined;
		// The same hints as already shown: nothing to draw again (and a bar that was slid stays where it is).
		let sig = hints.map((h) => `${h[0]}\u0000${h[1]}`).join("\u0001");
		if (entry) sig += `\u0001${entry[0]}\u0000${entry[1]}`;
		if (sig === this.footSig) return;
		this.footSig = sig;
		this.showHints(hints, true, entry);
	}

	/** Show these hints in the footer, with the settings button or without it. */
	private showHints(keys: ReadonlyArray<Hint>, settings: boolean, last?: Hint): void {
		this.footEl.toggleClass("no-settings", !settings);
		this.hints.set(keys, last);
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
		if (this.box.from !== this.box.to) return true;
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

	/** The row offering What's new: one element above the list, made once with the window, outside its rows. */
	private drawWhatsNew(parent: HTMLElement, wn: { version: string; line: string }): void {
		const box = parent.createDiv({
			cls: "jet-wnrs",
			attr: { id: "jet-wn-offers", role: "listbox", "aria-label": "What's new" },
		});
		const row = box.createDiv({
			cls: "jet-wnr",
			attr: {
				id: "jet-wn-offer",
				role: "option",
				"aria-selected": "false",
				"aria-label": `What's new in ${wn.version}: ${wn.line}`,
			},
		});
		// The icons are drawn by the row's own styles (a mask each): an SVG's paths would be matched against every
		// svg and path rule of Obsidian and its theme in the window that offers the row.
		row.createSpan({ cls: "jet-wnr-ic", attr: { "aria-hidden": "true" } });
		const t = row.createSpan({ cls: "jet-wnr-t" });
		t.createEl("b", { cls: "jet-wnr-v", text: wn.version });
		t.appendText(` · ${wn.line}`);
		row.createSpan({
			cls: "jet-wnr-x",
			attr: { role: "button", "aria-label": "Hide until the next update" },
		});
		row.addEventListener("mousedown", (e) => e.preventDefault());
		row.addEventListener("click", (e) => {
			if ((e.target as HTMLElement).closest(".jet-wnr-x")) {
				e.stopPropagation();
				this.hideWhatsNew();
				return;
			}
			this.openWhatsNew();
		});
		this.wnRow = row;
	}

	private selectWhatsNew(on: boolean): void {
		const row = this.wnRow;
		if (!row) return;
		this.wnSelected = on;
		row.toggleClass("is-selected", on);
		row.setAttr("aria-selected", String(on));
		if (on) {
			// No note is selected, so the preview lets go of the last one.
			this.select(-1);
			this.box.setActive(row.id);
		} else if (this.box.active === row.id) this.box.setActive(null);
		this.footer(this.box.text);
	}

	/** Jet closes first, so nothing of its closing (Obsidian giving the keys back) reaches What's new. */
	private openWhatsNew(): void {
		this.close();
		this.host.whatsNew?.("open");
	}

	/** Something else takes the keys (a chip, a filter, Explain): a chosen row goes back to the first result. */
	private releaseWhatsNew(): void {
		if (!this.wnSelected) return;
		this.selectWhatsNew(false);
		this.select(this.entries.findIndex(selectable));
	}

	/** × : the row goes, until the next update; the selection goes back to the first result. */
	private hideWhatsNew(): void {
		const was = this.wnSelected;
		this.selectWhatsNew(false);
		this.wnRow?.parentElement?.remove();
		this.wnRow = null;
		this.box.setControls("jet-list");
		this.host.whatsNew?.("hide");
		if (was) this.select(this.entries.findIndex(selectable));
	}

	private select(i: number, scroll = true): void {
		// A result chosen (keys, the pointer, a jump): the row above the list lets go.
		if (i >= 0 && this.wnSelected) this.selectWhatsNew(false);
		const prev = this.pool[this.selected];
		prev?.removeClass("is-selected");
		prev?.setAttr("aria-selected", "false");
		this.selected = i;
		const e = this.entries[i];
		const el = this.pool[i];
		if (!e || !el || !selectable(e)) {
			this.selectedKey = null;
			this.box.setActive(null);
			// No note selected: the preview lets go of the last one.
			this.schedulePreview();
			this.explainSelect();
			return;
		}
		this.selectedKey = keyOf(e);
		this.schedulePreview();
		this.explainSelect();
		// A file's keys differ from a note's (open at page, more pages): the footer follows the row.
		if (!this.actPanel) this.footer(this.box.text);
		el.addClass("is-selected");
		el.setAttr("aria-selected", "true");
		this.box.setActive(el.id);
		if (scroll) el.scrollIntoView({ block: "nearest" });
	}

	/** Help takes the list's place (the preview off, or the window narrow) rather than sitting beside it. */
	private helpCovers(): boolean {
		return !this.host.previewOn() || this.modalEl.hasClass("is-narrow");
	}

	private move(step: number): void {
		this.bar?.hide();
		const n = this.entries.length;
		// The row above the list: ↑ from the first result reaches it; from it, ↓ is the first result and ↑ the last.
		// Not while Explain is open (it may hide the row, and it has its own keys), nor while help takes the list's
		// place, the row with it.
		if (this.wnRow && !this.explainPane?.shown && !(this.help?.shown && this.helpCovers())) {
			const first = this.entries.findIndex(selectable);
			if (this.wnSelected) {
				this.selectWhatsNew(false);
				let last = -1;
				for (let k = n - 1; k >= 0 && last < 0; k--)
					if (this.entries[k] && selectable(this.entries[k] as Entry)) last = k;
				const to = step > 0 ? first : last;
				if (to >= 0) {
					this.moved = true;
					this.select(to);
				}
				return;
			}
			if (step < 0 && (this.selected === first || first < 0)) {
				this.moved = true;
				this.selectWhatsNew(true);
				return;
			}
		}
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
	/**
	 * ↵ (or a key that opens as ↵ does): the piece being typed is finished first. When that changes the search,
	 * the selected row of the search that holds it opens, once it is painted.
	 */
	private openByKey(how: OpenHow): void {
		if (this.finishTyping()) {
			// It waits a moment at most: a row that comes later (a file found late) is not opened by itself.
			this.openOnPaint = { how, seq: -1, until: Date.now() + OPEN_WAIT_MS };
			this.refresh();
			// Not painted yet: it waits for this search's rows.
			if (this.openOnPaint) this.openOnPaint.seq = this.listSeq;
		} else this.choose(how);
	}

	/** The piece being typed is finished where it stands; true when the search reads otherwise now. */
	private finishTyping(): boolean {
		if (!this.box.read?.typing) return false;
		const before = JSON.stringify(this.planNow());
		this.box.finish();
		return JSON.stringify(this.planNow()) !== before;
	}

	private choose(how: OpenHow, i = this.selected): void {
		if (this.wnSelected && i === this.selected) {
			this.openWhatsNew();
			return;
		}
		const e = this.entries[i];
		if (!e) return;
		if (e.type === "search") {
			this.box.edit({ from: 0, to: this.box.text.length, insert: e.query });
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
			if (this.help?.shown && (this.help.keys || !this.ac)) {
				this.help.close();
				return false;
			}
			if (this.ac) {
				this.acClosedFor = this.box.text.slice(this.ac.from, this.ac.to);
				this.closeAC();
				return false;
			}
			if (this.box.chosen) {
				this.box.choose(null);
				return false;
			}
			if (this.chipSelected) {
				this.chipSelected = false;
				this.hideCard();
				this.drawScope();
				this.footer(this.box.text);
			}
			// Results opened in the background: Esc closes, the search kept as it is (it is remembered).
			else if (this.behind.size) this.close();
			else if (this.box.text || this.chip) this.clearAll();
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
			const s = this.typing.suggest;
			const here = this.hereScope();
			switch (tabRow(this.tabFacts(here))) {
				case "value":
					this.acceptAC();
					return false;
				case "explain":
					this.explainPane?.cycle(1);
					return false;
				case "date-fix":
					this.fixDate();
					return false;
				// Two names joined by a word: both scopes, beside the ones on (the word is theirs, not an offer).
				case "scope-pair":
					if (this.typing.pair) this.applyPair(this.typing.pair);
					return false;
				// `or` between plain words only: brackets around the search make it join.
				case "brackets":
					this.bracketOffer();
					return false;
				case "key-fix":
					this.applyFix();
					return false;
				// A file with other pages that hold the words: ⇥ shows them under it (again: hides them).
				case "pages":
					this.toggleMorePages();
					return false;
				case "cycle-scope":
					if (this.choices.length < 2) return;
					this.cycle(1);
					return false;
				// Nothing typed: the open note's scope (the empty state's first chip).
				case "here":
					if (here) this.applyChip(here, "");
					return false;
				case "suggest":
					if (!s) return;
					// After a joining word: added beside the scopes on, every scope joined so.
					if (s.join) this.scopeJoin = s.join;
					this.applyChip(s.scope, s.rest, [s.scope, ...s.others], s.join ? "add" : this.another());
					return false;
				case "hint":
					if (this.typing.hint)
						this.applyChip(this.typing.hint, "", [this.typing.hint, ...(this.typing.hintOthers ?? [])]);
					return false;
				case null:
					return;
			}
		});
		// ⌫ at the start selects the chip, then removes it; ← at the start opens its card.
		this.scope.register([], "Backspace", (e) => {
			// In the ⌘K panel's box, ⌫ edits that box, not the search's chips.
			if (this.actPanel) return;
			// ⌫ goes to the box: the keys are its again.
			this.help?.release();
			if (e.isComposing) return;
			// A selected chip turns back into its text, being typed; ⌫ right after a chip (or a space past it)
			// selects it.
			if (this.box.chosen) {
				this.box.unchip();
				this.refresh();
				return false;
			}
			const behind = this.box.chipBehind();
			if (behind) {
				this.releaseWhatsNew();
				this.chipSelected = false;
				this.box.choose(behind.from);
				return false;
			}
			if (!this.atStart()) return;
			// No note in all the scopes: notes in any of them.
			if (this.joinEmpty()) {
				this.scopeJoin = "or";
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
				this.releaseWhatsNew();
				this.chipSelected = true;
				this.drawScope();
				this.footer(this.box.text);
			} else this.removeChip(true);
			return false;
		});
		this.scope.register(["Mod"], "Backspace", (e) => {
			if (this.actPanel || e.isComposing) return;
			return this.removeChosen() ? false : undefined;
		});
		this.scope.register([], "ArrowLeft", (e) => {
			if (this.helpHasKeys()) {
				this.help?.cycle(-1);
				return false;
			}
			if (this.actPanel || e.isComposing || !this.chip || !this.atStart()) return;
			this.releaseWhatsNew();
			this.chipSelected = true;
			this.drawScope();
			this.showCard();
			this.footer(this.box.text);
			return false;
		});
		this.scope.register([], "ArrowDown", (e) => {
			if (e.isComposing || this.findingNote(e)) return;
			if (this.actPanel) {
				this.moveAction(1);
				return false;
			}
			if (this.helpHasKeys()) {
				this.help?.move(1);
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
			if (this.helpHasKeys()) {
				this.help?.move(-1);
				return false;
			}
			if (this.ac) {
				this.acIndex = (this.acIndex - 1 + this.ac.items.length) % this.ac.items.length;
				this.drawAC();
			} else this.move(-1);
			return false;
		});
		this.scope.register(["Ctrl"], "n", () => {
			if (this.helpHasKeys()) this.help?.move(1);
			else if (this.actPanel) this.moveAction(1);
			else this.move(1);
			return false;
		});
		this.scope.register(["Ctrl"], "p", () => {
			if (this.helpHasKeys()) this.help?.move(-1);
			else if (this.actPanel) this.moveAction(-1);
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
		reg("open", (e) => {
			if (e.isComposing) return false;
			if (this.findingNote(e)) return;
			if (this.helpHasKeys() && plainEnter(e)) {
				this.help?.tryRow();
				return false;
			}
			if (this.actPanel) this.runAction();
			else if (this.ac) this.acceptAC();
			else this.openByKey("default");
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
				if (this.helpHasKeys()) this.help?.tryRow();
				else if (this.actPanel) this.runAction();
				else if (this.ac) this.acceptAC();
				else return;
				return false;
			});
		reg("openOther", () => {
			this.openByKey("other");
			return false;
		});
		reg("split", () => {
			this.openByKey("split");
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
			if (!this.help) return;
			this.help.toggle();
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
			const text = this.noteName(this.box.text);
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
				this.openByKey("window");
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
		// Explain takes help's place, and the row's: it explains the first result.
		if (this.help?.shown) this.help.close();
		this.releaseWhatsNew();
		const e = this.entries[this.selected];
		const { mode, both } = this.explainMode();
		this.modalEl.addClass("is-explaining");
		pane.open(e?.type === "item" ? { path: e.path, name: e.title } : null, mode, both);
		this.footer(this.box.text);
	}

	private closeExplain(): void {
		this.explainPane?.close();
		this.modalEl.removeClass("is-explaining");
		// The preview comes back on the selected row.
		this.preview.path = null;
		this.schedulePreview();
		this.box.focus();
		this.footer(this.box.text);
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
		if (!this.help || !isTap(k) || k.key !== key || !this.helpKey() || this.actPanel) return false;
		this.help.toggle();
		return true;
	}

	/** Help has the keys now (the ⌘K panel takes them while it is open). */
	private helpHasKeys(): boolean {
		return !!this.help?.keys;
	}

	/** Help's key as the hints write it; none when it is a tap of the key whose double tap opens Jet. */
	private helpKey(): string {
		const k = this.k.help;
		return isTap(k) && this.tap !== null && this.tap === tapLabel(k.key as TapKey) ? "" : this.lab("help");
	}

	/** What help needs of this window. */
	private helpWindow(source: HelpSource, body: HTMLElement): ConstructorParameters<typeof HelpControl>[0] {
		return {
			source,
			body,
			content: this.contentEl,
			foot: this.footEl,
			modal: this.modalEl,
			box: this.box,
			scope: this.scope,
			busy: () => !!this.actPanel,
			key: (a) => this.lab(a),
			helpKey: () => this.helpKey(),
			has: () => ({
				files: !!this.host.files,
				meaning: !!this.host.meaning?.available(),
				nth: this.nth?.keys ?? null,
			}),
			refresh: () => this.refresh(),
			footer: () => this.footer(this.box.text),
			opening: () => {
				if (this.explainPane?.shown) this.closeExplain();
				this.closeAC();
			},
			closed: () => {
				this.preview.path = null;
				this.schedulePreview();
				this.box.focus();
				this.footer(this.box.text);
			},
			covers: () => this.helpCovers(),
			scopeOp: () => this.scopeOp(),
		};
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
		this.box.focus();
		this.footer(this.box.text);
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
		return this.box.from === 0 && this.box.to === 0;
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

/** ↵ alone (help's Try), not a key held with it. */
const plainEnter = (e: KeyboardEvent): boolean =>
	e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;

/** Keys the chip handles itself; any other key unselects it. */
const CHIP_KEYS = new Set(["Backspace", "ArrowLeft", "Escape", "Tab", "Shift", "Meta", "Alt", "Control"]);

/** The reader's context for each host's filters (the keys are asked as the text is read, so it stays right). */
const READERS = new WeakMap<NonNullable<ModalHost["filters"]>, ReaderContext>();

/** The list while a filter being typed is all the box holds. */
const WAITING = "Searched once the filter is finished";

/** How long ↵ on a piece being typed waits for the first row of the search that holds it. */
const OPEN_WAIT_MS = 1500;

/** The same filters, in the same order (a list asked for them again would be the same). */
const sameFilters = (a: readonly Filter[], b: readonly Filter[]): boolean =>
	a.length === b.length && JSON.stringify(a) === JSON.stringify(b);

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

/**
 * The scopes a text offers, without a name that is part of the search's expression: one inside brackets, or one
 * side of an `or` that joins (`#home or health`). ⇥ and Auto never take such words out, as what is left would
 * read otherwise. A name beside brackets or beside an `and` is offered as anywhere else, and a scope written as
 * one (`in:Home`, `@Home`, as a recent search keeps it) applies wherever it is.
 */
const offeredScopes = (t: Typed, r: Read | null): Typed => {
	if (!r || (!t.suggest && !t.pair)) return t;
	const ts = r.tokens;
	const joins = (x: Token | undefined): boolean => x?.t === "join" && x.op === "or" && x.state === "on";
	const held = (from: number, to: number): boolean => {
		const first = ts.findIndex((x) => x.from < to && from < x.to);
		if (first < 0) return false;
		let last = first;
		while (ts[last + 1] && (ts[last + 1] as Token).from < to) last++;
		return (
			ts.slice(first, last + 1).some((x) => x.depth > 0 || x.t === "open" || x.t === "close") ||
			joins(beside(ts, first, -1)) ||
			joins(beside(ts, last, 1))
		);
	};
	const { applied, suggest, pair, op, auto } = t;
	const name = !!suggest && !held(suggest.at, suggest.at + suggest.name.length);
	const both = !!pair && !held(pair.at, pair.to);
	return {
		...(applied ? { applied } : {}),
		...(name ? { suggest, ...(auto ? { auto } : {}) } : {}),
		...(both ? { pair } : {}),
		// The tinted joining word: the pair's, else the one before the name.
		...(op && (pair ? both : name) ? { op } : {}),
	};
};

/**
 * The search a reading of the box runs: its words to rank by and its filters (each either-or chip one of them),
 * or why it does not run (a choice it cannot search, more choices than it holds). A miss does not stop it: the
 * line says it, and its words are searched.
 */
type Plan = { t: "query"; text: string; filters: Filter[] } | { t: "stop"; says: string; detail?: string };

const planOf = (r: Read, resolve: (f: Filter) => Filter): Plan => {
	const p = hostPlan(r);
	switch (p.t) {
		case "query": {
			const chips = p.query.chips.map(eitherOf).filter((c): c is Filter => !!c);
			return { t: "query", text: p.query.text, filters: [...p.query.filters, ...chips].map(resolve) };
		}
		case "too-many":
			return {
				t: "stop",
				says: "Too many choices to search at once",
				detail: "Take a few words or choices out, or join fewer with or",
			};
		case "unsupported":
			return p.why === "left-out word in a choice"
				? {
						t: "stop",
						says: "A left-out word can't be one of the choices",
						detail: "Put it beside the brackets: -draft (invoice or receipt)",
					}
				: {
						t: "stop",
						says: "Title only can't be one of the choices",
						detail: "Put title:only beside the brackets",
					};
	}
};

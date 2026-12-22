/**
 * What the window asks of the pins, the lower ranks and the quick actions: how the search applied them,
 * a row's actions, and running them through the keeper.
 */
import type { JetSettings } from "../data";
import type { NoteAction, Sort } from "../modal/jet-modal";
import { type QuickAction, quickOf, resolveSlots } from "../quick/pool";
import { lowerActions, rankActions, RANK_ACTIONS, runRankAction } from "./actions";
import type { PinKeeper } from "./keeper";
import { rankedIn, type Ranks } from "./ranks";

export type PinsHost = {
	/** The pins and lower ranks as the last search applied them: to a note (`file` false) or to a file. */
	view(file: boolean): Ranks | null;
	/** A search in this order ranks by the pins and lower ranks (else it gives the plain results). */
	rankedIn(order: Sort): boolean;
	/**
	 * A change of order ranks the results otherwise (pins or lower ranks in force, in Best match only, to or
	 * from Best match): the search is asked again, since the plain results can keep other notes and files.
	 */
	asksAgain(from: Sort, to: Sort): boolean;
	/** The quick actions, slot by slot, the empty slots closed up. */
	quick(): QuickAction[];
	/** Pin, then Rank lower: ⌘K's rows for them. */
	actions(path: string): NoteAction[];
	/** The Rank lower rows alone (the bar's ⤓ menu). */
	lower(path: string): NoteAction[];
	pinned(path: string): boolean;
	/** Ranked lower, by itself or by its folder (and not pinned). */
	lowered(path: string): boolean;
	/** The pinned notes and files, in the order they were pinned (the empty box lists them). */
	list(): readonly string[];
	/** Run a Pin or Rank lower action; false for any other. */
	run(id: string, path: string): boolean;
};

const isNote = (path: string): boolean => path.toLowerCase().endsWith(".md");

export const pinsHost = (d: {
	keeper: PinKeeper;
	settings(): JetSettings;
	notesView(): Ranks | null;
	filesView(): Ranks | null;
	/** A new window can be opened (the desktop app). */
	windows: boolean;
}): PinsHost => ({
	view: (file) => (file ? d.filesView() : d.notesView()),
	rankedIn: (order) => rankedIn(order, d.settings().ranksApply),
	asksAgain: (from, to) =>
		(!!d.notesView() || !!d.filesView()) &&
		rankedIn(from, d.settings().ranksApply) !== rankedIn(to, d.settings().ranksApply),
	quick: () =>
		resolveSlots(d.settings().quick).flatMap((id) => {
			const a = id ? quickOf(id) : undefined;
			if (!a || (a.id === "window" && !d.windows)) return [];
			// As ⌘K names it: Open in the same tab when new tabs are the default.
			return [a.id === "other" && d.settings().newTab ? { ...a, label: "Open in the same tab" } : a];
		}),
	actions: (path) => rankActions(d.keeper.ranks, path, isNote(path)),
	lower: (path) => lowerActions(d.keeper.ranks, path, isNote(path)),
	pinned: (path) => d.keeper.ranks?.pinned(path) ?? false,
	lowered: (path) => !!d.keeper.ranks?.lowerOf(path),
	list: () => d.settings().ranks.pinned,
	run: (id, path) => RANK_ACTIONS.has(id) && runRankAction(d.keeper, d.keeper.ranks, id, path),
});

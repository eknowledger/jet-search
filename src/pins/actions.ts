/**
 * A row's Pin and Rank lower actions: ⌘K lists them, and the bar's ⤓ menu shows the Rank lower ones by
 * their short names. Pure, but for running them, which goes to the keeper.
 */
import type { NoteAction } from "../modal/jet-modal";
import { folderName, folderOf, type Ranks, topFolder } from "./ranks";

/** The ids of these actions: after one, the list orders again with the same row selected. */
export const RANK_ACTIONS: ReadonlySet<string> = new Set([
	"pin",
	"lower-note",
	"lower-folder",
	"lower-top",
	"lower-normal",
]);

/** The Rank lower actions of a row (no Pin), for the bar's menu and ⋯. */
export const lowerActions = (ranks: Ranks | null, path: string, note: boolean): NoteAction[] => {
	const why = ranks?.lowerOf(path) ?? null;
	const normal = (label: string): NoteAction => ({
		id: "lower-normal",
		label,
		menu: label,
		icon: "arrow-up-from-line",
		group: 2,
	});
	if (why) return [normal("note" in why ? "Rank normally" : `Rank “${folderName(why.folder)}” normally`)];
	// A pinned note in a lowered folder: that folder can come back, and lowering it or a folder inside it does nothing.
	const held = ranks?.folderHolding(path) ?? null;
	const own = folderOf(path);
	const top = topFolder(path);
	const lowerable = (f: string): boolean => !!f && !(held && (f === held || f.startsWith(`${held}/`)));
	const folder = (id: string, f: string): NoteAction => ({
		id,
		label: `Rank “${folderName(f)}” lower`,
		menu: `Folder “${folderName(f)}”`,
		icon: "folder",
		group: 2,
	});
	return [
		{
			id: "lower-note",
			label: note ? "Rank this note lower" : "Rank this file lower",
			menu: note ? "This note" : "This file",
			icon: "arrow-down-to-line",
			group: 2,
		},
		// The note's own folder, then its top folder; one when they are the same, none at the vault's top.
		...(lowerable(own) ? [folder("lower-folder", own)] : []),
		...(lowerable(top) && top !== own ? [folder("lower-top", top)] : []),
		...(held ? [normal(`Rank “${folderName(held)}” normally`)] : []),
	];
};

/** Pin or Unpin, then the Rank lower actions: ⌘K's rows for them. */
export const rankActions = (ranks: Ranks | null, path: string, note: boolean): NoteAction[] => {
	const pinned = ranks?.pinned(path) ?? false;
	return [
		{
			id: "pin",
			label: pinned ? "Unpin" : "Pin in Jet's results",
			menu: pinned ? "Unpin" : "Pin",
			icon: pinned ? "pin-off" : "pin",
			group: 2,
		},
		...lowerActions(ranks, path, note),
	];
};

/** What the keeper does for these actions. */
export type RankChanges = {
	pin(path: string, on: boolean): void;
	lowerNote(path: string, on: boolean): void;
	lowerFolder(folder: string, on: boolean): void;
};

/** Run one of these actions on a row; false for any other id. */
export const runRankAction = (keeper: RankChanges, ranks: Ranks | null, id: string, path: string): boolean => {
	switch (id) {
		case "pin":
			keeper.pin(path, !(ranks?.pinned(path) ?? false));
			return true;
		case "lower-note":
			keeper.lowerNote(path, true);
			return true;
		case "lower-folder":
			keeper.lowerFolder(folderOf(path), true);
			return true;
		case "lower-top":
			keeper.lowerFolder(topFolder(path), true);
			return true;
		case "lower-normal": {
			const held = ranks?.folderHolding(path) ?? null;
			const why = ranks?.lowerOf(path) ?? (held ? { folder: held } : null);
			if (why && "note" in why) keeper.lowerNote(path, false);
			else if (why) keeper.lowerFolder(why.folder, false);
			return true;
		}
		default:
			return false;
	}
};

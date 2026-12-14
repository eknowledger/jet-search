/**
 * The open tabs, read from the workspace for ./choose: when Jet's window opens, again on a layout change or
 * a move to another tab while it is open, and when a result is opened or a ⌘K action runs.
 */
import { type App, FileView, type WorkspaceLeaf } from "obsidian";
import { leafActiveTime } from "../internals";
import type { Here, TabFact } from "./choose";

/**
 * Obsidian's views that follow the active note rather than open one (their state names a file too). A
 * deferred tab of one of these does not count; a loaded one says so itself (`navigation` is false). A
 * plugin's own such view counts while deferred, and stops counting once loaded.
 */
const FOLLOWERS: ReadonlySet<string> = new Set([
	"backlink",
	"outgoing-link",
	"localgraph",
	"outline",
	"footnotes",
	"file-properties",
]);

/** Every tab that shows a note or file: the main area, pop-outs and (marked) the sidebars. */
export const tabFacts = (app: App): TabFact<WorkspaceLeaf>[] => {
	const ws = app.workspace;
	const out: TabFact<WorkspaceLeaf>[] = [];
	ws.iterateAllLeaves((leaf) => {
		const path = pathOf(leaf);
		if (!path) return;
		const root = leaf.getRoot();
		out.push({
			leaf,
			path,
			side: root === ws.leftSplit || root === ws.rightSplit,
			win: leaf.getContainer()?.win ?? null,
			at: leafActiveTime(leaf),
		});
	});
	return out;
};

/** The tab you are in (the last one used in the main area or a pop-out) and its window. */
export const hereOf = (app: App): Here<WorkspaceLeaf> => {
	const leaf = app.workspace.getMostRecentLeaf();
	return { leaf, win: leaf?.getContainer()?.win ?? null };
};

/**
 * The note or file a tab shows, "" for none. A deferred tab (in the background since Obsidian started)
 * has no view yet: its saved state says the file and the view, any view but one that follows the active
 * note (a plugin's board or drawing holds its note too). A loaded tab counts when its view opens files.
 */
const pathOf = (leaf: WorkspaceLeaf): string => {
	if (leaf.isDeferred) {
		const vs = leaf.getViewState();
		const file: unknown = vs.state?.file;
		return typeof file === "string" && !FOLLOWERS.has(vs.type) ? file : "";
	}
	const v = leaf.view;
	return v instanceof FileView && v.navigation && v.file ? v.file.path : "";
};

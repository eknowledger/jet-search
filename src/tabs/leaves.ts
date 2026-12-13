/** The open tabs, read from the workspace for ./choose: once when Jet's window opens, and on a layout change. */
import { type App, FileView, type WorkspaceLeaf } from "obsidian";
import { leafActiveTime, viewTypeOf } from "../internals";
import type { Here, TabFact } from "./choose";

/** Every tab that shows a note or file: the main area, pop-outs and (marked) the sidebars. */
export const tabFacts = (app: App): TabFact<WorkspaceLeaf>[] => {
	const ws = app.workspace;
	const out: TabFact<WorkspaceLeaf>[] = [];
	ws.iterateAllLeaves((leaf) => {
		const path = pathOf(app, leaf);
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
 * has no view yet: its saved state says the file, and its view type must be the one that file opens in.
 * A loaded tab counts when its view opens files (not one that follows the active note).
 */
const pathOf = (app: App, leaf: WorkspaceLeaf): string => {
	if (leaf.isDeferred) {
		const vs = leaf.getViewState();
		const file: unknown = vs.state?.file;
		if (typeof file !== "string" || !file) return "";
		const dot = file.lastIndexOf(".");
		const want = viewTypeOf(app, dot < 0 ? "" : file.slice(dot + 1).toLowerCase());
		return want === null || want === vs.type ? file : "";
	}
	const v = leaf.view;
	return v instanceof FileView && v.navigation && v.file ? v.file.path : "";
};

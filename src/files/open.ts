import { type App, type PaneType, TFile } from "obsidian";

/**
 * Open a file at the unit a hit found: a PDF at its page (Obsidian's PDF view takes the subpath
 * `#page=N`), any other kind at its start (its own view, or the system's app for kinds Obsidian does not
 * show). `n` is the unit number of the hit (0 is the name and properties: the file's start).
 */

/** The subpath that opens a file of this kind at unit `n`, if any. */
export const pageSubpath = (kind: string, n: number): string | undefined =>
	kind === "pdf" && n > 0 ? `#page=${Math.floor(n)}` : undefined;

/** The link text for the hit (path plus subpath), as a wikilink would name it. */
export const openTarget = (path: string, kind: string, n: number): string => `${path}${pageSubpath(kind, n) ?? ""}`;

/** Open the file at the hit's unit; false when the file is gone. `how` as `workspace.getLeaf`. */
export const openFileAt = async (
	app: App,
	path: string,
	kind: string,
	n: number,
	how: PaneType | boolean = false,
): Promise<boolean> => {
	const f = app.vault.getFileByPath(path);
	if (!(f instanceof TFile)) return false;
	const subpath = pageSubpath(kind, n);
	await app.workspace.getLeaf(how).openFile(f, subpath ? { eState: { subpath } } : undefined);
	return true;
};

/**
 * The open tabs while Jet's window is open: read once as it opens, again only when the layout changes or
 * you go to another tab.
 */
import type { App, EventRef } from "obsidian";
import { EMPTY_SNAPSHOT, type OpenSnapshot, openSnapshot, switches } from "./choose";
import { hereOf, tabFacts } from "./leaves";

/** What the result list asks: a lookup per row, never a walk of the workspace. */
export type OpenTabs = {
	/**
	 * Read the tabs now, and again on each layout change or move to another tab (then `changed`), until the
	 * returned stop.
	 */
	watch(changed: () => void): () => void;
	/** How many tabs (main area and pop-outs) show this note or file. */
	count(path: string): number;
	/** ↵ on it would bring another tab forward (it is open, and not in the tab you are in). */
	switches(path: string): boolean;
};

export class TabWatch implements OpenTabs {
	private snap: OpenSnapshot = EMPTY_SNAPSHOT;

	constructor(private readonly app: App) {}

	watch(changed: () => void): () => void {
		const { workspace, vault } = this.app;
		const again = (): void => {
			this.read();
			changed();
		};
		this.read();
		// Closing a tab or a pop-out changes the layout. A rename keeps the tab but changes the path it shows:
		// read again only when a tab showed the old path.
		const layout: EventRef = workspace.on("layout-change", again);
		const renamed: EventRef = vault.on("rename", (_file, old) => {
			if (this.snap.counts.has(old)) again();
		});
		// Going to another tab, a pop-out's too, changes which result ↵ switches for; focus that stays in the
		// same tab changes nothing to tell.
		const moved: EventRef = workspace.on("active-leaf-change", () => {
			const was = this.snap.here;
			this.read();
			if (this.snap.here !== was) changed();
		});
		return () => {
			workspace.offref(layout);
			workspace.offref(moved);
			vault.offref(renamed);
			this.snap = EMPTY_SNAPSHOT;
		};
	}

	count(path: string): number {
		return this.snap.counts.get(path) ?? 0;
	}

	switches(path: string): boolean {
		return switches(this.snap, path);
	}

	private read(): void {
		this.snap = openSnapshot(tabFacts(this.app), hereOf(this.app).leaf);
	}
}

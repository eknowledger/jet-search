/** A fake workspace for Jet's host: tabs, the tab you are in, and a record of what was asked of it. */
import { App, FileView, MarkdownView, TFile } from "obsidian";
import { type JetData, normalizeData } from "../src/data";
import { JetHost } from "../src/host";
import type { Search } from "../src/search";
import { notesSearched } from "./searched-notes";

export const KITCHEN = "Projects/Kitchen Renovation.md";
export const TILES = "Projects/Floor tiles.md";
export const MANUAL = "Manuals/Oven.pdf";
export const MAIN_WIN = { name: "main window" };
export const POP_WIN = { name: "pop-out" };
export const SAVED = "Intro\nThe tiles for the floor\n";
/** A document the system's app opens, a picture Obsidian shows, and a script Jet never hands on. */
export const QUOTE = "Projects/Tiler quote.docx";
export const PHOTO = "Projects/Hallway.png";
export const SCRIPT = "Projects/clean.command";

/** A tab: what it shows, its window, and what was asked of it. */
export class Leaf {
	readonly calls: string[] = [];
	/** The editor's text: the saved file's, or more when typed and not saved yet. */
	buffer = SAVED;
	readonly isDeferred = false;
	readonly view: FileView & {
		getMode: () => string;
		editor: { setSelection(a: unknown, b: unknown): void; scrollIntoView(): void; getValue(): string };
	};
	constructor(
		path: string,
		readonly win: unknown = MAIN_WIN,
		readonly activeTime = 0,
	) {
		const v = new MarkdownView() as Leaf["view"];
		v.file = new TFile(path);
		v.getMode = () => "source";
		v.editor = {
			setSelection: (a, b) => void this.calls.push(`select ${JSON.stringify([a, b])}`),
			scrollIntoView: () => {},
			getValue: () => this.buffer,
		};
		this.view = v;
	}
	getRoot(): unknown {
		return { r: "root" };
	}
	getContainer(): { win: unknown } {
		return { win: this.win };
	}
	getViewState(): { type: string; state: Record<string, unknown> } {
		return { type: "markdown", state: { file: this.view.file?.path } };
	}
	openFile(f: TFile, state?: unknown): Promise<void> {
		this.calls.push(`openFile ${f.path}${state ? ` ${JSON.stringify(state)}` : ""}`);
		return Promise.resolve();
	}
}

/** Jet's host over a workspace with these tabs; `here` is the tab you are in. */
export const setup = (leaves: Leaf[], here: Leaf | null, settings: Partial<JetData["settings"]> = {}) => {
	const app = new App();
	for (const p of [KITCHEN, TILES, MANUAL, QUOTE, PHOTO, SCRIPT]) app.vault.files.set(p, new TFile(p));
	app.vault.cachedRead = async () => SAVED;
	const asked: string[] = [];
	const ws = app.workspace as unknown as Record<string, unknown>;
	ws.iterateAllLeaves = (cb: (l: Leaf) => void) => leaves.forEach(cb);
	ws.getMostRecentLeaf = () => here;
	ws.revealLeaf = async (l: Leaf) => void asked.push(`reveal ${leaves.indexOf(l)}`);
	// The active view: the tab you are in, or a sidebar when focus is there; what an action then works on.
	const focus = { leaf: here as Leaf | null };
	const SIDEBAR = new Leaf(TILES);
	// As Jet's window does as it closes, right after a result is opened or an action runs (before anything
	// they wait for): focus back where it was when Jet opened, here a sidebar's search box.
	const closeFromSidebar = () => void (focus.leaf = SIDEBAR);
	ws.setActiveLeaf = (l: Leaf, p: unknown) => {
		focus.leaf = l;
		asked.push(`activate ${leaves.indexOf(l)} ${JSON.stringify(p)}`);
	};
	const newLeaf = new Leaf("");
	ws.getLeaf = (how: unknown) => {
		asked.push(`getLeaf ${String(how)}`);
		return newLeaf;
	};
	ws.openLinkText = async (link: string, _from: string, how: unknown, state?: unknown) =>
		void asked.push(`openLinkText ${link} ${String(how)}${state ? ` ${JSON.stringify(state)}` : ""}`);
	// A document handed to the system's app, and a file shown in the file explorer.
	const shell = app as unknown as Record<string, unknown>;
	shell.openWithDefaultApp = (p: string) => void asked.push(`system ${p}`);
	shell.internalPlugins = {
		getPluginById: (id: string) =>
			id === "file-explorer"
				? { instance: { revealInFolder: (f: TFile) => void asked.push(`explorer ${f.path}`) } }
				: null,
	};
	const data = normalizeData({ settings });
	const host = new JetHost(
		app as never,
		notesSearched(app as never),
		() => data,
		() => {},
		() => data.settings.newTab,
		() => ({}) as Search,
	);
	return { host, asked, newLeaf, data, app, focus, leaves, SIDEBAR, closeFromSidebar };
};

export const settle = () => new Promise((r) => setTimeout(r, 0));

import type { App, TFile } from "obsidian";
import { excluder, ignoreFilters } from "./gather";

/**
 * The notes Jet searches: the vault's notes less the folders left out in Jet's settings and Obsidian's excluded
 * files, the same rules the index keeps. Everything that lists notes on the main thread (names, headings while
 * the index is built, filters, menus' counts) asks here, so a note left out of the index is left out of them too.
 * The rules are a few strings, read at each ask; the matcher is made again only when they change.
 */
/** Nothing is left out. */
const kept = (): boolean => false;

export class SearchedNotes {
	private key: string | null = null;
	private out: ((path: string) => boolean) | null = null;

	constructor(
		private readonly app: App,
		private readonly folders: () => readonly string[],
	) {}

	/** The rules in force, as one string: a list built under other rules is built again. */
	get rules(): string {
		this.matcher();
		return this.key ?? "";
	}

	/** Whether a note is left out. */
	leftOut(path: string): boolean {
		return this.test()(path);
	}

	/** The test as the rules are now, for many paths at once (the rules read once, not once a path). */
	test(): (path: string) => boolean {
		return this.matcher() ?? kept;
	}

	/** The notes searched, from the vault's list (that list itself when nothing is left out). */
	notes(): TFile[] {
		const all = this.app.vault.getMarkdownFiles();
		const out = this.matcher();
		return out ? all.filter((f) => !out(f.path)) : all;
	}

	private matcher(): ((path: string) => boolean) | null {
		const folders = this.folders();
		const filters = ignoreFilters(this.app);
		const key = JSON.stringify([folders, filters]);
		if (key !== this.key) {
			this.key = key;
			this.out = folders.length || filters.length ? excluder(this.app, folders) : null;
		}
		return this.out;
	}
}

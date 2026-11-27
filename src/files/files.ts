import { type App, type TAbstractFile, TFile } from "obsidian";
import { excluder } from "../index/gather";
import { DocFeeder } from "./discovery/feeder";
import { DocClient } from "./worker/doc-client";
import type { DocExcerpt, DocQueryReply, DocStats } from "./worker/protocol";

/** Find files by meaning as the plugin has it: the model's id, whether long searches go by meaning, its bytes. */
export type FilesMeaningSource = { id: string; long: boolean; read: () => Promise<ArrayBuffer | null> };

/**
 * Files: search inside the vault's other files, off by default. This object exists only while Files is
 * on; with it off there is no worker, no database and no listener (the vault handlers' one branch sees
 * null). The worker starts at the first files search (or when Files is turned on); the first search of
 * a session runs the catch-up, so files changed while Obsidian was closed are found.
 */
export class JetFiles {
	readonly client = new DocClient();
	readonly feeder: DocFeeder;
	private opened: Promise<unknown> | null = null;
	private caughtUp: Promise<void> | null = null;
	/** Jet's excluded folders and Obsidian's excluded files, read again at each catch-up. */
	private excluded: ((path: string) => boolean) | null = null;
	/** Find files by meaning: on (the model to give the worker) or off (null). Asked when the worker opens. */
	meaningSource: (() => FilesMeaningSource | null) | null = null;
	/** What this worker was told about meaning ("" off and never on; "off"; or the model and opt-in). */
	private meaningSent = "";

	constructor(
		private readonly app: App,
		private readonly vaultId: string,
		excludedFolders: () => readonly string[],
	) {
		const adapter = app.vault.adapter as { getResourcePath?: (p: string) => string };
		this.feeder = new DocFeeder(
			{
				files: () => app.vault.getFiles(),
				file: (p) => app.vault.getFileByPath(p),
				url: (p) => adapter.getResourcePath?.(p) ?? p,
				excluded: (p) => (this.excluded ??= excluder(app, excludedFolders()))(p),
				timers: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (h) => window.clearTimeout(h as number) },
				now: () => Date.now(),
				yieldNow: () => new Promise((r) => window.setTimeout(r, 0)),
			},
			{
				diff: (items, done) => this.ready().then(() => this.client.call({ op: "docs:diff", items, done })),
				changed: (items) => this.ready().then(() => this.client.call({ op: "docs:changed", items })),
				deleted: (paths) => this.ready().then(() => this.client.call({ op: "docs:deleted", paths })),
				renamed: (from, to) => this.ready().then(() => this.client.call({ op: "docs:renamed", from, to })),
			},
		);
		// A new worker (first use, or after a crash or sleep) opens the index and catches up again.
		this.client.onStart = () => {
			this.opened = null;
			this.caughtUp = null;
			this.meaningSent = "";
		};
		this.client.onCrash = () => {
			this.opened = null;
			this.caughtUp = null;
		};
	}

	/** The vault handlers' branch: a created, modified or deleted file. */
	touch(f: TAbstractFile, op: "upsert" | "delete"): void {
		if (f instanceof TFile) this.feeder.touch(f.path, f.extension, op);
	}

	rename(f: TAbstractFile, old: string): void {
		if (f instanceof TFile) this.feeder.rename(f.path, f.extension, old);
	}

	/** The worker started and its index open (once per worker). */
	private ready(): Promise<unknown> {
		if (!this.client.running) {
			this.opened = null;
			this.caughtUp = null;
		}
		return (this.opened ??= this.client.call({ op: "docs:open", vaultId: this.vaultId }).then(async (s) => {
			await this.syncMeaning().catch(() => undefined);
			return s;
		}));
	}

	/**
	 * Tell the worker whether files go by meaning, when that changed (the setting, search by meaning, or
	 * long searches). Off and never on: nothing is said or loaded. No worker yet: it is told when it opens.
	 */
	async syncMeaning(): Promise<void> {
		if (!this.client.running) return;
		const src = this.meaningSource?.() ?? null;
		const key = src ? `${src.id}:${src.long}` : this.meaningSent && "off";
		if (key === this.meaningSent) return;
		const before = this.meaningSent;
		// Claimed before the read, so two searches in a row do not both send the model.
		this.meaningSent = key;
		const buf = src ? await src.read() : null;
		const model = src && buf ? { buf, id: src.id, long: src.long } : null;
		if (!model && !before) {
			this.meaningSent = "";
			return;
		}
		if (!model) this.meaningSent = "off";
		await this.client.call({ op: "docs:meaning", model });
	}

	/** The catch-up with the vault, once per worker (the first files search of a session starts it). */
	catchUp(): Promise<void> {
		return (this.caughtUp ??= this.ready().then(() => {
			this.excluded = null;
			return this.feeder.catchUp();
		}));
	}

	/** Warm the worker when the search window opens, so the first files answer does not wait for loading. */
	warm(): void {
		void this.ready().catch(() => undefined);
	}

	/**
	 * A files search. With Find files by meaning on, a question (or a long search, when those go by
	 * meaning) is answered by words and meaning fused; `meaning: false` asks for words only.
	 */
	async search(text: string, limit = 20, opts: { meaning?: boolean } = {}): Promise<DocQueryReply | null> {
		await this.ready();
		void this.catchUp().catch(() => undefined);
		// A change of "long searches by meaning" reaches the worker here (nothing is sent when nothing changed).
		await this.syncMeaning().catch(() => undefined);
		return this.client.query(text, { limit, ...opts });
	}

	async excerpts(text: string, items: Array<{ path: string; n: number }>): Promise<DocExcerpt[]> {
		await this.ready();
		return this.client.call({ op: "docs:excerpts", text, items });
	}

	async stats(): Promise<DocStats> {
		await this.ready();
		return this.client.call({ op: "docs:stats" });
	}

	stop(): void {
		this.feeder.stop();
		this.client.stop();
		this.opened = null;
		this.caughtUp = null;
	}
}

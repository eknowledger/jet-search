import { debounce, MarkdownView, Notice, Platform, Plugin, TFile } from "obsidian";
import { MINIMUM, missingFeature } from "./compat";
import { BUILD_ID } from "./build-id";
import { type JetData, movePath, normalizeData, recordOpen } from "./data";
import { JetHost } from "./host";
import { JadeLink } from "./jade-link";
import { withModes } from "./scopes/model";
import { Meaning } from "./meaning/control";
import { readModel } from "./meaning/install";
import { MODEL } from "./meaning/model";
import { importJadeSearch } from "./migrate";
import { Cancelled, Feeder } from "./index/feeder";
import { indexStatus, rebuild } from "./index-status";
import { tapOwnedElsewhere, vaultId } from "./internals";
import { InNoteHost } from "./innote";
import { JetModal } from "./modal/jet-modal";
import { BoxKeeper } from "./modal/search-box";
import { forgetThemeMark } from "./modal/theme-mark";
import { FilterSets, obsidianClock } from "./filters/sets";
import { ambiguity } from "./scopes/auto";
import { coreQuery, createDetail, createTarget } from "./scopes/create";
import { noteFacts } from "./scopes/facts";
import { ScopeKeeper } from "./scopes/keeper";
import { matches } from "./scopes/members";
import { obsidianSnapshot } from "./scopes/snapshot-obsidian";
import { ScopeWatcher } from "./scopes/watcher";
import { Search } from "./search";
import { JetSettingTab } from "./settings-tab";
import { DoubleTap } from "./shift";
import { OneTap } from "./keys/tap";
import { setDesktop, setMac, tapLabel } from "./keys/keymap";
import { JetClient } from "./worker/jet-client";
import { diag, fail, noted } from "./diag/diag";
import { SupportModal } from "./diag/support-modal";
import { KIND, trace } from "./diag/trace";
import { TraceIndicator, tell } from "./diag/trace-ui";
import { Explainer } from "./explain/explainer";
import { keepExplained } from "./explain/last";
import { JetFiles } from "./files/files";
import { FilesUiApi } from "./files/ui/api";
import { FilesSearch } from "./files/ui/session";
import { SkippedModal } from "./files/ui/skipped";
import type { FilesLayout } from "./files/ui/layout";
import { FILE_KINDS, KIND_LABEL, kindOf } from "./files/ui/kinds";
import { wantedExt } from "./files/ui/families";
import type { DocConfig } from "./files/worker/protocol";
import { STEM_LANGUAGES } from "./engine/stem/languages";
import { Ocr } from "./files/ocr";
import { ocrSignature } from "./files/ocr/cache";
import { OcrRun } from "./files/ocr/run";
import { IMAGE_EXTENSIONS } from "./files/readers/exts";
import { whereIds } from "./scopes/where";
import { PinKeeper } from "./pins/keeper";
import { pinsHost } from "./pins/host-pins";
import { openLink } from "./open-link";
import { WhatsNewModal } from "./whats-new/dialog";
import { download } from "./whats-new/download";
import { MediaStore, purgeMedia } from "./whats-new/media-store";
import { compareVersions, higher, rowDue } from "./whats-new/due";
import { HEAD, releases } from "./whats-new/notes";

/** The first build starts this long after the layout is ready, the first time (within 5 s). */
const FIRST_BUILD_DELAY_MS = 3000;
/** The worker stops after this long without a search; the next search reloads it. */
const SLEEP_AFTER_MS = 10 * 60_000;

/**
 * About how many characters of a file's page the preview shows around the words (a row's line is about 160). A PDF's
 * page shows the lines of it that hold the words, up to one for each 160 of these (10).
 */
const PREVIEW_PAGE_CHARS = 1600;

/**
 * Jet Search: the plugin entry point. Obsidian start pays only for what onload registers:
 * the commands and the settings tab. Listening starts when the layout is
 * ready; the index and the worker wait for the first search.
 */
export default class JetSearchPlugin extends Plugin {
	readonly buildId = BUILD_ID;
	data!: JetData;
	private host!: JetHost;
	private modal: JetModal | null = null;
	/** The search box every window uses: made at the first opening, kept until Jet is turned off. */
	private readonly boxes = new BoxKeeper();
	readonly client = new JetClient();
	feeder!: Feeder;
	search!: Search;
	/** Search by meaning. */
	meaning!: Meaning;
	scopes!: ScopeKeeper;
	/** The pinned notes and the notes and folders ranked lower. */
	pins!: PinKeeper;
	/** The notes each filter keeps, from the metadata cache. */
	readonly filterSets = new FilterSets(this.app, obsidianClock, {
		ensure: () => this.scopes.ensure(),
		membersOf: (id) => this.scopes.membersOf(id),
	});
	/** "When new ones appear": generates again when idle after structural changes. */
	watcher!: ScopeWatcher;
	/** A note's frontmatter and tags as last seen, so only real changes wake the watcher. */
	private readonly shapes = new Map<string, string>();
	/** Obsidian keeps the tab's definitions from its last update(): call it when settings change elsewhere. */
	settingTab!: JetSettingTab;
	private sleepTimer: number | null = null;
	/** Jade, when it is there. */
	jade: JadeLink | null = null;
	/** Each scope's ambiguity, measured on demand; forgotten when scopes change. */
	private readonly ambiguities = new Map<string, { name: string; value: number; outside: number }>();
	private readonly measuring = new Set<string>();
	/** The windows whose keys are watched for the double tap, and how to let each go. */
	private readonly watched = new Map<Document, () => void>();
	/** Set first thing at unload; `built` once onload has made everything onunload stops. */
	private unloaded = false;
	private built = false;
	/** The status bar line while a trace records (nothing exists until one does). */
	private readonly traceIndicator = new TraceIndicator(this);
	/** The Report issue window, while it is open. */
	private support: SupportModal | null = null;
	/** The What's new window, while it is open. */
	private whatsNewWindow: WhatsNewModal | null = null;
	/** What's new media kept for an older version was looked for this session. */
	private mediaChecked = false;
	/** The version this device last saw What's new for (read once a session; undefined: not read yet). */
	private deviceSeen: string | null | undefined = undefined;
	/** Files, only while it is on: null means no worker, no database and nothing done on vault events. */
	files: JetFiles | null = null;
	/** What Files' window, settings and dialogs ask of the files index (it answers nothing while Files is off). */
	filesApi!: FilesUiApi;
	/** Scan and image search at work: only while Files and it are on and a files worker has opened its index. */
	ocrRun: OcrRun | null = null;
	private ocrPacks: Ocr | null = null;
	private ocrKeys: (() => void) | null = null;
	private ocrDrawAt = 0;
	/** The layout the window's switch chose, until Obsidian restarts (null: the setting's). */
	private filesLayoutNow: FilesLayout | null = null;
	readonly save = debounce(() => void this.saveData(this.data), 1000, true);

	async onload(): Promise<void> {
		const missing = missingFeature();
		if (missing) {
			new Notice(`Jet Search needs ${MINIMUM} or newer. This device lacks ${missing}, so Jet stays off.`);
			return;
		}
		const raw: unknown = await this.loadData();
		// Turned off while its data was read: nothing is made.
		if (this.unloaded) return;
		this.data = normalizeData(raw);
		// A new install has nothing to tell: this version counts as seen (written with the next save).
		if (raw === null || raw === undefined) this.data.whatsNewSeen = this.manifest.version;
		// A trace starts or ends: the status line, the notice and the settings follow.
		this.register(trace.onChange(() => this.traceChanged()));
		// Asked for at the last session: record this start, once.
		if (this.data.settings.traceNextStart) {
			this.data.settings.traceNextStart = false;
			void this.saveData(this.data);
			trace.start(this.data.settings.traceMinutes);
			if (trace.on) trace.add(KIND.mark, 0, 0, 0, 0, 0, "plugin loaded");
		}
		// Key hints as this platform writes them (⌘C on macOS, Ctrl+C elsewhere).
		setMac(Platform.isMacOS);
		// A new window only in the desktop app: its key is not listed elsewhere.
		setDesktop(Platform.isDesktopApp);
		// The first run: Jade's search settings, once. A file read only then.
		if (this.data.indexedAt === null && !this.data.imported.includes("jade-search")) {
			const jade = await this.readJadeData();
			if (this.unloaded) return;
			if (importJadeSearch(this.data, jade)) this.save();
		}
		this.feeder = new Feeder(
			this.app,
			this.client,
			vaultId(this.app),
			() => this.data.settings.exclude,
			() => this.data.settings.stemming,
		);
		this.scopes = new ScopeKeeper(this.app, this.client, () => this.data.scopes);
		this.pins = new PinKeeper({
			lists: () => this.data.settings.ranks,
			save: (l) => {
				this.data.settings.ranks = l;
				this.save();
			},
			send: (l) => {
				if (this.client.running)
					void this.client.call({ op: "ranks", lists: l }).catch((e: unknown) => noted("pins.send", e));
				this.files?.setRanks(l);
			},
			reopened: (l) =>
				void this.client.call({ op: "ranks", lists: l }).catch((e: unknown) => noted("pins.send", e)),
			exists: {
				file: (p) => !!this.app.vault.getFileByPath(p),
				folder: (p) => !!this.app.vault.getFolderByPath(p),
			},
		});
		this.search = new Search(
			this.app,
			this.client,
			this.feeder,
			() => this.data,
			{
				ensure: () => this.scopes.ensure(),
				membersOf: (id) => this.scopes.membersOf(id),
				describe: (id) => {
					const s = this.data.scopes.find((x) => x.id === id);
					return s
						? { name: s.name, create: createDetail(createTarget(s)), query: coreQuery(s) ?? undefined }
						: null;
				},
				via: (id, path) => {
					const s = this.data.scopes.find((x) => x.id === id);
					const file = this.app.vault.getFileByPath(path);
					if (!s || !file) return null;
					const facts = noteFacts(this.app, file);
					if (s.rules.some((r) => r.kind === "folder" && matches(r, facts))) return null;
					const r = s.rules.find((x) => matches(x, facts));
					return !r
						? null
						: r.kind === "tag"
							? `via ${r.tag}`
							: r.kind === "property"
								? `via ${r.key}`
								: null;
				},
			},
			this.filterSets,
			() => this.pins.ranks,
		);
		this.watcher = new ScopeWatcher({
			mode: () => this.data.settings.scopesWhenNew,
			scopes: () => this.data.scopes,
			setScopes: (scopes) => {
				this.data.scopes = scopes;
				this.scopes.reset();
			},
			save: () => this.save(),
			snapshot: () => obsidianSnapshot(this.app, this.data.settings.exclude),
			noticed: () => this.settingTab.refresh(),
			timers: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (h) => window.clearTimeout(h as number) },
			now: () => Date.now(),
		});
		this.feeder.onReady = () => {
			// The worker (re)opened: it has no scope sets yet, nor pins and lower ranks.
			this.scopes.resend();
			this.pins.opened();
			if (this.data.indexedAt === null) {
				this.data.indexedAt = Date.now();
				this.save();
			}
		};
		this.client.onCrash = () => this.feeder.reset();
		this.feeder.onChanged = () => this.search.refresh();
		this.host = new JetHost(
			this.app,
			() => this.data,
			() => this.save(),
			() => this.data.settings.newTab,
			() => {
				this.wake();
				return this.search;
			},
			{ status: () => indexStatus(this), rebuild: () => rebuild(this) },
			{
				all: () => withModes(this.data.scopes, this.data.settings.scopeMode),
				ensure: () => this.scopes.ensure(),
				count: (id) => this.scopes.count(id),
				membersOf: (id) => this.scopes.membersOf(id),
				ruleCount: (r) => this.scopes.ruleCount(r),
				edit: (id) => {
					const s = this.data.scopes.find((x) => x.id === id);
					if (s) this.settingTab.openAt("scopes", s.id);
				},
				ambiguity: (id) => this.ambiguityOf(id),
				measure: (id) => void this.measure(id),
			},
			this.filterSets,
			new Explainer({
				app: this.app,
				client: this.client,
				ensure: () => this.feeder.ensure(),
				ensureMeaning: () => this.feeder.ensureMeaning(),
				progress: () => this.feeder.progress,
				excluded: () => this.data.settings.exclude,
				ranks: () => this.pins.ranks,
			}),
		);
		this.host.inNote = () => this.openInNote("");
		this.wireFiles();
		this.host.support = () => this.supportInfo(true);
		this.host.whatsNewRow = () =>
			rowDue({
				on: this.data.settings.whatsNew,
				seen: higher(this.data.whatsNewSeen, this.seenHere()),
				current: this.manifest.version,
			})
				? HEAD
				: null;
		this.host.whatsNew = (what) => (what === "open" ? this.whatsNew() : this.markSeen());
		this.meaning = new Meaning(
			this.app,
			this.meaningDir,
			() => this.data,
			async () => {
				this.save.cancel();
				await this.saveData(this.data);
			},
			this.feeder,
		);
		this.host.meaning = {
			available: () => this.meaning.available(),
			questions: () => this.data.settings.questionShows,
			layout: () => this.data.settings.bothLayout,
			long: () => this.data.settings.meaningLong,
		};
		this.host.pins = pinsHost({
			keeper: this.pins,
			settings: () => this.data.settings,
			notesView: () => this.search.rankView,
			filesView: () => this.host.filesSearch?.rankView ?? null,
			windows: Platform.isDesktopApp,
		});
		this.host.manageScopes = () => {
			this.modal?.close();
			this.settingTab.openAt("scopes");
		};
		this.addCommand({ id: "open", name: "Search notes", callback: () => this.open() });
		this.addCommand({ id: "open-in-note", name: "Search in this note", callback: () => this.openInNote() });
		this.addCommand({ id: "support-info", name: "Report issue", callback: () => this.supportInfo() });
		this.addCommand({ id: "explain", name: "Explain why a note is found", callback: () => this.explainSearch() });
		this.addCommand({ id: "whats-new", name: "What's new", callback: () => this.whatsNew() });
		this.addCommand({
			id: "skipped-files",
			name: "Review skipped files",
			checkCallback: (checking) => {
				if (!this.data.settings.files) return false;
				if (!checking) this.openSkipped();
				return true;
			},
		});
		this.addCommand({
			id: "trace-start",
			name: "Start recording a trace",
			checkCallback: (checking) => {
				if (trace.on) return false;
				if (!checking) trace.start(this.data.settings.traceMinutes);
				return true;
			},
		});
		this.addCommand({
			id: "trace-stop",
			name: "Stop recording a trace",
			checkCallback: (checking) => {
				if (!trace.on) return false;
				if (!checking) trace.stop("user");
				return true;
			},
		});
		this.settingTab = new JetSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		// Search by meaning's progress in its settings, while they are on screen (at most twice a second).
		let last = 0;
		let later: number | null = null;
		const show = (): void => {
			if (!this.settingTab.containerEl.isConnected) return;
			const wait = 500 - (Date.now() - last);
			if (wait > 0) {
				later ??= window.setTimeout(() => {
					later = null;
					show();
				}, wait);
				return;
			}
			last = Date.now();
			this.settingTab.progressChanged();
		};
		this.meaning.onChange = () => {
			show();
			// Search by meaning on or off, or its model gone: files by meaning follows.
			void this.files?.syncMeaning().catch((e: unknown) => noted("files.meaning", e));
		};
		this.feeder.onMeaningProgress = show;
		this.register(() => later !== null && window.clearTimeout(later));
		this.built = true;
		// Jade's search module steps aside while Jet is on, and comes back when it goes.
		this.app.workspace.trigger("jet-search:on");
		this.app.workspace.onLayoutReady(() => this.listen());
	}

	/** Jade's saved data, or null (not installed, unreadable). */
	private async readJadeData(): Promise<unknown> {
		const path = `${this.app.vault.configDir}/plugins/jade/data.json`;
		try {
			if (!(await this.app.vault.adapter.exists(path))) return null;
			return JSON.parse(await this.app.vault.adapter.read(path)) as unknown;
		} catch {
			return null;
		}
	}

	onunload(): void {
		this.unloaded = true;
		trace.stop("unload");
		this.traceIndicator.hide();
		keepExplained(null);
		this.app.workspace.trigger("jet-search:off");
		if (!this.built) return;
		// A change still waiting is written now, not a second later from a plugin that is gone.
		this.save.run();
		this.modal?.close();
		this.boxes.destroy();
		this.support?.close();
		this.whatsNewWindow?.close();
		this.feeder.stop();
		this.stopOcr();
		this.files?.stop();
		this.files = null;
		this.filesApi?.stop();
		this.watcher.stop();
		this.jade?.stop();
		if (this.sleepTimer !== null) window.clearTimeout(this.sleepTimer);
		this.client.stop();
	}

	/** Jet's window with the last search, and the explanation open on it. */
	explainSearch(): void {
		this.open(this.data.searches[0] ?? "");
		this.modal?.explainNow();
	}

	/** A trace began or ended. */
	private traceChanged(): void {
		if (trace.on) this.traceIndicator.show();
		else this.traceIndicator.hide();
		tell();
		if (this.built) this.settingTab.refresh();
	}

	/** The support info window: what Jet knows about itself, to read and copy. */
	supportInfo(added = false): void {
		this.support?.close();
		this.support = new SupportModal(this.app, this, added);
		this.support.open();
	}

	/** What's new: every release's changes, built only now; its media downloads as it opens. */
	whatsNew(): void {
		this.whatsNewWindow?.close();
		this.markSeen();
		// Before anything is downloaded: what an older version kept goes first.
		this.forgetOldMedia();
		const version = this.manifest.version;
		const media = new MediaStore({
			get: download,
			idb: typeof indexedDB === "undefined" ? null : indexedDB,
			ref: version,
			dbName: this.mediaDb,
			kept: () => window.localStorage.setItem(this.keptKey, version),
		});
		const w = new WhatsNewModal(
			this.app,
			{
				open: openLink,
				...(this.data.settings.whatsNew
					? {
							stopTelling: () => {
								this.data.settings.whatsNew = false;
								this.save();
								this.settingTab.refresh();
							},
						}
					: {}),
				closed: () => {
					if (this.whatsNewWindow === w) this.whatsNewWindow = null;
				},
			},
			releases(),
			media,
		);
		this.whatsNewWindow = w;
		this.whatsNewWindow.open();
	}

	/** Every window that holds a leaf (the main one too). */
	private openDocs(): Set<Document> {
		const docs = new Set<Document>([activeDocument]);
		this.app.workspace.iterateAllLeaves?.((leaf) => {
			const doc = (leaf as { getContainer?: () => { doc?: Document } }).getContainer?.().doc;
			if (doc) docs.add(doc);
		});
		return docs;
	}

	/** What the support info says about Jet's keys and windows. */
	keyFacts(): { windowsWatched: number; windowsOpen: number } {
		return { windowsWatched: this.watched.size, windowsOpen: this.openDocs().size };
	}

	/** A search is coming: keep the worker awake, and let it sleep after a quiet while. */
	wake(): void {
		if (this.sleepTimer !== null) window.clearTimeout(this.sleepTimer);
		this.sleepTimer = window.setTimeout(() => {
			this.sleepTimer = null;
			if (!this.client.running) return;
			// A first build, a Rebuild or a catch-up still running is not stopped: wait for it.
			if (this.feeder.busy) {
				this.wake();
				return;
			}
			void this.client
				.call({ op: "save" })
				.catch((e: unknown) => noted("index.save", e))
				.finally(() => {
					// A search came while it saved: it woke Jet again, so the worker stays.
					if (this.sleepTimer !== null || this.unloaded) return;
					this.client.stop();
					this.feeder.reset();
					diag.slept();
				});
		}, SLEEP_AFTER_MS);
	}

	/** A scope's ambiguity, or null before it is measured (or after its name changed). */
	ambiguityOf(id: string): number | null {
		return this.mentionsOf(id)?.value ?? null;
	}

	/** Its ambiguity and how many notes outside it mention its name (the scope's settings page). */
	mentionsOf(id: string): { value: number; outside: number } | null {
		const s = this.data.scopes.find((x) => x.id === id);
		const a = this.ambiguities.get(id);
		return s && a && a.name === s.name ? a : null;
	}

	/** Count the name's mentions with the worker (it loads the index if asleep); the settings redraw. */
	async measure(id: string): Promise<void> {
		const s = this.data.scopes.find((x) => x.id === id);
		if (!s || this.measuring.has(id)) return;
		this.measuring.add(id);
		try {
			this.wake();
			await this.feeder.ensure();
			this.scopes.ensure();
			const m = await this.client.call({ op: "mentions", text: s.name, scope: id });
			this.ambiguities.set(id, {
				name: s.name,
				value: ambiguity(m, this.scopes.count(id)),
				outside: m.notes - m.inside,
			});
		} catch (e) {
			fail("scopes.mentions", "Jet Search: counting mentions failed", e);
		} finally {
			this.measuring.delete(id);
			// One redraw once every scope asked for is measured, not one per scope.
			if (!this.measuring.size) this.settingTab.refresh();
		}
	}

	/** Open Jet (from the command or Shift-Shift); a short selection in the editor prefills it. */
	open(text = this.selection()): void {
		// Open already with a scope: the same keys widen the search instead.
		// With nothing to widen, the search you typed stays.
		if (this.modal?.shown && (this.modal.widen() || this.modal.box.text.trim())) return;
		this.modal?.close();
		const modal = new JetModal(this.app, this.host, text, this.boxes);
		this.modal = modal;
		modal.open();
		// Scope members, one tick after the modal is painted (a few ms, once a session).
		if (this.data.scopes.length) window.setTimeout(() => this.scopes.ensure(), 0);
		// What's new's media from before an update goes, after the paint, once a session.
		if (!this.mediaChecked) window.setTimeout(() => this.forgetOldMedia(), 0);
	}

	private get seenKey(): string {
		return `jet-search-whats-new-seen-${vaultId(this.app)}`;
	}

	/** This device's copy of the version seen: a stale data.json synced from another device cannot bring the row back. */
	private seenHere(): string | null {
		if (this.deviceSeen === undefined) this.deviceSeen = window.localStorage.getItem(this.seenKey);
		return this.deviceSeen;
	}

	/** What's new was opened, or its row hidden: this version is seen, here and in the synced data. Never lowered. */
	private markSeen(): void {
		const v = this.manifest.version;
		const seen = higher(this.data.whatsNewSeen, this.seenHere());
		if (seen !== null && compareVersions(seen, v) >= 0) return;
		this.data.whatsNewSeen = v;
		this.deviceSeen = v;
		window.localStorage.setItem(this.seenKey, v);
		this.save();
	}

	private get mediaDb(): string {
		return `jet-search-whats-new-${vaultId(this.app)}`;
	}

	/** This device, this vault: the version whose What's new media is kept (removed at the next update). */
	private get keptKey(): string {
		return `jet-search-whats-new-kept-${vaultId(this.app)}`;
	}

	/** What's new media kept for another version is removed (one read of this device's storage, once a session). */
	private forgetOldMedia(): void {
		if (this.mediaChecked) return;
		this.mediaChecked = true;
		const kept = window.localStorage.getItem(this.keptKey);
		if (kept === null || kept === this.manifest.version || typeof indexedDB === "undefined") return;
		void purgeMedia(indexedDB, this.mediaDb);
		window.localStorage.removeItem(this.keptKey);
	}

	/** Search in the open note; without a note, the vault search. */
	openInNote(text = this.selection()): void {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view?.file) {
			this.open(text);
			return;
		}
		this.modal?.close();
		const modal = new JetModal(
			this.app,
			new InNoteHost(this.app, view.file, view, undefined, () => this.host.keys()),
			text,
			this.boxes,
		);
		this.modal = modal;
		modal.open();
	}

	private selection(): string {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) return "";
		// Reading view: what is selected on screen, not the hidden editor's last selection.
		let sel = "";
		if (view.getMode() === "preview") {
			const s = view.containerEl.ownerDocument.getSelection();
			const node = s?.anchorNode ?? null;
			if (s && node && view.containerEl.contains(node)) sel = s.toString();
		} else sel = view.editor.getSelection();
		// A triple-clicked line ends with its line break: trimmed first, it is one line.
		sel = sel.trim();
		return sel.length <= 100 && !sel.includes("\n") ? sel : "";
	}

	private listen(): void {
		if (trace.on) trace.add(KIND.mark, 0, 0, 0, 0, 0, "layout ready");
		// The layout got ready after Jet was turned off (Obsidian's startup queue): nothing to do.
		if (this.unloaded) return;
		// Shift-Shift, unless another plugin already owns double Shift.
		const tap = new DoubleTap(
			() => this.data.settings.shiftInterval,
			() => this.data.settings.tapKey,
		);
		// One tap of a modifier, read from the same keys: help for the search syntax, while Jet is open.
		const one = new OneTap(() => this.data.settings.shiftInterval);
		const watched = this.watched;
		const watch = (doc: Document): void => {
			if (watched.has(doc)) return;
			const win: EventTarget = doc.defaultView ?? window;
			const down = (e: KeyboardEvent): void => {
				tap.keydown(e.key, e.repeat, e.timeStamp);
				one.keydown(e.key, e.repeat, e.timeStamp);
			};
			const up = (e: KeyboardEvent): void => {
				const tapped = one.keyup(e.key, e.timeStamp);
				// The key whose double tap opens Jet is the double tap's alone.
				if (tapped && this.modal?.shown && tapped !== this.data.settings.tapKey) this.modal.tapped(tapped);
				if (!tap.keyup(e.key, e.timeStamp)) return;
				// One owner: Jade says whether it owns a double Shift; else its settings are read.
				const k = this.data.settings.tapKey;
				if (k === "off") return;
				if (this.jade?.ownsTap(k) ?? tapOwnedElsewhere(this.app, k)) return;
				this.open();
			};
			// A mouse press between taps is a Shift-click (selecting a range), not a double tap.
			const press = (): void => {
				tap.cancel();
				one.cancel();
			};
			const blur = (): void => {
				tap.reset();
				one.reset();
			};
			doc.addEventListener("keydown", down, { capture: true });
			doc.addEventListener("keyup", up, { capture: true });
			doc.addEventListener("mousedown", press, { capture: true });
			win.addEventListener("blur", blur);
			watched.set(doc, () => {
				doc.removeEventListener("keydown", down, { capture: true });
				doc.removeEventListener("keyup", up, { capture: true });
				doc.removeEventListener("mousedown", press, { capture: true });
				win.removeEventListener("blur", blur);
			});
		};
		this.register(() => {
			for (const off of watched.values()) off();
			watched.clear();
		});
		// Every window with a leaf is watched: popouts already open when Jet starts too,
		// and a closed one is let go of at once. One layout-change listener does it all,
		// within the start budget of 9 listeners.
		const windows = (): void => {
			const docs = this.openDocs();
			for (const d of docs) watch(d);
			for (const [d, off] of watched)
				if (!docs.has(d)) {
					off();
					watched.delete(d);
				}
		};
		windows();
		this.registerEvent(this.app.workspace.on("layout-change", windows));
		// A theme or its mode changed: Jet's marks measure its highlight again.
		this.registerEvent(this.app.workspace.on("css-change", forgetThemeMark));
		// Recents and frecency: every note opened, however it was opened.
		this.registerEvent(
			this.app.workspace.on("file-open", (file) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				recordOpen(this.data, file.path, Date.now());
				this.save();
			}),
		);
		// The index follows the vault: names in the same frame, text within 100 ms, the
		// note being typed in 300 ms after typing pauses.
		const vault = this.app.vault;
		this.registerEvent(
			vault.on("create", (f) => {
				this.filterSets.invalidate();
				if (f instanceof TFile) this.search.nameChanged(f);
				this.feeder.touch(f, "upsert");
				this.files?.touch(f, "upsert");
				this.watcher.changed();
			}),
		);
		this.registerEvent(
			vault.on("modify", (f) => {
				this.feeder.touch(f, "upsert");
				this.files?.touch(f, "upsert");
			}),
		);
		this.registerEvent(
			vault.on("rename", (f, old) => {
				this.filterSets.invalidate();
				movePath(this.data, old, f.path);
				this.save();
				if (f instanceof TFile) {
					this.search.nameRenamed(f, old);
					this.scopes.renamed(f, old);
				}
				this.feeder.rename(f, old);
				this.files?.rename(f, old);
				// A pinned or lowered note, file or folder: its entry follows it.
				this.pins.renamed(old, f.path);
				// A Never index rule follows its file.
				if (this.data.settings.filesNever.some((r) => r.path === old)) {
					this.data.settings.filesNever = this.data.settings.filesNever.map((r) =>
						r.path === old ? { ...r, path: f.path } : r,
					);
					this.save();
					void this.files?.configure(this.filesConfig()).catch(() => undefined);
				}
				this.watcher.changed();
			}),
		);
		this.registerEvent(
			vault.on("delete", (f) => {
				this.filterSets.invalidate();
				movePath(this.data, f.path, null);
				this.save();
				this.search.nameDeleted(f.path);
				this.scopes.deleted(f.path);
				this.feeder.touch(f, "delete");
				this.files?.touch(f, "delete");
				this.pins.deleted(f.path);
				this.shapes.delete(f.path);
				this.watcher.changed();
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on("changed", (f) => {
				this.filterSets.invalidate();
				this.search.nameChanged(f);
				this.scopes.changed(f);
				this.feeder.touch(f, "upsert");
				// Only a change to frontmatter or tags can make a new scope (typing text does not).
				const cache = this.app.metadataCache.getFileCache(f);
				const shape = JSON.stringify([cache?.frontmatter ?? null, (cache?.tags ?? []).map((t) => t.tag)]);
				if (this.shapes.get(f.path) !== shape) {
					const seen = this.shapes.has(f.path);
					this.shapes.set(f.path, shape);
					if (seen) this.watcher.changed();
				}
			}),
		);
		this.registerEvent(this.app.workspace.on("editor-change", () => this.feeder.typing()));
		// Files, when on: the object only (its worker waits for the first files search).
		if (this.data.settings.files && !this.files) this.files = this.newFiles();
		// The first time Jet is enabled the index is built without waiting for a search.
		// The timer goes with the plugin: turned off within the delay, nothing is built.
		if (this.data.indexedAt === null) {
			const first = window.setTimeout(() => {
				if (this.unloaded || this.data.indexedAt !== null) return;
				this.wake();
				void this.feeder.ensure().catch((e: unknown) => {
					if (!(e instanceof Cancelled)) fail("index.first-build", "Jet Search: the first build failed", e);
				});
			}, FIRST_BUILD_DELAY_MS);
			this.register(() => window.clearTimeout(first));
		}
		// Jade's partner API: its J panel and floating bar, whichever loads first.
		this.jade = new JadeLink(this.app, this, {
			open: (text) => this.open(text),
			status: () => {
				const p = this.feeder.progress;
				if (p) return `Indexing ${p.done} of ${p.total}…`;
				return this.data.indexedAt === null ? "Not built yet" : "Ready · it follows your edits";
			},
			rebuild: () => void rebuild(this),
			excerpts: {
				get: () => this.data.settings.excerpts,
				set: (v) => {
					this.data.settings.excerpts = v;
					this.save();
				},
			},
			persist: {
				get: () => this.data.settings.persistFilters,
				set: (v) => {
					this.data.settings.persistFilters = v;
					if (!v) this.data.last = null;
					this.save();
				},
			},
			tapKey: () => this.data.settings.tapKey,
			tapLabel: () => tapLabel(this.data.settings.tapKey),
		});
		// Last, and never in the way: a Jade that throws must not stop Jet listening.
		try {
			this.jade.start();
		} catch (e) {
			fail("jade.join", "Jet Search: Jade could not be joined", e);
		}
	}

	private newFiles(): JetFiles {
		const s = (): typeof this.data.settings => this.data.settings;
		// Never index rules are the worker's (their names stay searchable), not left out with the folders.
		const files = new JetFiles(
			this.app,
			vaultId(this.app),
			() => s().exclude,
			// Pictures always, so a kind filter and their names find them; their text once scan and image search reads it.
			(ext) =>
				wantedExt(ext, { families: s().filesFamilies, textExts: s().filesTextExts }) ||
				IMAGE_EXTENSIONS.has(ext),
		);
		files.config = () => this.filesConfig();
		// The pins and lower ranks go with the open, then only when they change.
		files.ranks = () => this.data.settings.ranks;
		// Scan and image search starts with the worker (never at Obsidian's start: a files search or Files turned on).
		files.onOpened = () => this.startOcr();
		// Find files by meaning: only with search by meaning on and its model installed.
		files.meaningSource = () => {
			if (!s().filesMeaning || !this.meaning.available()) return null;
			return { id: MODEL.id, long: s().meaningLong, read: () => readModel(this.app, this.meaningDir) };
		};
		return files;
	}

	/** The OCR packs and the OCR worker's client (made on first use; nothing runs until asked). */
	get ocr(): Ocr {
		const base = this.data.settings.filesOcrPackBase;
		return (this.ocrPacks ??= new Ocr(this.app, this.meaningDir, vaultId(this.app), base ? { base } : {}));
	}

	/** Scan and image search on, with Files' worker open: the pages and pictures waiting go to OCR, while idle. */
	startOcr(): void {
		const f = this.files;
		const s = this.data.settings;
		if (!f || !s.filesOcr || this.ocrRun || this.unloaded) return;
		const ocr = this.ocr;
		const langs = s.filesOcrLangs;
		const plan = ocr.plan(langs);
		// Pages read by an older OCR, or for other languages, are read again.
		const sig = ocrSignature(plan);
		const run = new OcrRun({
			plan,
			installed: () => ocr.installed(),
			queue: (q) => ocr.queue({ langs, idle: q.idle, onResult: q.onResult, onProgress: q.onProgress }),
			todo: () => f.ocrTodo(sig),
			commit: (c) => f.ocrCommit({ ...c, sig }),
			url: (p) => f.urlOf(p),
			read: (p) => f.readBinary(p),
			onChange: (_st, indexed) => this.ocrChanged(indexed),
			timers: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (h) => window.clearTimeout(h as number) },
		});
		this.ocrRun = run;
		// Typing anywhere in Obsidian, and every files search, holds OCR back for a quiet moment.
		f.onActivity = () => run.poke();
		const key = (): void => run.poke();
		const doc = activeDocument;
		doc.addEventListener("keydown", key, true);
		this.ocrKeys = () => doc.removeEventListener("keydown", key, true);
		void run.start().catch((e: unknown) => noted("files.ocr", e));
	}

	stopOcr(): void {
		this.ocrRun?.stop();
		this.ocrRun = null;
		this.ocrPacks?.stop();
		this.ocrKeys?.();
		this.ocrKeys = null;
		if (this.files) this.files.onActivity = null;
	}

	/** OCR moved on: the Files tab drawn again (once a second at most); text indexed: the open search again. */
	private ocrChanged(indexed: boolean): void {
		if (indexed) {
			this.filesApi.onChange?.(true);
			return;
		}
		const now = Date.now();
		if (now - this.ocrDrawAt < 1000) return;
		this.ocrDrawAt = now;
		this.settingTab?.filesChanged();
	}

	/** Where the meaning model is kept (Jet's folder). */
	private get meaningDir(): string {
		return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
	}

	/** Find files by meaning turned on or off (the Files settings); the worker follows at once if it runs. */
	setFilesMeaning(on: boolean): void {
		this.data.settings.filesMeaning = on;
		this.save();
		void this.files?.syncMeaning().catch((e: unknown) => noted("files.meaning", e));
	}

	/** The settings the files worker follows: size limit, workers by speed, the older formats, Never index. */
	filesConfig(): DocConfig {
		const s = this.data.settings;
		return {
			maxFileBytes: s.filesMaxMB * 1024 * 1024,
			workers: s.filesSpeed === "fast" ? 3 : s.filesSpeed === "balanced" ? 2 : 1,
			legacy: s.filesFamilies.legacy === true,
			never: s.filesNever.map((r) => r.path),
			stemming: STEM_LANGUAGES.filter((l) => s.stemming.includes(l)),
		};
	}

	/**
	 * A Files setting changed: the worker follows it. The file types read list the vault again; the speed
	 * (the number of extraction workers) starts a new worker, which opens the same index.
	 */
	filesSettingsChanged(what: "types" | "limit" | "speed"): void {
		const f = this.files;
		if (!f) return;
		if (what === "speed") {
			this.stopOcr();
			f.stop();
			this.files = this.newFiles();
			void this.files.catchUp().catch((e: unknown) => noted("files.catch-up", e));
			return;
		}
		void f
			.configure(this.filesConfig())
			.then(() => (what === "types" ? f.relist() : undefined))
			.catch((e: unknown) => noted("files.configure", e));
	}

	/** The Skipped files window: why files are not searchable, with Retry and Never index. */
	openSkipped(): void {
		const api = this.filesApi;
		const fe = (): { revealInFolder?(f: TFile): void } | undefined =>
			(
				this.app as unknown as {
					internalPlugins?: {
						getPluginById(id: string): { instance?: { revealInFolder?(f: TFile): void } } | null;
					};
				}
			).internalPlugins?.getPluginById("file-explorer")?.instance;
		new SkippedModal(this.app, {
			load: async () => ({
				skipped: await api.skipped(),
				never: api.neverRules(),
				folders: this.data.settings.exclude,
			}),
			retry: (p) => api.retry(p),
			// No size limit for these files, from now on (the lift stays with each file).
			indexAnyway: (p) => api.indexAnyway(p),
			never: (p) => api.never(p),
			unnever: (p) => api.unnever(p),
			reveal: (p) => {
				const f = this.app.vault.getFileByPath(p);
				if (f) fe()?.revealInFolder?.(f);
			},
			open: (p) => this.host.open(p, "default"),
			// As the setting's own switch does: Settings → Files, then what scan search would download.
			setUpScans: () => {
				this.settingTab.openAt("files");
				this.settingTab.setControlValue("filesOcr", true);
			},
			raiseLimit: () => this.settingTab.openAt("files"),
			openSettings: () => this.settingTab.openAt("advanced"),
			maxMB: () => this.data.settings.filesMaxMB,
			filesIn: (folder) => this.app.vault.getFiles().filter((f) => f.path.startsWith(`${folder}/`)).length,
		}).open();
	}

	/** Files' part of the window: its search beside the notes', the layout switch, the Kind menu. */
	private wireFiles(): void {
		this.filesApi = new FilesUiApi({
			app: this.app,
			files: () => this.files,
			settings: () => this.data.settings,
			save: () => this.save(),
			vaultId: vaultId(this.app),
			configure: async () => {
				await this.files?.configure(this.filesConfig());
			},
			ocr: () => this.ocrRun?.state() ?? null,
			ocrPause: (on) => (on ? this.ocrRun?.pause() : this.ocrRun?.resume()),
		});
		const layout = (): FilesLayout => this.filesLayoutNow ?? this.data.settings.filesLayout;
		const search = new FilesSearch({
			api: this.filesApi,
			layout,
			stat: (p) => {
				const f = this.app.vault.getFileByPath(p);
				return f ? { mtime: f.stat.mtime, ctime: f.stat.ctime, size: f.stat.size } : null;
			},
			scopeFolders: (where) => {
				const ids = whereIds(where);
				if (!ids.length) return null;
				return ids.map(
					(id) =>
						this.data.scopes
							.find((x) => x.id === id)
							?.rules.flatMap((r) => (r.kind === "folder" ? [r.path] : [])) ?? [],
				);
			},
			timers: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (h) => window.clearTimeout(h as number) },
			now: () => Date.now(),
			weekStart: () => this.filterSets.clock.weekStart(),
			ranks: () => this.pins.ranks,
			ranksApply: () => this.data.settings.ranksApply,
			notesRanks: () => this.search.rankView,
		});
		this.host.filesSearch = search;
		this.host.openFilesSettings = () => this.settingTab.openAt("files");
		this.host.filesApi = this.filesApi;
		this.host.files = {
			layout,
			setLayout: (l) => (this.filesLayoutNow = l),
			text: async (query, path, n, terms) => {
				// A page's worth around the words, for the preview.
				const [x] = await this.filesApi.excerpts(query, [{ path, n }], PREVIEW_PAGE_CHARS, terms);
				return x && x.n === n ? { label: x.label, text: x.text, marks: x.marks } : null;
			},
			kinds: () => {
				const n = new Map<string, number>();
				for (const f of this.app.vault.getFiles()) {
					const k = kindOf(f.path);
					n.set(k, (n.get(k) ?? 0) + 1);
				}
				const files = [...n].filter(([k]) => k !== "note").reduce((a, [, c]) => a + c, 0);
				return [
					{ want: "files" as const, label: "Files", count: files },
					...FILE_KINDS.map((k) => ({ want: k, label: KIND_LABEL[k], count: n.get(k) ?? 0 })),
					{ want: "note" as const, label: "Notes", count: n.get("note") ?? 0 },
				];
			},
			exts: () => this.files?.extCounts() ?? new Map(),
		};
		// A build moving on: the open window's search again (its rows kept), the Files tab drawn again.
		this.filesApi.onChange = (found) => {
			if (found && this.modal?.shown) search.refresh();
			this.settingTab?.filesChanged();
		};
	}

	/** Files turned on (its first discovery runs now) or off (its worker stops; its index is kept). */
	setFiles(on: boolean): void {
		if (!this.built) return;
		if (!on) {
			this.stopOcr();
			this.files?.stop();
			this.files = null;
			return;
		}
		if (this.files) return;
		this.files = this.newFiles();
		void this.files.catchUp().catch((e: unknown) => noted("files.catch-up", e));
	}
}

/**
 * Jet's settings tab, drawn like Jade's: a header with live
 * numbers, a search over Jet's own settings, tabs by subject, one card per feature with its options
 * under it. Jet draws it itself, so it looks the same on Obsidian 1.8–1.12; only editing a
 * scope and the Generate review differ there (a dialog instead of a page). Every value is read and
 * written through `getControlValue` / `setControlValue`, one place per setting.
 */
import { type App, Menu, Notice, PluginSettingTab, setIcon } from "obsidian";
import { BUILD_ID } from "./build-id";
import { STEM_LANGUAGES } from "./engine/stem/languages";
import { clearIndex, rebuild, statusNow } from "./index-status";
import { closeSettings, hotkeyLabel, openHotkeys, openJetSettings, tapOwnedElsewhere } from "./internals";
import {
	clashes,
	type Combo,
	comboLabel,
	KEY_ACTIONS,
	type KeyAction,
	keyActions,
	keyMap,
	comboOf,
	isTap,
	refusal,
	sameCombo,
	tapClash,
	tapKeyNames,
	tapLabel,
	tapOf,
	type TapKey,
} from "./keys/keymap";
import { NTH, NTH_WHAT, nthAsk, nthKeys, nthMod, nthNote, nthPress, nthRefusal, nthTaken } from "./keys/nth";
import { OneTap } from "./keys/tap";
import { MODEL } from "./meaning/model";
import { modeOf, type Scope } from "./scopes/model";
import { obsidianSnapshot } from "./scopes/snapshot-obsidian";
import { type GenerateHost, openGenerate } from "./settings/generate-page";
import { MEANING_LONG, MEANING_WHAT, MeaningConfirm, questionsText } from "./settings/meaning-settings";
import { pickFolder } from "./settings/rule-pickers";
import { openScopeEditor, settingRow } from "./settings/scope-editor";
import { addScope, MODE_LABEL, type ScopesHost } from "./settings/scopes-page";
import type JetSearchPlugin from "./main";
import { fail } from "./diag/diag";
import { TRACE_MINUTES, trace } from "./diag/trace";
import { FILES_MAX_MB } from "./data";
import { FAMILIES, type FamilyId, PILLS, parseExts, shortExts, TEXT_EXTS } from "./files/ui/families";
import { ASK_MS, GPU_ASK_MS, limitText, sizeText, spanText, within } from "./files/ui/api";
import { HARD_MAX_FILE_MB } from "./files/pool/budget";
import { BuildConfirm, FAST_CORES, OcrConfirm, OcrLangs } from "./files/ui/confirms";
import { ocrSignature } from "./files/ocr/cache";
import { langPlan } from "./files/ocr/langs";
import { type GpuProbe, keptIfFound, probeHere } from "./files/ocr/gpu-probe";
import { ocrOffer } from "./files/ocr/offer";
import { offerSet, runSet } from "./files/ocr/pack-set";
import { IMAGE_EXTENSIONS } from "./files/readers/exts";
import { excluder, folderRule } from "./index/gather";
import { FilePick } from "./files/ui/file-pick";
import { pinsCard, QUICK, quickCard } from "./settings/pins-cards";
import { moveSlot, pickSlot, type QuickId, resolveSlots } from "./quick/pool";

const LANGUAGE_NAMES: Record<string, string> = {
	en: "English",
	fr: "French",
	de: "German (and its compound words)",
	es: "Spanish",
	it: "Italian",
	pt: "Portuguese",
	nl: "Dutch (and compounds)",
	sv: "Swedish (and compounds)",
	ar: "Arabic",
	ru: "Russian",
	nb: "Norwegian (Bokmål)",
	da: "Danish",
	el: "Greek",
	tr: "Turkish",
	pl: "Polish",
	cs: "Czech",
	he: "Hebrew",
	hi: "Hindi",
	mr: "Marathi",
};

/** Control keys of the word-forms toggles: `stem:<language>`. */
const STEM = "stem:";
/** Control keys of the Files type switches: `fam:<family>`. */
const FAM = "fam:";
/** Control keys of the keys in the window: `key:<action>` (a combo, or null for the default). */
const KEY = "key:";

export type SettingsPage = "open" | "results" | "scopes" | "meaning" | "files" | "index" | "advanced";

const TABS: ReadonlyArray<{ id: SettingsPage; name: string; lead: string }> = [
	{ id: "open", name: "Open & keys", lead: "Opening Jet, and the keys inside it." },
	{ id: "results", name: "Results", lead: "What a search shows." },
	{ id: "scopes", name: "Scopes", lead: "Search inside a project, an area or any group of notes." },
	{ id: "meaning", name: "Meaning", lead: "Questions answered by notes that mean the same, in any words." },
	{ id: "files", name: "Files", lead: "PDFs, Office files and more, searched like notes." },
	{ id: "index", name: "Index", lead: "The search index on this device." },
	{ id: "advanced", name: "Advanced", lead: "Word forms, folders to leave out, and the version." },
];

type Card = { card: HTMLElement; row: HTMLElement; opts: () => HTMLElement };

// Drawn by Jet itself: the same tabs and cards on Obsidian 1.8–1.12 and 1.13+;
// its own search box replaces Obsidian's settings search for these settings.
/**
 * The time left to give pages a meaning, as a range: about 0.8 to 2 ms a page on one core (measured
 * 0.76 to 1.2 ms per page, wider for a busy computer).
 */
export const meaningEta = (pages: number): string => {
	const lo = Math.round((pages * 0.8) / 1000);
	const hi = Math.round((pages * 2) / 1000);
	if (hi < 5) return "a few seconds left";
	if (hi < 120) return `${Math.max(1, lo)} to ${hi} seconds left`;
	return `${Math.max(1, Math.round(lo / 60))} to ${Math.round(hi / 60)} minutes left`;
};

/** A key as its row in Keys in Jet writes it: a tap of a modifier says so (⌃ tap). */
const keyText = (c: Combo): string => (isTap(c) ? `${comboLabel(c)} tap` : comboLabel(c));

export class JetSettingTab extends PluginSettingTab {
	private page: SettingsPage = "open";
	private query = "";
	/** Between display() and hide(): changes draw the tab again. */
	private shown = false;
	/** The action (or the number keys) waiting for a key press, and why the last key was refused. */
	private recording: KeyAction | typeof NTH | null = null;
	private keyMsg = "";
	private stopRecording: (() => void) | null = null;

	constructor(
		app: App,
		private readonly owner: JetSearchPlugin,
	) {
		super(app, owner);
	}

	// ── Values ──────────────────────────────────────────────────────────────────

	getControlValue(key: string): unknown {
		const s = this.owner.data.settings;
		const scope = this.scopeKey(key);
		if (scope) return scope.field === "mode" ? scope.s.mode : scope.s.combine;
		if (key === `${KEY}${NTH}`) return nthKeys(nthMod(s.keys));
		if (key.startsWith(KEY)) {
			const a = KEY_ACTIONS.find((x) => x.id === key.slice(KEY.length));
			return a ? comboLabel(keyMap(s.keys)[a.id]) : undefined;
		}
		if (key === "traceMinutes") return String(s.traceMinutes);
		if (key === "ranksApply") return s.ranksApply;
		if (key.startsWith(QUICK)) return resolveSlots(s.quick)[Number(key.slice(QUICK.length)) - 1] ?? "none";
		if (key === "traceNextStart") return s.traceNextStart;
		if (key === "whatsNew") return s.whatsNew;
		if (key === "scopesWhenNew") return s.scopesWhenNew;
		if (key === "scopeMode") return s.scopeMode;
		if (key === "scopeAnother") return s.scopeAnother;
		if (key === "scopeJoin") return s.scopeJoin;
		if (key === "meaning") return s.meaning && this.owner.meaning.installed();
		if (key === "questionShows") return s.questionShows;
		if (key === "bothLayout") return s.bothLayout;
		if (key === "meaningLong") return s.meaningLong;
		if (key === "answers") return s.answers;
		if (key === "files") return s.files;
		if (key === "filesLayout") return s.filesLayout;
		if (key === "filesMaxMB") return String(s.filesMaxMB);
		if (key === "filesSpeed") return s.filesSpeed;
		if (key === "filesMeaning") return s.filesMeaning;
		if (key === "filesOcr") return s.filesOcr;
		if (key.startsWith(FAM)) {
			const id = key.slice(FAM.length) as FamilyId;
			return s.filesFamilies[id] ?? FAMILIES.find((f) => f.id === id)?.default ?? false;
		}
		if (key.startsWith(STEM)) return s.stemming.includes(key.slice(STEM.length));
		switch (key) {
			case "tapKey":
				return s.tapKey;
			case "shiftInterval":
				return String(s.shiftInterval);
			case "newTab":
				return s.newTab;
			case "switchTab":
				return s.switchTab;
			case "excerpts":
				return s.excerpts;
			case "preview":
				return s.preview;
			case "persistFilters":
				return s.persistFilters;
			case "fixKeys":
				return s.fixKeys;
			case "readout":
				return s.readout;
			case "syntaxTip":
				return s.syntaxTip;
			case "exclude":
				return s.exclude.join("\n");
			default:
				return undefined;
		}
	}

	setControlValue(key: string, value: unknown): void {
		const s = this.owner.data.settings;
		const scope = this.scopeKey(key);
		if (scope) {
			if (
				scope.field === "mode" &&
				(value === "default" || value === "suggest" || value === "auto" || value === "in-only")
			)
				scope.s.mode = value;
			if (scope.field === "combine") {
				scope.s.combine = value === "all" ? "all" : "any";
				this.owner.scopes.reset();
			}
			this.owner.save();
			this.redraw();
			return;
		}
		if (key.startsWith(KEY)) {
			this.setKey(key.slice(KEY.length), value);
			return;
		}
		if (key === "meaning") {
			const m = this.owner.meaning;
			if (value === true && !m.installed()) {
				// Nothing is fetched before you confirm.
				new MeaningConfirm(this.app, m, this.app.vault.getMarkdownFiles().length, () => this.redraw()).open();
				return;
			}
			void m
				.set(value === true)
				.catch((e: unknown) => fail("meaning.switch", "Jet Search: search by meaning could not be switched", e))
				.then(() => this.redraw());
			return;
		}
		if (key === "files" && value === true && !s.files) {
			// Nothing is read before you confirm: the work, the time, the disk and what is left out first.
			this.confirmBuild("first");
			return;
		}
		if (key === "filesOcr" && value === true && !s.filesOcr) {
			this.confirmOcr();
			return;
		}
		if (
			key === "filesLayout" ||
			key === "filesSpeed" ||
			key === "filesMaxMB" ||
			key === "filesMeaning" ||
			key === "filesOcr"
		) {
			if (key === "filesLayout") s.filesLayout = value === "list" ? "list" : "block";
			if (key === "filesSpeed") s.filesSpeed = value === "balanced" || value === "fast" ? value : "gently";
			if (key === "filesMaxMB") {
				const n = Number(value);
				if ((FILES_MAX_MB as readonly number[]).includes(n)) s.filesMaxMB = n;
			}
			if (key === "filesOcr") {
				// Off: OCR stops; the pictures stay found by name and kind, the text read so far stays
				// searchable, and the downloads stay for the next time it is turned on.
				s.filesOcr = value === true;
				if (!s.filesOcr) this.owner.stopOcr();
			}
			// Find files by meaning: saved, and a running files worker told at once.
			if (key === "filesMeaning") this.owner.setFilesMeaning(value === true);
			else this.owner.save();
			if (key === "filesSpeed") this.owner.filesSettingsChanged("speed");
			if (key === "filesMaxMB") this.owner.filesSettingsChanged("limit");
			if (key === "filesSpeed") this.redraw();
			return;
		}
		if (key.startsWith(FAM)) {
			const id = key.slice(FAM.length) as FamilyId;
			if (FAMILIES.some((f) => f.id === id)) s.filesFamilies = { ...s.filesFamilies, [id]: value === true };
			this.owner.save();
			this.owner.filesSettingsChanged("types");
			return;
		}
		if (key === "ranksApply") {
			s.ranksApply = value === "best" ? "best" : "every";
			this.owner.save();
			return;
		}
		if (key.startsWith(QUICK)) {
			const slot = Number(key.slice(QUICK.length)) - 1;
			if (slot >= 0 && slot < s.quick.length)
				s.quick = pickSlot(s.quick, slot, value === "none" ? null : (value as QuickId));
			this.owner.save();
			this.redraw();
			return;
		}
		if (key === "traceMinutes") {
			const n = Number(value);
			if ((TRACE_MINUTES as readonly number[]).includes(n)) s.traceMinutes = n;
			this.owner.save();
			return;
		}
		if (key === "traceNextStart") {
			s.traceNextStart = value === true;
			this.owner.save();
			return;
		}
		if (key === "whatsNew") {
			s.whatsNew = value === true;
			this.owner.save();
			return;
		}
		if (key === "questionShows") {
			if (value === "both" || value === "meaning" || value === "words") s.questionShows = value;
			this.owner.save();
			return;
		}
		if (key === "readout") {
			if (value === "icons" || value === "text" || value === "none") s.readout = value;
			this.owner.save();
			return;
		}
		if (key === "bothLayout") {
			if (value === "groups" || value === "first" || value === "ranked") s.bothLayout = value;
			this.owner.save();
			return;
		}
		if (key === "meaningLong") {
			s.meaningLong = value === true;
			this.owner.save();
			return;
		}
		if (key === "answers") {
			s.answers = value === true;
			this.owner.save();
			return;
		}
		if (key === "scopeMode") {
			s.scopeMode = value === "auto" || value === "in-only" ? value : "suggest";
			this.owner.save();
			this.redraw();
			return;
		}
		if (key === "scopesWhenNew") {
			s.scopesWhenNew = value === "add" || value === "nothing" ? value : "tell";
			this.owner.save();
			return;
		}
		if (key === "scopeAnother") {
			s.scopeAnother = value === "switch" ? "switch" : "add";
			this.owner.save();
			return;
		}
		if (key === "scopeJoin") {
			s.scopeJoin = value === "all" ? "all" : "any";
			this.owner.save();
			return;
		}
		if (key.startsWith(STEM)) {
			const lang = key.slice(STEM.length);
			s.stemming = value === true ? [...new Set([...s.stemming, lang])] : s.stemming.filter((x) => x !== lang);
			this.owner.save();
			if (this.owner.client.running) void this.owner.client.call({ op: "configure", stemming: s.stemming });
			void this.owner.files?.configure(this.owner.filesConfig()).catch(() => undefined);
			return;
		}
		switch (key) {
			case "tapKey":
				if (tapKeyNames().some(([k]) => k === value)) s.tapKey = value as TapKey;
				this.owner.save();
				// The window's row comes and goes with it; the keys card's ⇧⇧ follows.
				this.redraw();
				return;
			case "shiftInterval":
				{
					// Only a window the setting offers a range for; anything else is ignored.
					const n = Number(value);
					if (Number.isFinite(n) && n >= 150 && n <= 1000) s.shiftInterval = n;
				}
				break;
			case "newTab":
				s.newTab = value === true;
				this.owner.save();
				// What Switch to opened tab says ⌘↵ does follows it.
				this.redraw();
				return;
			case "switchTab":
				s.switchTab = value === true;
				break;
			case "excerpts":
				s.excerpts = value === true;
				break;
			case "preview":
				s.preview = value === true;
				break;
			case "persistFilters":
				s.persistFilters = value === true;
				if (!s.persistFilters) this.owner.data.last = null;
				break;
			case "fixKeys":
				s.fixKeys = value === true;
				break;
			case "syntaxTip":
				s.syntaxTip = value === true;
				break;
			case "files":
				s.files = value === true;
				this.owner.setFiles(s.files);
				this.owner.save();
				// Off: the tab is the one switch again.
				this.redraw();
				return;
			case "exclude":
				// Written as Obsidian writes paths, so a rule typed with Windows slashes leaves its folder out.
				s.exclude = String(value).split("\n").map(folderRule).filter(Boolean);
				break;
			default:
				return;
		}
		this.owner.save();
	}

	/**
	 * A key for an action: a combo, or null for its default. Refused (and said why, under the keys)
	 * when Jet keeps it, it types text or another action has it.
	 */
	private setKey(id: string, value: unknown): void {
		if (id === NTH) {
			this.setNth(value);
			return;
		}
		const a = KEY_ACTIONS.find((x) => x.id === id);
		if (!a) return;
		const keys = this.owner.data.settings.keys;
		const c = value as Combo | null;
		if (c === null) {
			// Its default back, unless another action has that key now (both would sit on it).
			const rest = { ...keys };
			delete rest[a.id];
			const why = refusal(keyMap(rest), a.id, a.key, this.owner.data.settings.tapKey) ?? nthTaken(rest, a.key);
			if (why) {
				this.keyMsg = `${why} Change that one first.`;
				this.redraw();
				return;
			}
			delete keys[a.id];
		} else {
			if (!c || typeof c.key !== "string" || !Array.isArray(c.mods)) return;
			const why = refusal(keyMap(keys), a.id, c, this.owner.data.settings.tapKey) ?? nthTaken(keys, c);
			if (why) {
				this.keyMsg = why;
				this.redraw();
				return;
			}
			if (sameCombo(c, a.key)) delete keys[a.id];
			else keys[a.id] = { mods: [...c.mods], key: c.key };
		}
		this.keyMsg = "";
		this.owner.save();
		this.redraw();
	}

	/** `scope:<id>:mode` and `scope:<id>:combine` control keys. */
	private scopeKey(key: string): { s: Scope; field: "mode" | "combine" } | null {
		const m = /^scope:(.+):(mode|combine)$/.exec(key);
		const s = m ? this.owner.data.scopes.find((x) => x.id === m[1]) : undefined;
		return m && s ? { s, field: m[2] as "mode" | "combine" } : null;
	}

	// ── Drawing ────────────────────────────────────────────────────────────────

	display(): void {
		this.shown = true;
		const root = this.containerEl;
		root.empty();
		root.addClass("jet-settings");
		this.header(root);
		this.tabs(root);
		this.drawBody(root.createDiv({ cls: "jet-set-body" }));
	}

	hide(): void {
		this.shown = false;
		this.stopRecording?.();
		// The Files counts are read again next time.
		this.filesSkipped = null;
		this.filesAsked = false;
	}

	/** Open the settings at a page (the window's "Manage ↗", a chip's "Edit scope"), and a scope's editor. */
	openAt(page: SettingsPage, scopeId?: string): void {
		this.page = page;
		this.query = "";
		openJetSettings(this.app, this.owner.manifest.id);
		const s = scopeId ? this.owner.data.scopes.find((x) => x.id === scopeId) : undefined;
		if (s)
			openScopeEditor(
				this.scopesHost(() => true),
				s,
			);
	}

	/** Draw the tab again with fresh values (after a rebuild or a clear, or a change made elsewhere). */
	refresh(): void {
		this.redraw();
	}

	/** Drawn again in place, where you were scrolled to, typing in the search box if you were, and with focus
	 * on the switch or the dropdown you had it on (a switch that draws the page again, for the keyboard). */
	private redraw(): void {
		if (!this.shown) return;
		const top = this.containerEl.scrollTop;
		const box = this.containerEl.querySelector<HTMLInputElement>("input.jet-set-search");
		const active = this.containerEl.ownerDocument.activeElement;
		const typing = !!box && active === box;
		const caret = typing ? [box.selectionStart ?? 0, box.selectionEnd ?? 0] : null;
		const control = active && this.containerEl.contains(active) ? active.getAttribute("data-key") : null;
		this.display();
		this.containerEl.scrollTop = top;
		if (caret) {
			const again = this.containerEl.querySelector<HTMLInputElement>("input.jet-set-search");
			again?.focus();
			again?.setSelectionRange(caret[0] ?? 0, caret[1] ?? 0);
		} else if (control)
			this.containerEl
				.querySelector<HTMLElement>(`[data-key="${CSS.escape(control)}"]`)
				?.focus({ preventScroll: true });
	}

	/** The files index moved on (a build, a Rebuild, a clear): its tab is drawn again while it is shown. */
	filesChanged(): void {
		if (this.page === "files" && !this.query) this.redraw();
	}

	/** Search by meaning's progress: drawn again only while its tab is the one shown (twice a second at most). */
	progressChanged(): void {
		if (this.page === "meaning" && !this.query) this.redraw();
	}

	private header(root: HTMLElement): void {
		const head = root.createDiv({ cls: "jet-set-head" });
		const title = head.createDiv({ cls: "jet-set-title" });
		title.createDiv({ cls: "jet-set-mark", text: "J" });
		const text = title.createDiv({ cls: "jet-set-heading" });
		text.createDiv({ cls: "jet-set-h", text: "Jet Search" });
		text.createDiv({
			cls: "jet-set-sub",
			text: "Find any note as you type: names, text, scopes, filters and meaning.",
		});
		// Drawn at once and never changed later: a late change of the text made Obsidian 1.14 redraw forever.
		const x = statusNow(this.owner);
		const chips = title.createDiv({ cls: "jet-set-chips" });
		const chip = (strong: string, rest: string): void => {
			const c = chips.createSpan({ cls: "jet-set-chip" });
			c.createEl("b", { text: strong });
			c.appendText(rest);
		};
		if (this.owner.data.indexedAt === null) chip("Index", " not built yet");
		else chip(this.owner.feeder.indexable().toLocaleString(), " notes indexed");
		const n = this.owner.data.scopes.length;
		// With Files on, its count in the scopes' place.
		const fs = this.owner.files ? this.owner.filesApi.state() : null;
		if (fs && fs.files) chip(fs.files.toLocaleString(), ` file${fs.files === 1 ? "" : "s"}`);
		else chip(String(n), ` scope${n === 1 ? "" : "s"}`);
		if (x.size !== "—") chip(x.size.replace(/ on this device$/, ""), " on this device");
		const search = head.createEl("input", {
			cls: "jet-set-search",
			attr: { type: "search", placeholder: "Search these settings: a key, a scope, what it does…" },
		});
		search.value = this.query;
		search.addEventListener("input", () => {
			this.stopRecording?.();
			this.query = search.value.trim().toLowerCase();
			const body = this.containerEl.querySelector<HTMLElement>(".jet-set-body");
			if (body) this.drawBody(body);
			for (const t of Array.from(this.containerEl.querySelectorAll(".jet-set-tab")))
				t.toggleClass("is-active", !this.query && t.getAttr("data-page") === this.page);
		});
	}

	private tabs(root: HTMLElement): void {
		const bar = root.createDiv({ cls: "jet-set-tabs", attr: { role: "tablist" } });
		for (const t of TABS) {
			const el = bar.createDiv({
				cls: `jet-set-tab${this.page === t.id && !this.query ? " is-active" : ""}`,
				text: t.name,
				attr: { "data-page": t.id, role: "tab", tabindex: "0" },
			});
			const go = (): void => {
				// A key waiting for its press is let go: the press would land on a page you no longer see.
				this.stopRecording?.();
				this.page = t.id;
				this.query = "";
				this.redraw();
			};
			el.addEventListener("click", go);
			el.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") go();
			});
		}
	}

	private drawBody(body: HTMLElement): void {
		body.empty();
		if (this.query) {
			this.searchResults(body);
			return;
		}
		const t = TABS.find((x) => x.id === this.page) ?? TABS[0];
		if (!t) return;
		body.createDiv({ cls: "jet-set-lead", text: t.lead });
		this.drawPage(body, t.id);
	}

	private drawPage(body: HTMLElement, page: SettingsPage): void {
		if (page === "open") this.openPage(body);
		else if (page === "results") this.resultsPage(body);
		else if (page === "scopes") this.scopesPage(body);
		else if (page === "meaning") this.meaningPage(body);
		else if (page === "files") this.filesPage(body);
		else if (page === "index") this.indexPage(body);
		else this.advancedPage(body);
	}

	/**
	 * Every page's cards, kept where the search matches ("window" found the Keys
	 * card by its description). Names first: a card's name or search words keep it whole; a row's name
	 * (a setting, a key's action, a scope) keeps that row in its card. Descriptions count only when no
	 * name matches anywhere.
	 */
	private searchResults(body: HTMLElement): void {
		const q = this.query;
		const lead = body.createDiv({ cls: "jet-set-lead" });
		const draw = (): HTMLElement => {
			const all = body.createDiv();
			for (const t of TABS) this.drawPage(all, t.id);
			return all;
		};
		const has = (t: string | null | undefined): boolean => (t ?? "").toLowerCase().includes(q);
		const ROWS = ".setting-item, .jet-set-scope, tr";
		const rowName = (r: HTMLElement): string =>
			r.querySelector(".setting-item-name, b, td")?.textContent ?? r.textContent ?? "";
		const filter = (all: HTMLElement, byDesc: boolean): number => {
			let n = 0;
			for (const card of Array.from(all.querySelectorAll<HTMLElement>(".jet-set-card"))) {
				const name = card.querySelector(".jet-set-name")?.textContent ?? "";
				const head = byDesc ? (card.dataset.search ?? "") : `${name} ${card.dataset.words ?? ""}`;
				if (has(head)) {
					n++;
					continue;
				}
				let kept = 0;
				for (const r of Array.from(card.querySelectorAll<HTMLElement>(ROWS)))
					if (has(byDesc ? r.textContent : rowName(r))) kept++;
					else r.remove();
				if (kept) n++;
				else card.remove();
			}
			return n;
		};
		let all = draw();
		let n = filter(all, false);
		if (!n) {
			all.remove();
			all = draw();
			n = filter(all, true);
		}
		lead.setText(n ? `${n} matching` : "Nothing matches.");
	}

	/** One feature (Jade's cards): its icon, name and what it does, a control on the right, options under. */
	private card(
		parent: HTMLElement,
		o: { icon: string; name: string; desc: string; aliases?: string; off?: boolean; bold?: string },
	): Card {
		const card = parent.createDiv({
			cls: `jet-set-card${o.off ? " is-off" : ""}`,
			attr: { "data-search": `${o.name} ${o.desc} ${o.aliases ?? ""}`, "data-words": o.aliases ?? "" },
		});
		const row = card.createDiv({ cls: "jet-set-row" });
		setIcon(row.createDiv({ cls: "jet-set-icon" }), o.icon);
		const text = row.createDiv({ cls: "jet-set-text" });
		text.createDiv({ cls: "jet-set-name", text: o.name });
		if (o.desc) {
			const d = text.createDiv({ cls: "jet-set-desc" });
			// One phrase in bold (a command's name).
			const at = o.bold ? o.desc.indexOf(o.bold) : -1;
			if (at < 0 || !o.bold) d.setText(o.desc);
			else {
				d.appendText(o.desc.slice(0, at));
				d.createEl("b", { text: o.bold });
				d.appendText(o.desc.slice(at + o.bold.length));
			}
		}
		let opts: HTMLElement | null = null;
		return { card, row, opts: () => (opts ??= card.createDiv({ cls: "jet-set-opts" })) };
	}

	/** A switch for a setting, as Obsidian draws one. */
	private toggle(el: HTMLElement, key: string): HTMLElement {
		const t = el.createDiv({
			cls: `checkbox-container${this.getControlValue(key) === true ? " is-enabled" : ""}`,
			attr: { role: "switch", "data-key": key, tabindex: "0" },
		});
		const flip = (): void => {
			this.setControlValue(key, this.getControlValue(key) !== true);
			// As it is now (search by meaning waits for your confirm before it is on).
			t.toggleClass("is-enabled", this.getControlValue(key) === true);
		};
		t.addEventListener("click", flip);
		t.addEventListener("keydown", (e) => {
			if (e.key === " " || e.key === "Enter") {
				e.preventDefault();
				flip();
			}
		});
		return t;
	}

	private dropdown(
		el: HTMLElement,
		key: string,
		options: ReadonlyArray<readonly [string, string]>,
	): HTMLSelectElement {
		const sel = el.createEl("select", { cls: "dropdown", attr: { "data-key": key } });
		for (const [v, label] of options) sel.createEl("option", { text: label, attr: { value: v } });
		sel.value = String(this.getControlValue(key));
		sel.addEventListener("change", () => this.setControlValue(key, sel.value));
		return sel;
	}

	private button(el: HTMLElement, text: string, run: () => void, cls = ""): HTMLButtonElement {
		const b = el.createEl("button", { text, cls });
		b.addEventListener("click", run);
		return b;
	}

	private lab(a: KeyAction): string {
		return comboLabel(keyMap(this.owner.data.settings.keys)[a]);
	}

	// ── Open & keys ───────────────────────────────────────────────────

	private openPage(body: HTMLElement): void {
		const s = this.owner.data.settings;
		const open = this.card(body, {
			icon: "search",
			name: "Open Jet",
			desc: "Give Jet Search: Search notes any hotkey in Obsidian's Hotkeys: that is the usual way. A double tap of a modifier is extra, for those who like it.",
			bold: "Jet Search: Search notes",
			aliases: "hotkey shortcut Shift-Shift double shift tap",
		});
		this.button(open.row, "Set a hotkey ↗", () => openHotkeys(this.app, "Jet Search"));
		const o = open.opts();
		settingRow(o, "Hotkey", "From Obsidian's Hotkeys.").createSpan({
			cls: "jet-set-kbd",
			text: hotkeyLabel(this.app, `${this.owner.manifest.id}:open`) ?? "not set",
		});
		// Jade may already open Jet with a double tap of its own (you accepted its offer): say so, it wins.
		// A key another plugin taps for something else: Jet's own double tap stands down, so say that too.
		const name = (k: string): string => tapKeyNames().find(([x]) => x === k)?.[1] ?? k;
		const jade = this.owner.jade?.jadeTap() ?? null;
		const jadeName = jade ? name(jade) : null;
		const taken =
			s.tapKey !== "off" &&
			s.tapKey !== jade &&
			(this.owner.jade?.ownsTap(s.tapKey) ?? tapOwnedElsewhere(this.app, s.tapKey));
		this.dropdown(
			settingRow(
				o,
				"Double tap",
				"Two quick taps of one key, alone, open Jet. Off when another plugin already handles that key." +
					(taken ? ` Another plugin already uses a double tap of ${name(s.tapKey)}: pick another key.` : "") +
					(jadeName
						? ` Jade opens Jet with a double tap of ${jadeName} too; change that in Jade's settings.`
						: ""),
			),
			"tapKey",
			tapKeyNames(),
		);
		if (s.tapKey !== "off")
			this.dropdown(
				settingRow(o, "Double tap window", "The two taps must come within this time."),
				"shiftInterval",
				[
					["250", "250 ms"],
					["350", "350 ms"],
					["500", "500 ms"],
				],
			);
		this.toggle(
			settingRow(
				o,
				"Open in a new tab",
				`${this.lab("open")} opens results in a new tab, and ${this.lab("openOther")} in the same tab.`,
			),
			"newTab",
		);
		this.toggle(
			settingRow(
				o,
				"Switch to opened tab",
				`If a result is already open in a tab, ${this.lab("open")} switches to that tab. ${this.lab("openOther")} still opens ${s.newTab ? "it in the same tab" : "a new tab"}.`,
			),
			"switchTab",
		);
		this.keysCard(body);
	}

	private keysCard(body: HTMLElement): void {
		const s = this.owner.data.settings;
		const map = keyMap(s.keys);
		const c = this.card(body, {
			icon: "keyboard",
			name: "Keys in Jet",
			desc: "The keys inside the search window. Click a key to change it; ↺ puts its default back. A key another action already uses is refused, with which one. The hints in the window follow.",
			aliases: "shortcut hotkey keyboard help syntax tip",
		});
		this.button(c.row, "Reset all", () => {
			s.keys = {};
			this.keyMsg = "";
			this.owner.save();
			this.redraw();
		});
		const o = c.opts();
		const table = o.createEl("table", { cls: "jet-set-keys" });
		for (const a of keyActions()) {
			// The number keys, after the other ways to open.
			if (a.id === "create") this.nthRow(table);
			const tr = table.createEl("tr", { attr: { "data-action": a.id } });
			tr.createEl("td", { text: a.what });
			const td = tr.createEl("td");
			if (this.recording === a.id) {
				td.createSpan({ cls: "jet-set-rec", text: "Press a key… (Esc to cancel)" });
				continue;
			}
			// Changed from its default (a saved key that is now the default is not marked).
			const changed = !sameCombo(map[a.id], a.key);
			const k = td.createSpan({
				cls: `jet-set-kbd is-key${changed ? " is-changed" : ""}`,
				text: keyText(map[a.id]),
				attr: { role: "button", tabindex: "0", "aria-label": `Change the key for: ${a.what}` },
			});
			k.addEventListener("click", () => this.record(a.id));
			if (changed) {
				const r = td.createSpan({
					cls: "jet-set-reset",
					text: `↺ ${keyText(a.key)}`,
					attr: { role: "button", "aria-label": "Put the default back" },
				});
				r.addEventListener("click", () => this.setControlValue(`${KEY}${a.id}`, null));
			}
		}
		const tr = table.createEl("tr");
		tr.createEl("td", { text: "Search everywhere, and back" });
		tr.createEl("td").createSpan({
			cls: "jet-set-kbd is-fixed",
			text: tapLabel(s.tapKey) ?? "Off",
			attr: { title: "Your double tap, above" },
		});
		if (this.keyMsg) o.createDiv({ cls: "jet-set-keymsg", text: this.keyMsg });
		// Two actions on one key (a key you saved before it became another action's default): one never runs.
		const what = (id: KeyAction): string => KEY_ACTIONS.find((x) => x.id === id)?.what ?? id;
		for (const [x, y] of clashes(map))
			o.createDiv({
				cls: "jet-set-keymsg",
				text: `${comboLabel(map[x])} is on two actions: ${what(x)}, and ${what(y)}. Change one of them.`,
			});
		for (const a of keyActions())
			if (nthTaken(s.keys, map[a.id]))
				o.createDiv({
					cls: "jet-set-keymsg",
					text: `${comboLabel(map[a.id])} is on two actions: ${a.what}, and ${NTH_WHAT}. Change one of them.`,
				});
		// Help's tap on the key whose double tap you chose since: the double tap wins.
		if (tapClash(map, s.tapKey))
			o.createDiv({
				cls: "jet-set-keymsg",
				text: `A tap of ${comboLabel(map.help)} is also your double tap (${tapLabel(s.tapKey) ?? ""}), so help opens only from the hint strip. Change one of them.`,
			});
		this.toggle(
			settingRow(
				o,
				"Show a tip for the syntax at the caret",
				`One line above the hints says what the piece at the caret does (-draft, #tag, edited:7d), with ${keyText(map.help)} for help.`,
			),
			"syntaxTip",
		);
	}

	/**
	 * The number keys' row: their modifier with 1 to 9, or Off (the default). With ⌘ it says that Jet's
	 * window takes Obsidian's tab keys.
	 */
	private nthRow(table: HTMLElement): void {
		const mod = nthMod(this.owner.data.settings.keys);
		const tr = table.createEl("tr", { attr: { "data-action": NTH } });
		const what = tr.createEl("td", { text: NTH_WHAT });
		const note = mod ? nthNote(mod) : null;
		if (note) what.createDiv({ cls: "jet-set-keynote", text: note });
		const td = tr.createEl("td");
		if (this.recording === NTH) {
			td.createSpan({ cls: "jet-set-rec", text: `${nthAsk()} (Esc to cancel)` });
			return;
		}
		const k = td.createSpan({
			cls: `jet-set-kbd is-key${mod ? " is-changed" : ""}`,
			text: nthKeys(mod),
			attr: { role: "button", tabindex: "0", "aria-label": `Change the key for: ${NTH_WHAT}` },
		});
		k.addEventListener("click", () => this.record(NTH));
		if (!mod) return;
		const r = td.createSpan({
			cls: "jet-set-reset",
			text: `↺ ${nthKeys(null)}`,
			attr: { role: "button", "aria-label": "Put the default back" },
		});
		r.addEventListener("click", () => this.setControlValue(`${KEY}${NTH}`, null));
	}

	/** The number keys' modifier (a press naming it, or null: off), refused as any key is. */
	private setNth(value: unknown): void {
		const keys = this.owner.data.settings.keys;
		const c = value as Combo | null;
		if (c === null) delete keys[NTH];
		else {
			if (!c || typeof c.key !== "string" || !Array.isArray(c.mods)) return;
			const rest = { ...keys };
			delete rest[NTH];
			const why = nthRefusal(keyMap(rest), c);
			if (why) {
				this.keyMsg = why;
				this.redraw();
				return;
			}
			keys[NTH] = { mods: [...c.mods], key: "1" };
		}
		this.keyMsg = "";
		this.owner.save();
		this.redraw();
	}

	/** Wait for the next key press for `a` (Esc cancels); the window's own keys are not run meanwhile. */
	private record(a: KeyAction | typeof NTH): void {
		this.stopRecording?.();
		this.recording = a;
		this.keyMsg = "";
		const win = (this.containerEl as HTMLElement & { win?: Window }).win ?? window;
		const stop = (): void => {
			win.removeEventListener("keydown", onKey, true);
			win.removeEventListener("keyup", onUp, true);
			this.recording = null;
			this.stopRecording = null;
		};
		// Help's key can be a tap of a modifier: pressed and let go alone.
		const tap = a === "help" ? new OneTap(() => Infinity) : null;
		const onKey = (e: KeyboardEvent): void => {
			e.preventDefault();
			e.stopImmediatePropagation();
			tap?.keydown(e.key, e.repeat, e.timeStamp);
			if (e.key === "Escape") {
				stop();
				this.redraw();
				return;
			}
			const c = a === NTH ? nthPress(e) : comboOf(e);
			if (!c) return;
			stop();
			this.setControlValue(`${KEY}${a}`, c);
		};
		const onUp = (e: KeyboardEvent): void => {
			const c = tapOf(tap?.keyup(e.key, e.timeStamp) ?? "");
			if (!c) return;
			e.preventDefault();
			e.stopImmediatePropagation();
			stop();
			this.setControlValue(`${KEY}${a}`, c);
		};
		win.addEventListener("keydown", onKey, true);
		if (tap) win.addEventListener("keyup", onUp, true);
		this.stopRecording = stop;
		this.redraw();
	}

	// ── Results ────────────────────────────────────────────────────────────────

	private resultsPage(body: HTMLElement): void {
		const ex = this.card(body, {
			icon: "text",
			name: "Excerpts",
			desc: "A line around the best hit under each result found in the text.",
			aliases: "snippet",
		});
		this.toggle(ex.row, "excerpts");
		const pv = this.card(body, {
			icon: "eye",
			name: "Preview",
			desc: `The selected note, shown next to the results (${this.lab("preview")} toggles it).`,
		});
		this.toggle(pv.row, "preview");
		const keep = this.card(body, {
			icon: "pin",
			name: "Keep the last scope and filters",
			desc: "Search reopens with your last scope and filters; kept chips show a pin dot.",
			aliases: "persist remember pin chips",
		});
		this.toggle(keep.row, "persistFilters");
		const f = this.card(body, {
			icon: "filter",
			name: "Filters",
			desc: `Typed (status:draft, #tag, edited:7d) or from the bar (${this.lab("filters")}), with autocomplete for keys and values.`,
		});
		this.toggle(
			settingRow(f.opts(), "Fix a misspelt key", `“stauts:draft” offers status: with ${this.lab("accept")}.`),
			"fixKeys",
		);
		this.dropdown(
			settingRow(
				f.opts(),
				"Search box readout",
				"How the line under the box says what Jet reads. Icons: the chips' icons. Text: in words. None: no readout; the key hints on the right stay.",
			),
			"readout",
			[
				["icons", "Icons"],
				["text", "Text"],
				["none", "None"],
			],
		);
		const pins = {
			app: this.app,
			card: this.card.bind(this),
			button: (el: HTMLElement, text: string, run: () => void) => this.button(el, text, run),
			dropdown: this.dropdown.bind(this),
			get: (key: string) => this.getControlValue(key),
			set: (key: string, value: unknown) => this.setControlValue(key, value),
			lists: () => this.owner.data.settings.ranks,
			pins: this.owner.pins,
			actionsKey: this.lab("actions"),
			moveSlot: (from: number, to: number) => {
				const s = this.owner.data.settings;
				s.quick = moveSlot(s.quick, from, to);
				this.owner.save();
			},
			redraw: () => this.redraw(),
		};
		pinsCard(body, pins);
		quickCard(body, pins);
	}

	// ── Scopes ──────────────────────────────────────────────────────

	private scopesPage(body: HTMLElement): void {
		const h = this.scopesHost();
		const all = this.owner.data.scopes;
		const generatedBefore = all.some((s) => s.source === "generated");
		const fresh = h.newCount();
		const c = this.card(body, {
			icon: "layers",
			name: "Scopes",
			desc: `Type a scope's name, then ${this.lab("accept")}, or @name, to search only its notes. A note is in a scope when any of its rules matches.`,
			aliases: "generate find",
		});
		this.button(
			c.row,
			fresh ? `Review ${fresh} new…` : generatedBefore ? "Find new scopes" : "Generate…",
			() => h.generate(),
			"mod-cta",
		);
		const o = c.opts();
		this.dropdown(
			settingRow(
				o,
				"When typed, for every scope",
				`Suggest: ${this.lab("accept")} accepts. Auto: as soon as the name and a space are typed. in: only: only after in: or @. A scope can choose its own.`,
			),
			"scopeMode",
			[
				["suggest", "Suggest"],
				["auto", "Auto"],
				["in-only", "in: only"],
			],
		);
		this.dropdown(
			settingRow(
				o,
				"Another scope while one is on",
				"When Jet writes a scope (Tab on a name, or the menus). Add it: the search covers both. Switch to it: the new one replaces the first. A scope you type never takes one out.",
			),
			"scopeAnother",
			[
				["add", "Add it"],
				["switch", "Switch to it"],
			],
		);
		this.dropdown(
			settingRow(
				o,
				"When you add another scope",
				"Which notes a search in several scopes keeps. Type “and” or “or” between scope names to choose for one search.",
			),
			"scopeJoin",
			[
				["any", "Notes in any of them"],
				["all", "Notes in all of them"],
			],
		);
		this.dropdown(
			settingRow(
				o,
				"When new ones appear",
				"Jet checks after changes in your vault (a new folder that fits a pattern).",
			),
			"scopesWhenNew",
			[
				["tell", "Tell me"],
				["add", "Add them"],
				["nothing", "Do nothing"],
			],
		);
		// The list: each scope with its kind, notes and mode, and Edit (a page on 1.13+, a dialog before).
		const list = body.createDiv({
			cls: "jet-set-card jet-set-list",
			attr: { "data-search": "scopes list" },
		});
		const head = list.createDiv({ cls: "jet-set-listhead" });
		head.createSpan({
			cls: "jet-set-count",
			text: all.length ? `${all.length} scope${all.length === 1 ? "" : "s"}` : "No scopes yet",
		});
		if (fresh) head.createSpan({ cls: "jet-set-new", text: ` · ${fresh} new` });
		const editor = this.scopesHost(() => true);
		this.button(head, "Add scope", () => openScopeEditor(editor, addScope(editor)));
		if (!all.length) list.createDiv({ cls: "jet-set-empty", text: "Generate them, or add one by hand." });
		const every = this.owner.data.settings.scopeMode;
		for (const s of all) {
			const row = list.createDiv({ cls: "jet-set-scope", attr: { "data-id": s.id } });
			row.createEl("b", { text: s.name });
			row.createSpan({ cls: "jet-set-k", text: s.kind });
			const n = h.count(s.id);
			row.createSpan({
				cls: "jet-set-n",
				text: n === null ? "" : `${n.toLocaleString()} note${n === 1 ? "" : "s"}`,
			});
			row.createSpan({
				cls: "jet-set-m",
				text: s.mode === "default" ? `${MODE_LABEL[modeOf(s, every)]} · every scope` : MODE_LABEL[s.mode],
			});
			this.button(row, "Edit", () => openScopeEditor(editor, s));
		}
	}

	/**
	 * What the scope editor and Generate need. Counts are worked out only while the tab is on screen
	 * (Jet does nothing at start).
	 */
	/**
	 * `onScreen`: whether counts may be worked out now; the tab while it is shown, the scope editor
	 * always (it is on screen while it asks, and on 1.13+ the tab under it is not).
	 */
	private scopesHost(onScreen: () => boolean = () => this.containerEl.isConnected): ScopesHost {
		const keeper = this.owner.scopes;
		const shown = onScreen;
		return {
			app: this.app,
			scopes: () => this.owner.data.scopes,
			save: () => this.owner.save(),
			count: (id) => {
				if (!shown()) return null;
				keeper.ensure();
				return keeper.count(id);
			},
			ruleCount: (r) => (shown() ? keeper.ruleCount(r) : null),
			mentions: (id) => {
				const m = this.owner.mentionsOf(id);
				if (!m && shown()) void this.owner.measure(id);
				return m;
			},
			changed: () => {
				keeper.reset();
				this.redraw();
			},
			generate: () => openGenerate(this.generateHost()),
			canOpenPages: () => !!(this.app as unknown as { setting?: { openPage?: unknown } }).setting?.openPage,
			newCount: () => this.owner.watcher.fresh,
			everyMode: () => this.owner.data.settings.scopeMode,
		};
	}

	private generateHost(): GenerateHost {
		return {
			app: this.app,
			scopes: () => this.owner.data.scopes,
			setScopes: (scopes) => {
				this.owner.data.scopes = scopes;
			},
			save: () => this.owner.save(),
			changed: () => {
				this.owner.scopes.reset();
				this.owner.watcher.fresh = 0;
				this.redraw();
			},
			snapshot: () => obsidianSnapshot(this.app, this.owner.data.settings.exclude),
		};
	}

	// ── Search by meaning ──────────────────────────────────────────────────────

	private meaningPage(body: HTMLElement): void {
		const m = this.owner.meaning;
		const on = m.available();
		const c = this.card(body, {
			icon: "brain",
			name: "Search by meaning",
			desc: MEANING_WHAT,
			aliases: "semantic embedding model question",
			off: !on,
		});
		this.toggle(c.row, "meaning");
		if (!on) return;
		const o = c.opts();
		this.dropdown(settingRow(o, "A question shows", questionsText(this.lab("meaning"))), "questionShows", [
			["both", "Both"],
			["meaning", "By meaning"],
			["words", "By words"],
		]);
		// How both are shown: a setting with three layouts.
		this.dropdown(
			settingRow(
				o,
				"Both, shown as",
				"Two groups: by words, then what only meaning found. Found both ways first: those, then words, then meaning. One list: ranked together, a badge on each row.",
			),
			"bothLayout",
			[
				["groups", "Two groups"],
				["first", "Found both ways first"],
				["ranked", "One list"],
			],
		);
		this.toggle(settingRow(o, "Long searches go by meaning too", MEANING_LONG), "meaningLong");
		// Answers (experiment).
		this.toggle(
			settingRow(
				o,
				"Find answers (experiment)",
				"A question lists its notes by the line that answers it, shows that line under each, and outlines it in the preview.",
			),
			"answers",
		);
		const p = this.owner.feeder.meaningProgress;
		const notes = this.app.vault.getMarkdownFiles().length;
		const rb = this.button(
			settingRow(
				o,
				"Notes",
				p
					? `Giving notes their meaning: ${p.done.toLocaleString()} of ${p.total.toLocaleString()}…`
					: `${notes.toLocaleString()} notes · each gets one vector, in the background, newest first; it follows your edits.`,
			),
			"Rebuild",
			() => {
				rb.disabled = true;
				rb.setText("Rebuilding…");
				void m.rebuild().then(
					() => this.redraw(),
					(e: unknown) => {
						fail("meaning.vectors", "Jet Search: making the vectors failed", e);
						new Notice("Search by meaning: the notes could not be given their meaning (see the console).");
						this.redraw();
					},
				);
			},
		);
		this.button(
			settingRow(
				o,
				"Model",
				`${MODEL.id} · static (one vector per note) · ${(m.installedBytes() / 1e6).toFixed(1)} MB in Jet's folder`,
			),
			"Remove the model",
			() => void m.remove().then(() => this.redraw()),
			"mod-warning",
		);
	}

	// ── Files ──────────────────────────────────────────────────────────────────

	/** The skipped files' counts for the summary card, read when the tab is drawn (null: not yet). */
	private filesSkipped: { skipped: number; sync: number } | null = null;

	private filesPage(body: HTMLElement): void {
		const s = this.owner.data.settings;
		const on = s.files && !!this.owner.files;
		const api = this.owner.filesApi;
		const c = this.card(body, {
			icon: "files",
			name: "Search files",
			desc: "Finds words inside PDFs, Office files, ebooks and more.",
			aliases: "files documents pdf office word excel powerpoint ebook epub",
			off: !on,
		});
		this.toggle(c.row, "files");
		if (!on) return;
		const o = c.opts();
		// One row per family, with its extensions.
		const row = (name: string, pills: readonly string[], desc = ""): HTMLElement => {
			const r = o.createDiv({ cls: "setting-item" });
			const info = r.createDiv({ cls: "setting-item-info" });
			info.createDiv({ cls: "setting-item-name", text: name });
			if (pills.length || desc) {
				const d = info.createDiv({ cls: "setting-item-description" });
				for (const p of pills) d.createSpan({ cls: "fx-pill", text: p });
				if (desc) d.appendText(desc);
			}
			return r.createDiv({ cls: "setting-item-control" });
		};
		for (const f of FAMILIES) {
			if (f.id === "legacy") continue;
			if (f.id === "text") {
				const ctl = row(f.name, []);
				const exts = s.filesTextExts ?? TEXT_EXTS;
				const box = ctl.createEl("input", { cls: "fx-ext", attr: { type: "text", spellcheck: "false" } });
				// Cut short until you edit it; the whole list while you do.
				box.value = shortExts(exts);
				box.addEventListener("focus", () => (box.value = exts.join(", ")));
				box.addEventListener("keydown", (e) => {
					if (e.key === "Enter") box.blur();
				});
				box.addEventListener("blur", () => {
					const next = parseExts(box.value);
					const same = next.length === TEXT_EXTS.length && next.every((x) => TEXT_EXTS.includes(x));
					s.filesTextExts = same || !next.length ? null : next;
					this.owner.save();
					this.owner.filesSettingsChanged("types");
					box.value = shortExts(s.filesTextExts ?? TEXT_EXTS);
				});
				this.toggle(ctl, `${FAM}${f.id}`);
				continue;
			}
			this.toggle(row(f.name, PILLS[f.id] ?? f.exts), `${FAM}${f.id}`);
		}
		// Older Office formats: only when the vault has such files.
		const legacy = this.app.vault
			.getFiles()
			.filter((f) => ["doc", "xls", "ppt"].includes(f.extension.toLowerCase())).length;
		if (legacy)
			this.toggle(
				row(
					"Older Office formats",
					[],
					`${legacy.toLocaleString()} file${legacy === 1 ? " uses" : "s use"} doc, xls or ppt. Turn on?`,
				),
				`${FAM}legacy`,
			);
		this.dropdown(
			settingRow(o, "Skip files larger than", `Jet reads files of up to ${limitText(HARD_MAX_FILE_MB)}.`),
			"filesMaxMB",
			FILES_MAX_MB.map((mb) => [String(mb), limitText(mb)] as const),
		);
		this.dropdown(
			settingRow(o, "Where files appear", `${this.lab("filesLayout")} switches it in the search window.`),
			"filesLayout",
			[
				["block", "Their own block"],
				["list", "One list"],
			],
		);
		const cores = typeof navigator === "undefined" ? 8 : (navigator.hardwareConcurrency ?? 8);
		const uses = {
			gently: "Gently uses one core.",
			balanced: "Balanced uses two cores.",
			fast: "Fast uses three cores.",
		}[s.filesSpeed];
		this.dropdown(settingRow(o, "Work in the background", uses), "filesSpeed", [
			["gently", "Gently"],
			["balanced", "Balanced"],
			...(cores >= FAST_CORES || s.filesSpeed === "fast" ? [["fast", "Fast"] as const] : []),
		]);
		// Find files by meaning: only with Search by meaning on.
		if (this.owner.meaning.available()) {
			const m = this.card(body, {
				icon: "brain",
				name: "Find files by meaning",
				desc: "Also finds pages that say it in other words. Off until you turn it on.",
				aliases: "semantic meaning files pages",
				off: !s.filesMeaning,
			});
			this.toggle(m.row, "filesMeaning");
		}
		const ocr = this.card(body, {
			icon: "scan-text",
			name: "Search text in scans and images",
			desc: "Reads scanned PDF pages, screenshots and photos on this device. Turning it on shows what will be downloaded first.",
			aliases: "ocr scan image photo screenshot",
			off: !s.filesOcr,
		});
		if (s.filesOcr) this.button(ocr.row, "Languages…", () => this.ocrLanguages());
		this.toggle(ocr.row, "filesOcr");
		this.filesIndexCard(body);
		const st = api.state();
		const sk = this.filesSkipped;
		if (!sk)
			void api
				.skipped()
				.then((list) => {
					const sync = list.filter((x) => x.reason === "sync").length;
					this.filesSkipped = { skipped: list.length - sync, sync };
					if (this.page === "files") this.redraw();
				})
				// The worker stopped (Files turned off): the card shows what it knew.
				.catch(() => undefined);
		const sum = this.card(body, {
			icon: "file-warning",
			name: "Skipped files",
			desc: "",
			aliases: "skipped never index retry password damaged",
		});
		const d =
			sum.card.querySelector(".jet-set-desc") ??
			sum.card.querySelector(".jet-set-text")?.createDiv({ cls: "jet-set-desc" });
		const sd = (d as HTMLElement).createSpan({ cls: "fx-sum-d" });
		const never = s.filesNever.length;
		if (!sk) sd.appendText(st.skipped ? `${st.skipped.toLocaleString()} skipped.` : "Counting…");
		else if (!sk.skipped && !never && !sk.sync) sd.appendText("None: every file is searchable.");
		else {
			sd.createEl("b", { text: `${sk.skipped.toLocaleString()} skipped` });
			sd.appendText(`, ${never.toLocaleString()} never indexed, ${sk.sync.toLocaleString()} waiting for sync.`);
		}
		this.button(sum.row, "Review…", () => this.owner.openSkipped());
	}

	/** The Files index card: progress while it reads, its size with Clear, when it was updated. */
	private filesIndexCard(body: HTMLElement): void {
		const api = this.owner.filesApi;
		const st = api.state();
		const reading = st.phase !== "ready";
		const c = this.card(body, {
			icon: "database",
			name: "Files index",
			desc: reading
				? `${st.phase === "rebuilding" ? "Rebuilding" : "Reading"} · ${st.done.toLocaleString()} of ${st.files.toLocaleString()} searchable`
				: st.files
					? `Ready · ${st.files.toLocaleString()} file${st.files === 1 ? "" : "s"}`
					: "Not built yet",
			aliases: "rebuild clear files index progress",
		});
		this.button(c.row, "Rebuild…", () => this.confirmBuild("rebuild"));
		const o = c.opts();
		if (reading) {
			const ctl = settingRow(o, "Files");
			const desc = ctl.parentElement
				?.querySelector(".setting-item-info")
				?.createDiv({ cls: "setting-item-description" });
			if (desc) {
				desc.appendText(`${st.done.toLocaleString()} of ${st.files.toLocaleString()}`);
				const pct = st.files ? Math.floor((100 * st.done) / st.files) : 0;
				const pr = desc.createDiv({ cls: "fx-pr" });
				pr.createEl("progress", { cls: "fx-prog", attr: { value: String(pct), max: "100" } });
				pr.createSpan({ cls: "fx-pct", text: `${pct}%` });
				// A range only once there is enough to go on.
				desc.createDiv({
					cls: "fx-eta",
					text:
						st.done < 20 && pct < 5
							? "counting…"
							: "names are searchable already; text as each file is read",
				});
			}
		}
		const m = st.meaning;
		if (m) {
			// Find files by meaning: the pages given a meaning, in the background after their words.
			const row = settingRow(o, "Meaning of pages");
			const desc = row.parentElement
				?.querySelector(".setting-item-info")
				?.createDiv({ cls: "setting-item-description" });
			if (desc) {
				desc.appendText(`${m.pages.toLocaleString()} of ${m.allPages.toLocaleString()}`);
				const left = Math.max(0, m.allPages - m.pages);
				if (m.waiting > 0 && left > 0) {
					const pct = m.allPages ? Math.floor((100 * m.pages) / m.allPages) : 0;
					const pr = desc.createDiv({ cls: "fx-pr" });
					pr.createEl("progress", { cls: "fx-prog", attr: { value: String(pct), max: "100" } });
					pr.createSpan({ cls: "fx-pct", text: `${pct}%` });
					desc.createDiv({ cls: "fx-eta", text: meaningEta(left) });
				}
			}
		}
		const oc = st.ocr;
		if (oc && this.owner.data.settings.filesOcr) {
			// Scan and image search: the pages and pictures read of all that need it, and what OCR does now.
			const run = oc.run;
			const all = oc.pages + oc.images;
			const ctl = settingRow(o, "Text in scans and images");
			const desc = ctl.parentElement
				?.querySelector(".setting-item-info")
				?.createDiv({ cls: "setting-item-description" });
			if (desc) {
				const what = oc.images ? (oc.pages ? "pages and images" : "images") : "pages";
				desc.appendText(`${oc.done.toLocaleString()} of ${all.toLocaleString()} ${what}`);
				const pct = all ? Math.floor((100 * oc.done) / all) : 0;
				const working = !!run && oc.done < all;
				if (working) {
					const pr = desc.createDiv({ cls: "fx-pr" });
					pr.createEl("progress", { cls: "fx-prog", attr: { value: String(pct), max: "100" } });
					pr.createSpan({ cls: "fx-pct", text: `${pct}%` });
				}
				const eta = !run
					? oc.done < all
						? "starts with the next files search"
						: ""
					: run.missing
						? "the downloads for these languages are missing"
						: run.state === "paused"
							? "paused"
							: run.secondsLeft && oc.done < all
								? `${spanText(run.secondsLeft)} left${run.state === "waiting" ? " · waits while you type" : ""}`
								: "";
				if (eta) desc.createDiv({ cls: "fx-eta", text: eta });
			}
			if (run?.missing) this.button(ctl, "Set up…", () => this.confirmOcr());
			else if (run && oc.done < all)
				this.button(ctl, run.state === "paused" ? "Resume" : "Pause", () => {
					api.ocrPause(run.state !== "paused");
					this.redraw();
				});
		}
		this.button(
			settingRow(o, "On this device", st.bytes ? `${sizeText(st.bytes)}, outside the vault` : "Nothing yet"),
			"Clear",
			() => void api.clear().then(() => this.redraw()),
			"mod-warning",
		);
		const ago = (at: number): string => {
			const sec = Math.max(0, Math.round((Date.now() - at) / 1000));
			if (sec < 5) return "just now";
			if (sec < 90) return `${sec} s ago`;
			return sec < 5400 ? `${Math.round(sec / 60)} min ago` : new Date(at).toLocaleString();
		};
		settingRow(o, "Updated", st.updatedAt ? ago(st.updatedAt) : reading ? "Reading now" : "—");
		if (!this.filesAsked) {
			this.filesAsked = true;
			void api.refresh().catch(() => undefined);
		}
	}

	/** The state was asked for once per showing of the tab (it is then pushed while a build runs). */
	private filesAsked = false;

	/** Turning Files on, or Rebuild: the confirm with the work, the time and the disk first. */
	private confirmBuild(mode: "first" | "rebuild"): void {
		const s = this.owner.data.settings;
		const api = this.owner.filesApi;
		void api.estimate().then((estimate) => {
			new BuildConfirm(this.app, {
				mode,
				estimate,
				speed: s.filesSpeed,
				setSpeed: (sp) => {
					s.filesSpeed = sp;
					this.owner.save();
					this.owner.filesSettingsChanged("speed");
				},
				diskNow: api.state().bytes,
				left: {
					skipped: this.filesSkipped?.skipped ?? api.state().skipped,
					never: s.filesNever.length,
					folders: s.exclude.length,
				},
				setUpScans: () => this.setControlValue("filesOcr", true),
				review: () => (mode === "first" ? this.openAt("advanced") : this.owner.openSkipped()),
				start: (what) => {
					if (mode === "first") {
						s.files = true;
						this.owner.save();
						this.owner.setFiles(true);
						this.redraw();
						return;
					}
					void api.rebuild(what).then(() => this.redraw());
				},
			}).open();
		});
	}

	/**
	 * The check, made at the first confirm (never at start) and kept for the window's life once it found an
	 * adapter: an answer that comes after a confirm stopped waiting serves the next one, so a slow first answer
	 * does not keep full precision. An answer of none is asked again at the next confirm.
	 */
	private readonly gpuCheck = keptIfFound(probeHere);

	/** Scan and image search: its confirm, with what was found and what is downloaded. */
	private confirmOcr(): void {
		const s = this.owner.data.settings;
		const ocr = this.owner.ocr;
		// From the running worker only: a confirm never waits for the index to open.
		const files = this.owner.files;
		const left = excluder(this.app, s.exclude);
		const images = this.app.vault
			.getFiles()
			.filter((f) => IMAGE_EXTENSIONS.has(f.extension.toLowerCase()) && !left(f.path)).length;
		const offer = async () => {
			// Asked beside the counts, not after them: the confirm waits for the longer of the two only.
			const check = this.gpu();
			const sig = ocrSignature(langPlan(s.filesOcrLangs));
			const todo = files?.client.running ? await within(files.ocrTodo(sig), ASK_MS, []) : [];
			const pages = todo.filter((t) => !t.image).reduce((a, t) => a + t.pages.length, 0);
			const [installed, gpu] = await Promise.all([ocr.installed().catch(() => new Set<string>()), check]);
			const webgpu = gpu ? gpu.webgpu : typeof navigator !== "undefined" && "gpu" in navigator;
			return ocrOffer({ pages, images }, s.filesOcrLangs, { installed, webgpu, set: offerSet(installed, gpu) });
		};
		new OcrConfirm(this.app, {
			offer,
			languages: (done) => this.ocrLanguages(done),
			start: async (o, onProgress, signal) => {
				if (o.packs.length) await ocr.install(o.packs, (p) => onProgress(p.done, p.total), signal);
				s.filesOcr = true;
				this.owner.save();
				// Pictures come into the files index (their names at once, their text as OCR reads it).
				this.owner.filesSettingsChanged("types");
				this.owner.stopOcr();
				this.owner.startOcr();
				this.redraw();
			},
		}).open();
	}

	/** Languages… (the confirm, or the card while it is on): saved; when on, OCR starts again with them. */
	private ocrLanguages(done?: () => void): void {
		const s = this.owner.data.settings;
		const files = this.owner.files;
		// The languages the indexed words are written in, from the running worker only (never waited for long).
		const found = files?.client.running ? within(files.langs(), ASK_MS, []) : Promise.resolve([]);
		// Never waits for the WebGPU check: its sizes are those of the set installed, then of the check's answer.
		const check = this.gpuCheck();
		void Promise.all([this.owner.ocr.installed().catch(() => new Set<string>()), found.catch(() => [])]).then(
			([installed, found]) =>
				new OcrLangs(this.app, {
					chosen: s.filesOcrLangs,
					installed,
					set: offerSet(installed, null),
					later: check.then((gpu) => offerSet(installed, gpu)),
					found,
					save: (langs) => {
						s.filesOcrLangs = ["en", ...langs.filter((l) => l !== "en")];
						this.owner.save();
						if (done) return done();
						// On already: what the new languages need is downloaded after the confirm, only when no set
						// installed reads them (the worker reads with either: none is downloaded for one it would rather have).
						if (runSet(installed, langPlan(s.filesOcrLangs), null) === null) this.confirmOcr();
						else {
							this.owner.stopOcr();
							this.owner.startOcr();
						}
					},
				}).open(),
		);
	}

	/**
	 * This window's WebGPU, checked as the OCR worker checks its own (the same browser's), so no worker starts
	 * for a confirm: it picks the set of PP-OCR packs offered. Null: no answer in time.
	 */
	private gpu(): Promise<GpuProbe | null> {
		return within(this.gpuCheck(), GPU_ASK_MS, null);
	}

	// ── Index ──────────────────────────────────────────────────────────────────

	private indexPage(body: HTMLElement): void {
		// Drawn at once, never changed later: a late change of the text made Obsidian 1.14 redraw the tab forever.
		const x = statusNow(this.owner);
		const c = this.card(body, {
			icon: "database",
			name: "Index",
			desc: x.state,
			aliases: "rebuild status size clear",
		});
		const rb = this.button(c.row, "Rebuild", () => {
			rb.disabled = true;
			rb.setText("Rebuilding…");
			void rebuild(this.owner).then(
				() => this.redraw(),
				(e: unknown) => {
					fail("index.rebuild", "Jet Search: rebuild failed", e);
					new Notice("The search index could not be rebuilt (see the console).");
					rb.disabled = false;
					rb.setText("Rebuild");
				},
			);
		});
		const o = c.opts();
		settingRow(o, "Notes", x.notes);
		this.button(
			settingRow(
				o,
				"On this device",
				`${x.size === "—" ? "Not measured yet" : x.size}, outside the vault; one per vault.`,
			),
			"Clear",
			() => void clearIndex(this.owner).then(() => this.redraw()),
			"mod-warning",
		);
		settingRow(o, "Updated", x.updated);
	}

	// ── Advanced ───────────────────────────────────────────────────────────────

	private advancedPage(body: HTMLElement): void {
		const s = this.owner.data.settings;
		const wf = this.card(body, {
			icon: "languages",
			name: "Word forms",
			desc: "Running finds run; meetings finds meeting. One or more languages.",
			aliases: "stemming language plural",
		});
		const names = s.stemming.map((l) => LANGUAGE_NAMES[l] ?? l);
		const change = this.button(settingRow(wf.opts(), "Languages", names.join(", ") || "None"), "Change…", () => {
			const menu = new Menu();
			for (const lang of STEM_LANGUAGES)
				menu.addItem((i) =>
					i
						.setTitle(LANGUAGE_NAMES[lang] ?? lang)
						.setChecked(s.stemming.includes(lang))
						.onClick(() => {
							this.setControlValue(`${STEM}${lang}`, !s.stemming.includes(lang));
							this.redraw();
						}),
				);
			const r = change.getBoundingClientRect();
			menu.showAtPosition({ x: r.left, y: r.bottom });
		});
		// With Files on, one list for folders and files (Never index): a file keeps its name.
		const files = s.files;
		const ex = this.card(body, {
			icon: "folder-x",
			name: files ? "Folders and files to leave out" : "Folders to leave out",
			desc: files
				? "Folders are never searched; a file keeps its name. Obsidian's excluded files are left out too."
				: "Never searched. Obsidian's excluded files are left out too. Rebuild the index after changing.",
			aliases: "exclude ignore never index",
		});
		this.button(ex.row, "Add folder", () =>
			pickFolder(this.app, (r) => {
				if (r?.kind !== "folder" || s.exclude.includes(r.path)) return;
				this.setControlValue("exclude", [...s.exclude, r.path].join("\n"));
				this.redraw();
			}),
		);
		if (files)
			this.button(ex.row, "Add file", () =>
				new FilePick(
					this.app,
					(f) => void this.owner.filesApi.never([f.path]).then(() => this.redraw()),
				).open(),
			);
		const o = ex.opts();
		if (files) o.addClass("fx-list");
		if (!s.exclude.length && !(files && s.filesNever.length))
			settingRow(o, files ? "No folders or files left out." : "No folders left out.");
		const line = (path: string, kind: "folder" | "file", date: string, back: () => void): void => {
			const r = o.createDiv({ cls: "setting-item" });
			const info = r.createDiv({ cls: "setting-item-info" });
			const name = info.createDiv({ cls: "setting-item-name" });
			if (files) name.createSpan({ cls: "fx-pill", text: kind });
			name.appendText(path);
			if (date) info.createDiv({ cls: "setting-item-description", text: date });
			const x = r
				.createDiv({ cls: "setting-item-control" })
				.createEl("button", { cls: "clickable-icon", attr: { "aria-label": `Search ${path} again` } });
			setIcon(x, "x");
			x.addEventListener("click", back);
		};
		for (const path of s.exclude)
			line(path, "folder", "", () => {
				this.setControlValue("exclude", s.exclude.filter((p) => p !== path).join("\n"));
				this.redraw();
			});
		if (files)
			for (const r of s.filesNever)
				line(
					r.path,
					"file",
					new Date(r.at).toLocaleDateString(undefined, { day: "numeric", month: "short" }),
					() => void this.owner.filesApi.unnever([r.path]).then(() => this.redraw()),
				);
		const support = this.card(body, {
			icon: "life-buoy",
			name: "Report issue",
			desc: "Make a report to copy or send with a bug report.",
			aliases: "report issue support info bug report debug diagnostics help problem",
		});
		this.button(support.row, "Open", () => this.owner.supportInfo(), "mod-cta");
		const rec = trace.state();
		const tr = this.card(body, {
			icon: "activity",
			name: "Trace",
			desc: rec.recording
				? `Recording until ${new Date(rec.endsAt ?? Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`
				: "Record what Jet does for a few minutes. Never your searches or note names.",
			aliases: "trace record log timeline events slow performance startup debug",
		});
		if (rec.recording) this.button(tr.row, "Stop recording", () => trace.stop("user"));
		else {
			this.dropdown(
				tr.row,
				"traceMinutes",
				TRACE_MINUTES.map((m) => [String(m), `${m} minutes`] as const),
			);
			this.button(tr.row, "Record", () => trace.start(this.owner.data.settings.traceMinutes), "mod-cta");
		}
		this.toggle(
			settingRow(tr.opts(), "Also record the next start", "For a problem at startup. Records once."),
			"traceNextStart",
		);
		const why = this.card(body, {
			icon: "circle-help",
			name: "Why is a note not found?",
			desc: "See why your last search found what it did.",
			aliases: "explain why not found missing note results ranking debug",
		});
		this.button(why.row, "Explain a search", () => this.owner.explainSearch());
		const version = this.card(body, {
			icon: "info",
			name: "Version",
			desc: `${this.owner.manifest.version} (build ${BUILD_ID})`,
			aliases: "what's new changelog release notes update",
		});
		this.button(version.row, "What's new", () => {
			// Settings may be a window of their own: What's new opens in Obsidian's, so they close first.
			closeSettings(this.app);
			this.owner.whatsNew();
		});
		this.toggle(
			settingRow(
				version.opts(),
				"Tell me what's new after an update",
				"A row at the top of Jet's list until you open What's new or hide it. Nothing at start.",
			),
			"whatsNew",
		);
	}
}

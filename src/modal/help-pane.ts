import { setIcon } from "obsidian";
import { type Filter, findFilters } from "../filters/filter";
import type { KeyAction } from "../keys/keymap";
import {
	HELP_TABS,
	type HelpFacts,
	type HelpTab,
	KEY_GROUPS,
	type Note,
	type Part,
	type Row,
	tabContent,
} from "../help/syntax";
import { type ReaderContext, readerContext, readSearch } from "../query/read";
import { termOf } from "../query/readout";
import { chipPhrase, drawChip } from "./box-chips";

/** What the pane needs of the window. */
export type HelpIo = {
	/** What the rows that use your notes need (asked each time help opens). */
	facts(): HelpFacts;
	/** An action's key as the hints write it (your keys). */
	key(a: KeyAction): string;
	/** ↵ Try or a click on a row: its example in the box at the caret, and the search run. `open`: no space after it. */
	try(insert: string, open: boolean): void;
	/** ‹ Results (where help takes the list's place). */
	back(): void;
	/** A press anywhere in help: help has the keys again. */
	press(): void;
	/** The tab changed: help opens on it next time. */
	tabbed(tab: HelpTab): void;
};

const text = (parts: readonly Part[]): string => parts.map((p) => (typeof p === "string" ? p : p.op)).join("");

/** The chip Jet makes of a row's example, read by Jet's own parser (so it is drawn as Jet draws it). */
const chipOf = (r: Row): Filter | null =>
	r.makes === "filter" ? (findFilters(`${r.insert} `, () => true)[0]?.filter ?? null) : null;

/**
 * Help for the search syntax, in the preview's place (or the list's): a tab each for words, filters, dates
 * and keys. It is made the first time it opens, from fixed text, your keys and two facts Jet already holds;
 * switching tabs draws only that tab, and moving through the rows only moves the selection.
 */
export class HelpPane {
	readonly el: HTMLElement;
	private readonly tabsEl: HTMLElement;
	private readonly bodyEl: HTMLElement;
	private tab: HelpTab;
	private rows: Row[] = [];
	private rowEls: HTMLElement[] = [];
	private sel = 0;
	private facts: HelpFacts = { property: null, scopes: [], files: false, meaning: false };
	/** Read out politely: the tab and the row the keys move to (the typing focus stays in the box). */
	private readonly sayEl: HTMLElement;
	shown = false;

	constructor(
		parent: HTMLElement,
		private readonly io: HelpIo,
		tab: HelpTab,
	) {
		this.tab = tab;
		this.el = parent.createDiv({
			cls: "jet-hp",
			attr: { role: "region", "aria-label": "Help for the search syntax" },
		});
		// The typing focus stays in the box; a press in help gives it the keys.
		this.el.addEventListener("mousedown", (e) => {
			e.preventDefault();
			this.io.press();
		});
		const card = this.el.createDiv({ cls: "jet-exc" });
		const up = card.createDiv({ cls: "jet-ex-up", text: "‹ Results", attr: { role: "button" } });
		up.addEventListener("click", () => this.io.back());
		this.tabsEl = card.createDiv({ cls: "jet-hp-tabs", attr: { role: "tablist", "aria-label": "Search syntax" } });
		HELP_TABS.forEach((t, i) => {
			const el = this.tabsEl.createSpan({
				cls: "jet-ex-tab jet-hp-tab",
				attr: { role: "tab", id: `jet-hp-tab-${t.id}`, "aria-controls": "jet-hp-body" },
			});
			setIcon(el.createSpan({ cls: "jet-hp-ti" }), t.icon);
			el.createSpan({ text: t.name });
			el.createSpan({ cls: "jet-hp-n", text: String(i + 1), attr: { "aria-hidden": "true" } });
			el.addEventListener("click", () => this.go(t.id));
		});
		this.bodyEl = card.createDiv({ cls: "jet-hp-body", attr: { role: "tabpanel", id: "jet-hp-body" } });
		this.sayEl = this.el.createSpan({ cls: "jet-sr", attr: { "aria-live": "polite" } });
	}

	/** Show it, on the tab last used, with your keys and notes as they are now. */
	open(): void {
		this.shown = true;
		this.facts = this.io.facts();
		this.draw();
		this.sayTab();
	}

	close(): void {
		this.shown = false;
	}

	/** Help has the keys (its row's ↵ Try shows), or the box has them. */
	keys(on: boolean): void {
		this.el.toggleClass("has-keys", on);
	}

	/** The tab shown. */
	get current(): HelpTab {
		return this.tab;
	}

	/** Tab `n` (1–4). */
	goTo(n: number): void {
		const t = HELP_TABS[n - 1];
		if (t) this.go(t.id);
	}

	/** The next tab or the one before (←→), round. */
	cycle(by: 1 | -1): void {
		const i = HELP_TABS.findIndex((t) => t.id === this.tab);
		const t = HELP_TABS[(i + by + HELP_TABS.length) % HELP_TABS.length];
		if (t) this.go(t.id);
	}

	/** The next row or the one before (↑↓), round. */
	move(by: 1 | -1): void {
		const n = this.rows.length;
		if (!n) return;
		this.select((this.sel + by + n) % n);
		this.say(this.rowEls[this.sel]?.getAttribute("aria-label") ?? "");
	}

	/** The selected row's example, tried; false on a tab with nothing to try (Keys). */
	tryRow(): boolean {
		const r = this.rows[this.sel];
		if (!r) return false;
		this.io.try(r.insert, !!r.open);
		return true;
	}

	/** Whether this tab has rows to try (the hints offer ↵ Try). */
	get tryable(): boolean {
		return this.rows.length > 0;
	}

	private go(tab: HelpTab): void {
		if (tab === this.tab) return;
		this.tab = tab;
		this.draw();
		this.sayTab();
		this.io.tabbed(tab);
	}

	private select(i: number): void {
		this.rowEls[this.sel]?.removeClass("is-selected");
		this.sel = i;
		const el = this.rowEls[i];
		el?.addClass("is-selected");
		el?.scrollIntoView({ block: "nearest" });
	}

	private say(text: string): void {
		this.sayEl.setText(text);
	}

	/** The tab, how many rows it has and the first one. */
	private sayTab(): void {
		const name = HELP_TABS.find((t) => t.id === this.tab)?.name ?? "";
		const first = this.rowEls[0]?.getAttribute("aria-label");
		this.say(first ? `${name}, ${this.rows.length} examples. ${first}` : name);
	}

	/** The tabs' state, and the shown tab's rows only. */
	private draw(): void {
		for (const el of Array.from(this.tabsEl.children)) {
			const on = el.id === `jet-hp-tab-${this.tab}`;
			el.toggleClass("is-on", on);
			el.setAttr("aria-selected", String(on));
		}
		this.bodyEl.setAttr("aria-labelledby", `jet-hp-tab-${this.tab}`);
		this.bodyEl.empty();
		this.bodyEl.scrollTop = 0;
		this.rows = [];
		this.rowEls = [];
		this.sel = 0;
		const c = tabContent(this.tab, this.facts);
		if (this.tab === "keys") this.drawKeys();
		for (const g of c.groups) {
			if (!g.rows.length) continue;
			if (g.name) this.group(this.bodyEl, g.name);
			const list = this.bodyEl.createDiv({ cls: "jet-hp-list", attr: { role: "list" } });
			for (const r of g.rows) this.drawRow(list, r, !!c.oneLine);
		}
		this.drawNote(c.note);
		this.rowEls[0]?.addClass("is-selected");
	}

	private group(parent: HTMLElement, name: string): void {
		parent.createDiv({ cls: "jet-hp-g", text: name, attr: { role: "heading", "aria-level": "3" } });
	}

	private typed(parent: HTMLElement, parts: readonly Part[]): void {
		const t = parent.createSpan({ cls: "jet-hp-t" });
		for (const p of parts)
			if (typeof p === "string") t.appendText(p);
			else t.createSpan({ cls: "jet-hp-op", text: p.op });
	}

	private drawRow(list: HTMLElement, r: Row, oneLine: boolean): void {
		const i = this.rows.length;
		const chip = chipOf(r);
		const meaning = r.meaning?.replace("{accept}", this.io.key("accept"));
		const said = meaning ?? (chip ? chipPhrase(termOf({ t: "filter", filter: chip })) : "");
		const row = list.createDiv({
			cls: `jet-hp-r${oneLine ? " is-one" : ""}`,
			attr: { role: "listitem", "aria-label": `${text(r.typed)}: ${said}` },
		});
		const ex = row.createDiv({ cls: "jet-hp-ex" });
		const makes = !!chip || r.makes === "scopes";
		const typed = makes ? ex.createSpan({ cls: "jet-hp-tw" }) : ex;
		this.typed(typed, r.typed);
		if (r.alt) {
			typed.createSpan({ cls: "jet-hp-or", text: "or" });
			this.typed(typed, r.alt);
		}
		if (r.key) ex.createEl("kbd", { text: this.io.key(r.key) });
		if (makes) {
			setIcon(ex.createSpan({ cls: "jet-hp-to", attr: { "aria-hidden": "true" } }), "arrow-right");
			if (chip) this.chip(ex, chip);
			else this.scopes(ex, r);
		}
		const t = row.createSpan({ cls: "jet-hp-try", attr: { "aria-hidden": "true" } });
		t.createEl("kbd", { text: "↵" });
		t.appendText("Try");
		if (meaning) row.createDiv({ cls: "jet-hp-m", text: meaning });
		row.addEventListener("click", () => {
			this.select(i);
			this.tryRow();
		});
		this.rows.push(r);
		this.rowEls.push(row);
	}

	/** The chip, as the box draws it. */
	private chip(parent: HTMLElement, f: Filter): void {
		const c = parent.appendChild(drawChip(parent.doc, termOf({ t: "filter", filter: f }), "icons"));
		c.setAttribute("aria-hidden", "true");
	}

	/**
	 * The scope chips a row's example makes (one, or two joined by a word), read by the box's reader and drawn as
	 * the box draws them, its joiner between them.
	 */
	private scopes(parent: HTMLElement, r: Row): void {
		const box = parent.createSpan({ cls: "jet-hp-scopes", attr: { "aria-hidden": "true" } });
		for (const t of readSearch(r.insert, this.scopeReader()).tokens)
			if (t.t === "piece" && t.read.t === "scope") box.appendChild(drawChip(parent.doc, termOf(t.read), "icons"));
			else if (t.t === "join") box.createSpan({ cls: "jet-hp-jn", text: t.op });
	}

	/** A reader of the scopes help names, made again only when they change. */
	private scopeReader(): ReaderContext {
		const names = this.facts.scopes;
		if (this.readerFor?.names !== names) {
			const scopes = names.map((name) => ({ id: name, name, aliases: [], kind: "", mode: "suggest" as const }));
			this.readerFor = { names, ctx: readerContext({ known: () => false, scopes, scopeJoin: "any" }) };
		}
		return this.readerFor.ctx;
	}

	private readerFor: { names: readonly string[]; ctx: ReaderContext } | null = null;

	private drawNote(n: Note): void {
		const el = this.bodyEl.createDiv({ cls: "jet-hp-note" });
		if (n.kbd) el.createEl("kbd", { text: n.kbd });
		el.createSpan({ text: n.text });
		if (n.typed) this.typed(el, n.typed);
	}

	/** Your keys, in two columns of small groups, as the hint strip draws keys. */
	private drawKeys(): void {
		const cols = this.bodyEl.createDiv({ cls: "jet-hp-keys" });
		const [open, look, act, explain] = KEY_GROUPS;
		for (const col of [
			[open, act],
			[look, explain],
		]) {
			const c = cols.createDiv();
			for (const g of col) {
				if (!g) continue;
				this.group(c, g.name);
				const list = c.createDiv({ attr: { role: "list" } });
				for (const [a, what, when] of g.keys) {
					if (when === "meaning" && !this.facts.meaning) continue;
					this.keyRow(list, this.io.key(a), what);
					// The number keys, right after ↵, as the hint strip has them.
					if (a === "open" && this.facts.nth) this.keyRow(list, this.facts.nth, "Open 1–9");
				}
			}
		}
	}

	private keyRow(list: HTMLElement, key: string, what: string): void {
		const k = list.createDiv({ cls: "jet-hp-k", attr: { role: "listitem", "aria-label": `${key}: ${what}` } });
		k.createEl("kbd", { text: key });
		k.createSpan({ text: what });
	}
}

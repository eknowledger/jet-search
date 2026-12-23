import type { Scope } from "obsidian";
import type { Piece } from "../filters/complete";
import type { KeyAction } from "../keys/keymap";
import type { HelpTab } from "../help/syntax";
import { HelpPane } from "./help-pane";
import type { Hint } from "./hint-strip";
import type { SearchBox } from "./search-box";
import { TipLine } from "./tip-line";

/** What help reads of the plugin: only what Jet already holds. */
export type HelpSource = {
	/** A property key your notes use, from the keys Jet already holds; null when it holds none. */
	property(): string | null;
	/** Whether your notes use this property key (from the keys Jet already holds). */
	known(key: string): boolean;
	/** Your scopes' names, the first ones first. */
	scopes(): string[];
	/** The tip under the list is on (your setting). */
	tip(): boolean;
	/** The tab help opens on: the one last used while Obsidian runs. */
	tab: HelpTab;
};

/** What help needs of Jet's window. */
export type HelpWindow = {
	source: HelpSource;
	/** The panes' row (help goes beside the list), the window's content and its hint strip. */
	body: HTMLElement;
	content: HTMLElement;
	foot: HTMLElement;
	modal: HTMLElement;
	/** The search box: its text and selection, and the example Try writes there. */
	box: SearchBox;
	/** The window's keys: help adds its own (→, the digits) the first time it opens. */
	scope: Scope;
	/** Another panel has the keys now (the ⌘K panel): help has none of them while it does. */
	busy(): boolean;
	/** An action's key as the hints write it (your keys). */
	key(a: KeyAction): string;
	/** Help's own key as the hints write it; "" when it has none here (its tap is the double tap's). */
	helpKey(): string;
	/**
	 * Files are searched, search by meaning can answer, and the number keys (as the hints write them, or
	 * null): the rows and keys for them show.
	 */
	has(): { files: boolean; meaning: boolean; nth: string | null };
	/** The box's text changed: its search runs (and its value list follows the caret). */
	refresh(): void;
	/** The hints, drawn again for whoever has the keys now. */
	footer(): void;
	/** Help is about to show: Explain and the value list make way. */
	opening(): void;
	/** Help closed: the preview comes back on the selected row. */
	closed(): void;
	/** Help covers the list (the preview is off, or the window narrow). */
	covers(): boolean;
	/** Where the word joining scopes is in the text, while one is offered. */
	scopeOp(): readonly [number, number] | null;
};

/**
 * Help for the search syntax and the tip at the caret, for one opening of Jet's window: who has the keys, the
 * pane and the tip line. Nothing is made until it is needed: the pane at help's first opening, the line at
 * the first tip.
 */
export class HelpControl {
	private pane: HelpPane | null = null;
	private tip: TipLine | null = null;
	private keysOn = false;
	/** The Help hint as last given, its key (fixed for one window) and its click. */
	private hint: Hint | null = null;
	private key: string | null = null;
	private readonly toggleRun = (): void => this.toggle();

	constructor(private readonly w: HelpWindow) {}

	get shown(): boolean {
		return !!this.pane?.shown;
	}

	/**
	 * Help has the keys (1–4, ←→, ↑↓, ↵ Try); typing in the box gives them back, and the ⌘K panel holds them
	 * while it is open.
	 */
	get keys(): boolean {
		return this.keysOn && this.shown && !this.w.busy();
	}

	toggle(): void {
		if (this.shown) this.close();
		else this.open();
	}

	open(): void {
		const w = this.w;
		w.opening();
		if (!this.pane) {
			this.pane = new HelpPane(
				w.body,
				{
					facts: () => ({ property: w.source.property(), scopes: w.source.scopes(), ...w.has() }),
					key: (a) => w.key(a),
					try: (insert, open) => this.tryExample(insert, open),
					back: () => this.close(),
					press: () => this.take(),
					tabbed: (tab) => {
						w.source.tab = tab;
						w.footer();
					},
				},
				w.source.tab,
			);
			this.bindKeys();
		}
		w.modal.addClass("is-helping");
		this.pane.open();
		this.keysOn = true;
		this.pane.keys(true);
		w.footer();
	}

	/**
	 * Help's own keys, added to the window's the first time help opens (a window it never opens in has none):
	 * while help has the keys, → the next tab and a digit a tab (1–4), not a character in the box. The keys the
	 * box shares with help (← ↑ ↓ ↵) are the window's, which asks help first.
	 */
	private bindKeys(): void {
		const s = this.w.scope;
		s.register([], "ArrowRight", () => {
			if (!this.keys) return;
			this.cycle(1);
			return false;
		});
		for (const d of "0123456789")
			s.register([], d, () => {
				if (!this.keys) return;
				this.goTo(Number(d));
				return false;
			});
	}

	close(): void {
		this.pane?.close();
		this.keysOn = false;
		this.w.modal.removeClass("is-helping");
		this.w.closed();
	}

	/** The box has the keys again; help stays in view. */
	release(): void {
		if (!this.keysOn) return;
		this.keysOn = false;
		this.pane?.keys(false);
		this.w.footer();
	}

	/** A press in help: it has the keys again. */
	private take(): void {
		if (this.keysOn) return;
		this.keysOn = true;
		this.pane?.keys(true);
		this.w.footer();
	}

	move(by: 1 | -1): void {
		this.pane?.move(by);
	}

	cycle(by: 1 | -1): void {
		this.pane?.cycle(by);
	}

	goTo(n: number): void {
		this.pane?.goTo(n);
	}

	tryRow(): void {
		this.pane?.tryRow();
	}

	/**
	 * A row's example in the box at the caret, and the search run. A space follows it (a filter becomes its
	 * chip), unless the example is still open (`status:`): then the box takes the keys, for its value list.
	 * Help stays beside the results; where it covers the list, the results come back.
	 */
	private tryExample(insert: string, open: boolean): void {
		const b = this.w.box;
		const v = b.text;
		const { from, to } = b;
		const before = v.slice(0, from);
		const lead = before && !/\s$/u.test(before) ? " " : "";
		const after = v.slice(to).replace(/^\s+/u, "");
		const gap = open && !after ? "" : " ";
		const at = before.length + lead.length + insert.length + (open ? 0 : 1);
		b.setText(`${before}${lead}${insert}${gap}${after}`, at);
		if (open) this.release();
		this.w.refresh();
		if (this.w.covers()) this.close();
		else b.focus();
	}

	/** What the hint strip says while help has the keys (and the same again: nothing to draw). */
	hints(): { sig: string; hints: Hint[] } {
		const tryable = !!this.pane?.tryable;
		const key = this.w.helpKey();
		return {
			sig: `help\u0000${tryable}\u0000${key}`,
			hints: [
				["1–4", "Tabs"],
				...(tryable
					? [
							["↑↓", "Rows"],
							["↵", "Try"],
						]
					: []),
				// The help key and Esc share one Close.
				...(key ? [[key, ""] as const] : []),
				["Esc", "Close"],
				["", "Type to search"],
			] as Hint[],
		};
	}

	/**
	 * Help's entry at the end of the usual hints; a click on it opens (or closes) help. The same hint is given
	 * back while its words stay the same, so a keystroke makes none (the key is fixed for one window).
	 */
	entry(): Hint {
		const label = this.shown ? "Close help" : "Help";
		if (this.hint?.[1] !== label) this.hint = [(this.key ??= this.w.helpKey()), label, this.toggleRun];
		return this.hint;
	}

	/** The tip for the piece at the caret (`at`, as the window read it), when it is on: drawn once the results are on screen. */
	tipAt(text: string, caret: number, at: Piece): void {
		const s = this.w.source;
		if (!s.tip()) {
			this.tip?.off();
			return;
		}
		// Nothing typed yet (Jet just opened): nothing to make.
		if (!this.tip && !text) return;
		this.tip ??= new TipLine(this.w.content, this.w.foot, {
			helpKey: () => this.w.helpKey(),
			key: (a) => this.w.key(a),
			help: () => this.toggle(),
			known: (k) => s.known(k),
			scopeOp: () => this.w.scopeOp(),
		});
		this.tip.update(text, caret, at);
	}

	/** The list was drawn again: a tip waiting to be drawn comes after it is on screen. */
	painted(): void {
		this.tip?.painted();
	}

	/** The window closed: a tip waiting to be drawn is not drawn. */
	destroy(): void {
		this.tip?.destroy();
	}
}

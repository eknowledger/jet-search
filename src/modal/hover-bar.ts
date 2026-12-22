import { displayTooltip, setIcon } from "obsidian";
import type { QuickAction, QuickId } from "../quick/pool";

/** What the bar shows for the row under the pointer. */
export type BarRow = {
	pinned: boolean;
	lowered: boolean;
	/** A file, not a note: the actions for notes only leave their icons out (their room kept). */
	file: boolean;
	/** Explain has nothing to explain (nothing typed, no filter, no scope). */
	noExplain: boolean;
};

/** What the bar's icons do, for the row at index `i`; `at` is the icon, for a menu to open under. */
export type BarActions = {
	/** The row as the bar reads it; null for a row that is not a result (a header, a suggestion). */
	row(i: number): BarRow | null;
	run(id: QuickId, i: number, at: HTMLElement): void;
	/** ⋯ */
	more(i: number, at: HTMLElement): void;
};

/** How long a copy's tooltip reads Copied. */
const COPIED_MS = 1500;
/** Each icon's room on the bar, in px (its 4px padding around a 14px icon, and the gap). */
const ICON_PX = 22;

/**
 * The quick actions at the right of the result row under the pointer, then ⋯. One element for the whole
 * list, its icons made once (when the window opens with these quick actions) and moved into the first line
 * of the row under the pointer, where CSS places it: nothing is measured, so a move never makes the browser
 * lay the list out. On a hover only what differs from row to row changes (Pin or Unpin, and the actions
 * that do not apply, hidden with one class). A repaint refills the row and takes the bar out with it; it
 * comes back on the next move. It shows only after the pointer really moves, and anything else that
 * takes over hides it.
 */
export class HoverBar {
	readonly el: HTMLElement;
	private readonly pin: HTMLElement | null = null;
	private readonly lower: HTMLElement | null = null;
	/** The row it is on, and that row's index; -1 while hidden. */
	private row: HTMLElement | null = null;
	private i = -1;
	/** The row as last drawn, so an icon is set again only when it changes. */
	private drawn: BarRow | null = null;
	/** Where the pointer last was: a mousemove where it already was (a repaint, a scroll) is not a move. */
	private x = Number.NaN;
	private y = Number.NaN;
	/** One of its menus is open: it stays where it is until the menu closes. */
	private held = false;
	private copied: { el: HTMLElement; label: string; timer: number } | null = null;

	constructor(
		list: HTMLElement,
		slots: readonly QuickAction[],
		private readonly act: BarActions,
		moreLabel: string,
	) {
		// Made in the list's own document (a pop-out's), and held apart until a row takes it.
		this.el = list.createDiv({ cls: "jet-hbar is-hidden" });
		this.el.remove();
		// The row under the bar keeps this much room for it.
		list.style.setProperty("--jet-hbar-w", `${(slots.length + 1) * ICON_PX + 4}px`);
		const icons = this.el.createDiv({ cls: "jet-hb-in", attr: { role: "toolbar", "aria-label": "Quick actions" } });
		for (const a of slots) {
			const label = a.id === "pin" ? "Pin" : a.label;
			const b = this.button(icons, a.icon, label, (el) => {
				this.act.run(a.id, this.i, el);
				if (a.copies) this.tellCopied(el, label);
			});
			b.dataset.quick = a.id;
			if (a.notesOnly) b.addClass("jet-hb-note");
			if (a.id === "explain") b.addClass("jet-hb-explain");
			if (a.id === "pin") this.pin = b;
			if (a.id === "lower") this.lower = b;
		}
		this.button(icons, "more-horizontal", moreLabel, (el) => this.act.more(this.i, el)).addClass("jet-hb-more");
	}

	/** The pointer moved over the list, at `row` (null: between rows). The row's place is read only when it changes. */
	track(e: MouseEvent, row: HTMLElement | null): void {
		if (e.clientX === this.x && e.clientY === this.y) return;
		this.x = e.clientX;
		this.y = e.clientY;
		if (this.held || this.el.contains(e.target as Node)) return;
		if (row && row === this.row) return;
		const i = row ? Number(row.dataset.index) : -1;
		const r = row ? this.act.row(i) : null;
		if (!row || !r) {
			this.hide();
			return;
		}
		this.show(row, i, r);
	}

	/** On `row` now, as `r` reads (after a pin, on the row's new place). */
	show(row: HTMLElement, i: number, r: BarRow): void {
		const l1 = row.querySelector<HTMLElement>(".jet-l1");
		if (!l1) return;
		if (this.row !== row) {
			this.row?.removeClass("has-hbar");
			row.addClass("has-hbar");
		}
		this.row = row;
		this.i = i;
		if (this.el.parentElement !== l1) l1.append(this.el);
		const was = this.drawn;
		if (this.pin && was?.pinned !== r.pinned) {
			setIcon(this.pin, r.pinned ? "pin-off" : "pin");
			this.pin.setAttr("aria-label", r.pinned ? "Unpin" : "Pin");
		}
		if (this.lower && was?.lowered !== r.lowered)
			this.lower.setAttr("aria-label", r.lowered ? "Rank normally" : "Rank lower");
		if (was?.file !== r.file) this.el.toggleClass("is-file", r.file);
		if (was?.noExplain !== r.noExplain) this.el.toggleClass("no-explain", r.noExplain);
		this.drawn = r;
		this.el.removeClass("is-hidden");
	}

	hide(): void {
		if (this.held || !this.row) return;
		this.row.removeClass("has-hbar");
		this.row = null;
		this.i = -1;
		this.el.addClass("is-hidden");
	}

	/** A menu of the bar opened from `icon`: the bar stays on its row until `closed` is called. */
	hold(icon: HTMLElement): () => void {
		this.held = true;
		icon.addClass("is-active");
		return () => {
			this.held = false;
			icon.removeClass("is-active");
		};
	}

	/** After a copy, the icon's tooltip reads Copied for a moment, so you can tell it worked. */
	private tellCopied(el: HTMLElement, label: string): void {
		if (this.copied) {
			window.clearTimeout(this.copied.timer);
			this.copied.el.setAttr("aria-label", this.copied.label);
		}
		el.setAttr("aria-label", "Copied");
		// Obsidian's own tooltip, shown again with its new text (from 1.8.7; before, the next hover shows it).
		if (typeof displayTooltip === "function") displayTooltip(el, "Copied", { placement: "bottom" });
		const timer = window.setTimeout(() => {
			el.setAttr("aria-label", label);
			this.copied = null;
		}, COPIED_MS);
		this.copied = { el, label, timer };
	}

	private button(icons: HTMLElement, icon: string, label: string, run: (b: HTMLElement) => void): HTMLElement {
		const b = icons.createDiv({ cls: "clickable-icon", attr: { role: "button", "aria-label": label } });
		setIcon(b, icon);
		// The list's own click opens the row: an icon's click stops here.
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			e.preventDefault();
			if (this.i >= 0) run(b);
		});
		return b;
	}
}

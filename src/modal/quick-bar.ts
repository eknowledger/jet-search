import { Menu, type MenuItem } from "obsidian";
import { submenuOf } from "../internals";
import type { PinsHost } from "../pins/host-pins";
import { type QuickAction, type QuickId, quickOf, SLOTS, shortMenu } from "../quick/pool";
import { type BarRow, HoverBar } from "./hover-bar";
import type { Entry, NoteAction } from "./jet-modal";

/** What the bar needs of the window. */
export type BarWindow = {
	entries(): readonly Entry[];
	pins: PinsHost;
	/** The key that runs each action in the window, when one does (⌘⇧↵), for the menus. */
	key(id: QuickId | "actions"): string | null;
	/** There is a search to explain. */
	explainable(): boolean;
	/** A new window can be opened (the desktop app). */
	windows: boolean;
	/** Run a row's action as ⌘K runs it. */
	run(id: string, path: string): void;
	/** The row's ⌘K actions. */
	actions(i: number): void;
};

type Item = Extract<Entry, { type: "item" }>;

const resultAt = (w: BarWindow, i: number): Item | null => {
	const e = w.entries()[i];
	return e?.type === "item" && !e.dim && !e.file?.sub ? e : null;
};

/** A menu item's title with the key that runs it, at its right (as ⌘K writes it). */
const titled = (label: string, key: string | null): string | DocumentFragment => {
	if (!key) return label;
	// The name and the key in one row, the key at its right.
	const f = activeDocument.createDocumentFragment();
	const row = activeDocument.createElement("span");
	row.className = "jet-mt";
	const k = activeDocument.createElement("span");
	k.className = "jet-mkey";
	k.textContent = key;
	row.append(label, k);
	f.append(row);
	return f;
};

/**
 * The quick actions on the row under the pointer: the bar itself (made at the first pointer move over a
 * row, with the quick actions of this window), its Rank lower menu under its icon, and ⋯: a short menu
 * of the suggested actions not on the bar, or with every slot filled, the row's ⌘K actions.
 */
export class QuickBar {
	private readonly bar: HoverBar;
	private readonly slots: readonly QuickAction[];

	constructor(
		list: HTMLElement,
		private readonly w: BarWindow,
	) {
		this.slots = w.pins.quick();
		const more = this.slots.length >= SLOTS ? `All actions (${w.key("actions") ?? "⌘K"})` : "More actions";
		this.bar = new HoverBar(
			list,
			this.slots,
			{ row: (i) => this.row(i), run: (id, i, at) => this.run(id, i, at), more: (i, at) => this.more(i, at) },
			more,
		);
	}

	track(e: MouseEvent, row: HTMLElement | null): void {
		this.bar.track(e, row);
	}

	hide(): void {
		this.bar.hide();
	}

	/** On the row at `i` (its element `el`), as it reads now: after a pin, on its new place. */
	showAt(i: number, el: HTMLElement): void {
		const r = this.row(i);
		if (r) this.bar.show(el, i, r);
	}

	private row(i: number): BarRow | null {
		const e = resultAt(this.w, i);
		if (!e) return null;
		const p = this.w.pins;
		return {
			pinned: p.pinned(e.path),
			lowered: p.lowered(e.path),
			file: !!e.file,
			noExplain: !this.w.explainable(),
		};
	}

	private run(id: QuickId, i: number, at: HTMLElement): void {
		const e = resultAt(this.w, i);
		if (!e) return;
		if (id === "lower") {
			this.lowerMenu(e.path, at);
			return;
		}
		this.w.run(id, e.path);
	}

	/** Rank lower: this note, its own folder and its top folder; once lowered, rank normally. Under its icon. */
	private lowerMenu(path: string, at: HTMLElement): void {
		const m = new Menu();
		this.lowerItems(m, path);
		this.showUnder(m, at);
	}

	private lowerItems(m: Menu, path: string): void {
		for (const a of this.w.pins.lower(path)) m.addItem((x) => this.item(x, a, path));
	}

	private item(x: MenuItem, a: NoteAction, path: string): void {
		x.setTitle(a.menu ?? a.label)
			.setIcon(a.icon)
			.onClick(() => this.w.run(a.id, path));
	}

	/** ⋯: with every slot filled, the row's ⌘K actions; else the suggested actions not on the bar, then All actions. */
	private more(i: number, at: HTMLElement): void {
		const e = resultAt(this.w, i);
		if (!e) return;
		if (this.slots.length >= SLOTS) {
			this.w.actions(i);
			return;
		}
		const m = new Menu();
		const onBar = this.slots.map((s) => s.id);
		for (const id of shortMenu(onBar, this.w.windows)) {
			const a = quickOf(id);
			if (!a) continue;
			if (id === "lower") {
				// Once lowered it reads Rank normally, and runs it.
				const back = this.w.pins
					.lower(e.path)
					.find((x) => x.id === "lower-normal" && !this.w.pins.pinned(e.path));
				if (back) {
					m.addItem((x) => this.item(x, back, e.path));
					continue;
				}
				m.addItem((x) => {
					x.setTitle(a.label).setIcon(a.icon);
					// Its menu beside it; where this Obsidian has no submenus, it opens at ⋯.
					const sub = submenuOf(x);
					if (sub) this.lowerItems(sub, e.path);
					else x.onClick(() => this.lowerMenu(e.path, at));
				});
				continue;
			}
			// A file has no action for notes only.
			if (a.notesOnly && e.file) continue;
			const pinned = id === "pin" && this.w.pins.pinned(e.path);
			m.addItem((x) =>
				x
					.setTitle(titled(id === "pin" ? (pinned ? "Unpin" : "Pin") : a.label, this.w.key(id)))
					.setIcon(pinned ? "pin-off" : a.icon)
					.onClick(() => this.w.run(id, e.path)),
			);
		}
		m.addSeparator();
		m.addItem((x) =>
			x
				.setTitle(titled("All actions…", this.w.key("actions")))
				.setIcon("command")
				.onClick(() => this.w.actions(i)),
		);
		this.showUnder(m, at);
	}

	/**
	 * A menu under its icon, the bar kept on its row while it is open. Drawn by Obsidian, not as a native
	 * menu: a native menu shows only a title's text, so a key hint would be glued to the action's name.
	 */
	private showUnder(m: Menu, at: HTMLElement): void {
		const r = at.getBoundingClientRect();
		const release = this.bar.hold(at);
		m.onHide(release);
		m.setUseNativeMenu(false);
		m.showAtPosition({ x: r.left, y: r.bottom + 4 }, at.ownerDocument);
	}
}

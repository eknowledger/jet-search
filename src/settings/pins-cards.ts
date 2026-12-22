/**
 * Settings › Results: the Pinned and ranked lower card (the lists, with × on each, and where they apply)
 * and the Quick actions card (a preview of the bar, then four slots to fill and reorder). Drawn by hand,
 * as the other cards; every value goes through the tab's control keys or the keeper.
 */
import { type App, FuzzySuggestModal, Menu, setIcon, type TFile } from "obsidian";
import type { RankLists } from "../pins/ranks";
import { freeFor, QUICK_POOL, type QuickGroup, type QuickId, quickOf, SLOTS } from "../quick/pool";
import { pickFolder } from "./rule-pickers";
import { settingRow } from "./scope-editor";

/** Control keys of the quick action slots: `quick:<1-4>` (an action's id, or "none"). */
export const QUICK = "quick:";

type Card = { card: HTMLElement; row: HTMLElement; opts: () => HTMLElement };

/** What the cards need of the settings tab. */
export type PinsCardsHost = {
	app: App;
	card(parent: HTMLElement, o: { icon: string; name: string; desc: string; aliases?: string }): Card;
	button(el: HTMLElement, text: string, run: () => void): HTMLButtonElement;
	dropdown(el: HTMLElement, key: string, options: ReadonlyArray<readonly [string, string]>): HTMLSelectElement;
	get(key: string): unknown;
	set(key: string, value: unknown): void;
	lists(): RankLists;
	pins: {
		pin(path: string, on: boolean): void;
		lowerNote(path: string, on: boolean): void;
		lowerFolder(folder: string, on: boolean): void;
	};
	/** The key of the note's actions in the window (⌘K). */
	actionsKey: string;
	/** A quick action slot moved to another place, saved; the page is not drawn again. */
	moveSlot(from: number, to: number): void;
	redraw(): void;
};

/** Pick a note or a file to pin. */
class PinPick extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly picked: (f: TFile) => void,
	) {
		super(app);
		this.setPlaceholder("A note or file to pin");
	}

	getItems(): TFile[] {
		return this.app.vault.getFiles();
	}

	getItemText(f: TFile): string {
		return f.path;
	}

	onChooseItem(f: TFile): void {
		this.picked(f);
	}
}

export const pinsCard = (body: HTMLElement, h: PinsCardsHost): void => {
	const c = h.card(body, {
		icon: "pin",
		name: "Pinned and ranked lower",
		desc: "A pinned note comes first when it matches, and on top of the recent notes. Notes ranked lower come after the others. Neither changes what is found.",
		aliases: "pin rank lower archive order",
	});
	h.button(c.row, "Pin a note", () =>
		new PinPick(h.app, (f) => {
			h.pins.pin(f.path, true);
			h.redraw();
		}).open(),
	);
	h.button(c.row, "Rank a folder lower", () =>
		pickFolder(h.app, (r) => {
			if (r?.kind !== "folder") return;
			h.pins.lowerFolder(r.path, true);
			h.redraw();
		}),
	);
	const l = h.lists();
	const o = c.opts();
	o.addClass("jet-pins");
	const line = (path: string, icon: string, pill: "Pinned" | "Lower", undo: () => void): void => {
		const r = o.createDiv({ cls: "setting-item jet-pin-row" });
		const info = r.createDiv({ cls: "setting-item-info" });
		const name = info.createDiv({ cls: "setting-item-name" });
		setIcon(name.createSpan({ cls: "jet-pin-ic" }), icon);
		name.appendText(path.replace(/\.md$/u, ""));
		const ctl = r.createDiv({ cls: "setting-item-control" });
		ctl.createSpan({ cls: `jet-pin-pill${pill === "Pinned" ? " is-pinned" : ""}`, text: pill });
		const x = ctl.createEl("button", {
			cls: "clickable-icon",
			attr: { "aria-label": pill === "Pinned" ? `Unpin ${path}` : `Rank ${path} normally` },
		});
		setIcon(x, "x");
		x.addEventListener("click", () => {
			undo();
			h.redraw();
		});
	};
	for (const p of l.pinned) line(p, "file", "Pinned", () => h.pins.pin(p, false));
	for (const p of l.notes) line(p, "file", "Lower", () => h.pins.lowerNote(p, false));
	for (const f of l.folders) line(f, "folder", "Lower", () => h.pins.lowerFolder(f, false));
	h.dropdown(
		settingRow(
			o,
			"Pins and lower ranks apply",
			"In every order: sorted by date or name, pinned notes still come first and lowered ones last. In Best match only: other orders ignore them.",
		),
		"ranksApply",
		[
			["every", "In every order"],
			["best", "In Best match only"],
		],
	);
};

const GROUPS: readonly QuickGroup[] = ["Open", "Organise", "Copy and insert", "Look"];

/** A title with a quiet hint at its right ("notes only"). */
const hinted = (label: string, hint: string | null): string | DocumentFragment => {
	if (!hint) return label;
	const f = activeDocument.createDocumentFragment();
	const k = activeDocument.createElement("span");
	k.className = "jet-mkey";
	k.textContent = hint;
	// The name and the hint in one row, the hint at its right.
	const row = activeDocument.createElement("span");
	row.className = "jet-mt";
	row.append(label, k);
	f.append(row);
	return f;
};

export const quickCard = (body: HTMLElement, h: PinsCardsHost): void => {
	const c = h.card(body, {
		icon: "mouse-pointer-click",
		name: "Quick actions",
		desc: "The icons on the result under the pointer, left to right, then ⋯ for the other actions.",
		aliases: "hover bar icons slots",
	});
	const o = c.opts();
	o.addClass("jet-qa");
	const now = (): Array<QuickId | null> =>
		Array.from({ length: SLOTS }, (_, i) => {
			const v = h.get(`${QUICK}${i + 1}`);
			return v === "none" || typeof v !== "string" ? null : (v as QuickId);
		});
	// The preview: the row under the pointer with the bar these slots give, and a quieter row under it.
	o.createDiv({ cls: "jet-qa-cap", text: "Preview" });
	const prev = o.createDiv({ cls: "jet-qa-prev" });
	const row = prev.createDiv({ cls: "jet-qa-row" });
	setIcon(row.createSpan({ cls: "jet-qa-ric" }), "file-text");
	const t = row.createDiv({ cls: "jet-qa-rt" });
	t.createDiv({ cls: "jet-qa-title", text: "Moving to Lisbon" });
	t.createDiv({ cls: "jet-qa-crumb", text: "Archive / Moving to Lisbon" });
	const bar = row.createDiv({ cls: "jet-qa-bar" });
	const quiet = prev.createDiv({ cls: "jet-qa-row2" });
	setIcon(quiet.createSpan({ cls: "jet-qa-ric" }), "file-text");
	const qt = quiet.createDiv({ cls: "jet-qa-rt" });
	qt.createDiv({ cls: "jet-qa-title", text: "Lisbon flat viewing notes" });
	qt.createDiv({ cls: "jet-qa-crumb", text: "Inbox" });
	quiet.createSpan({ cls: "jet-qa-date", text: "Oct 12" });
	const list = o.createDiv({ cls: "jet-qa-slots" });
	o.createDiv({ cls: "jet-qa-note", text: `With four slots filled, ⋯ opens the ${h.actionsKey} actions.` });
	const live = o.createDiv({ cls: "jet-qa-live", attr: { "aria-live": "polite" } });

	/** Slot `from` moved to `to`: saved, drawn again, the focus on its handle, and said. */
	const move = (from: number, to: number, focus: boolean): void => {
		if (to < 0 || to >= SLOTS || to === from) return;
		h.moveSlot(from, to);
		draw();
		if (focus) list.querySelectorAll<HTMLElement>(".jet-qa-grip")[to]?.focus();
		// The action in the words, so two moves to the same slot are each heard.
		live.setText(`${slotName(now()[to] ?? null)} moved to slot ${to + 1}`);
	};

	const draw = (): void => {
		const slots = now();
		// The filled slots, in slot order: the empty ones close up.
		bar.empty();
		slots.forEach((id, i) => {
			const a = id ? quickOf(id) : undefined;
			if (a) setIcon(bar.createSpan({ cls: "jet-qa-bi", attr: { "data-slot": String(i) } }), a.icon);
		});
		setIcon(bar.createSpan({ cls: "jet-qa-bi" }), "more-horizontal");
		list.empty();
		const drop = list.createDiv({ cls: "jet-qa-drop is-hidden" });
		slots.forEach((id, i) => {
			const r = list.createDiv({ cls: "jet-qa-slot" });
			const grip = r.createSpan({
				cls: "jet-qa-grip",
				attr: {
					tabindex: "0",
					// A button that opens the moves: a screen reader in browse mode keeps the arrows, but it
					// can press a button.
					role: "button",
					"aria-haspopup": "menu",
					"aria-expanded": "false",
					"aria-label": `Move ${id ? `${slotName(id)}, slot ${i + 1}` : `the empty slot ${i + 1}`}. ↑ and ↓ move it; Enter opens the moves.`,
				},
			});
			setIcon(grip, "grip-vertical");
			grip.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					movesMenu(grip, i);
					return;
				}
				if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
				e.preventDefault();
				move(i, e.key === "ArrowUp" ? i - 1 : i + 1, true);
			});
			const dragged = dragging(grip, r, i, drop);
			grip.addEventListener("click", () => {
				if (!dragged()) movesMenu(grip, i);
			});
			r.createSpan({ cls: "jet-qa-n", text: String(i + 1) });
			const a = id ? quickOf(id) : undefined;
			const b = r.createEl("button", {
				cls: `dropdown jet-qa-pick${a ? "" : " is-none"}`,
				attr: { "aria-label": `Slot ${i + 1}` },
			});
			if (a) setIcon(b.createSpan({ cls: "jet-qa-ic" }), a.icon);
			b.createSpan({ cls: "jet-qa-t", text: a?.label ?? "None" });
			b.addEventListener("click", () => slotMenu(b, slots, i));
			// The pointer over a slot lights its icon in the preview.
			r.addEventListener("mouseenter", () =>
				bar.querySelector(`.jet-qa-bi[data-slot="${i}"]`)?.addClass("is-lit"),
			);
			r.addEventListener("mouseleave", () => bar.querySelector(".jet-qa-bi.is-lit")?.removeClass("is-lit"));
		});
	};

	/** A handle's moves: up, down, to the top and to the bottom, each only when it goes somewhere. */
	const movesMenu = (grip: HTMLElement, i: number): void => {
		const last = SLOTS - 1;
		const moves: Array<[string, string, number, boolean]> = [
			["Move up", "arrow-up", i - 1, i > 0],
			["Move down", "arrow-down", i + 1, i < last],
			["Move to the top", "arrow-up-to-line", 0, i > 1],
			["Move to the bottom", "arrow-down-to-line", last, i < last - 1],
		];
		const m = new Menu();
		for (const [title, icon, to, shown] of moves)
			if (shown)
				m.addItem((x) =>
					x
						.setTitle(title)
						.setIcon(icon)
						.onClick(() => move(i, to, true)),
				);
		m.onHide(() => grip.setAttribute("aria-expanded", "false"));
		grip.setAttribute("aria-expanded", "true");
		const rect = grip.getBoundingClientRect();
		m.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, grip.ownerDocument);
	};

	/**
	 * Drag a slot by its handle, with pointer events (a mouse, a pen or a finger): a line shows where it
	 * lands, between the slots, and letting go moves it there. It gives back whether the last press was a
	 * drag, so the click after one does not open the moves.
	 */
	const dragging = (grip: HTMLElement, r: HTMLElement, from: number, drop: HTMLElement): (() => boolean) => {
		let to = -1;
		let y0 = 0;
		let moved = false;
		const place = (y: number): void => {
			const rows = [...list.querySelectorAll<HTMLElement>(".jet-qa-slot")];
			const rects = rows.map((x) => x.getBoundingClientRect());
			// Where it goes: before the first slot whose middle is below the pointer.
			let at = rects.findIndex((x) => y < x.top + x.height / 2);
			if (at < 0) at = rects.length;
			to = at > from ? at - 1 : at;
			const top = at < rects.length ? (rects[at]?.top ?? 0) : (rects.at(-1)?.bottom ?? 0);
			drop.style.top = `${top - list.getBoundingClientRect().top}px`;
			drop.toggleClass("is-hidden", to === from);
		};
		const over = (e: PointerEvent): void => {
			// A few pixels of a shaking hand are still a click.
			if (Math.abs(e.clientY - y0) > 3) moved = true;
			place(e.clientY);
		};
		const up = (e: PointerEvent): void => end(e, true);
		// Cancelled, or the capture lost (the window let go of the pointer): nothing moves.
		const cancel = (e: PointerEvent): void => end(e, false);
		const end = (e: PointerEvent, done: boolean): void => {
			// Once: letting go of the capture below fires lostpointercapture, which ends here again.
			const at = to;
			if (at < 0) return;
			to = -1;
			grip.removeEventListener("pointermove", over);
			grip.removeEventListener("pointerup", up);
			grip.removeEventListener("pointercancel", cancel);
			grip.removeEventListener("lostpointercapture", cancel);
			if (grip.hasPointerCapture?.(e.pointerId)) grip.releasePointerCapture(e.pointerId);
			r.removeClass("is-dragging");
			drop.addClass("is-hidden");
			if (done && at !== from) move(from, at, true);
		};
		grip.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault();
			// Every move and the release come to the handle, even off it.
			grip.setPointerCapture?.(e.pointerId);
			r.addClass("is-dragging");
			to = from;
			y0 = e.clientY;
			moved = false;
			grip.addEventListener("pointermove", over);
			grip.addEventListener("pointerup", up);
			grip.addEventListener("pointercancel", cancel);
			grip.addEventListener("lostpointercapture", cancel);
		});
		return () => moved;
	};

	/** A slot's menu: None, then by group the actions in no other slot (an action is on the bar once). */
	const slotMenu = (b: HTMLElement, slots: ReadonlyArray<QuickId | null>, i: number): void => {
		const id = slots[i] ?? null;
		const m = new Menu();
		m.addItem((x) =>
			x
				.setTitle("None")
				.setChecked(!id)
				.onClick(() => pick(i, "none")),
		);
		// A group with none left is not shown.
		const free = new Set(freeFor(slots, i));
		for (const g of GROUPS) {
			const offered = QUICK_POOL.filter((x) => x.group === g && free.has(x.id));
			if (!offered.length) continue;
			m.addSeparator();
			m.addItem((x) => x.setTitle(g).setIsLabel(true));
			for (const q of offered)
				m.addItem((x) =>
					x
						.setTitle(hinted(q.label, q.notesOnly ? "notes only" : null))
						.setIcon(q.icon)
						.setChecked(q.id === id)
						.onClick(() => pick(i, q.id)),
				);
		}
		// Drawn by Obsidian, in the settings' own window: a native menu shows only a title's text, so
		// "notes only" would be glued to the name.
		m.setUseNativeMenu(false);
		const rect = b.getBoundingClientRect();
		m.showAtPosition({ x: rect.right + 4, y: rect.top }, b.ownerDocument);
	};

	/** A pick: saved and the page drawn again, the focus back on the slot's button. */
	const pick = (i: number, id: string): void => {
		refocus = i;
		h.set(`${QUICK}${i + 1}`, id);
	};

	draw();
	if (refocus !== null) {
		list.querySelectorAll<HTMLElement>(".jet-qa-pick")[refocus]?.focus();
		refocus = null;
	}
};

/** The slot whose button takes the focus when the card is drawn again after a pick. */
let refocus: number | null = null;

/** A slot's action by name, for a screen reader. */
const slotName = (id: QuickId | null): string => (id ? (quickOf(id)?.label ?? id) : "An empty slot");

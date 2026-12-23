import { type Range, StateEffect, StateField } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	type PluginValue,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { setIcon } from "obsidian";
import { type Term, type TermKind, termOf } from "../query/readout";
import type { Read, Reading } from "../query/types";
import { reading } from "./box-read";

/**
 * How a chip says what it keeps, as the line under the box does (one vocabulary for both): an icon for its kind,
 * with the key only where the icon cannot tell (edited or created, which property); or the key in words.
 */
export type ChipFace = "icons" | "text";

/** Each kind's icon, the same in the box and on the line under it. */
export const KIND_ICON: Record<TermKind, string> = {
	scope: "scan-search",
	tag: "hash",
	date: "calendar",
	property: "list",
	word: "whole-word",
	path: "folder",
	link: "link",
	title: "type",
	kind: "file",
	ext: "file",
};

export const setFace = StateEffect.define<ChipFace>();

/** The chips are the filters kept from your last search (Persist filters): drawn pinned while they stay. */
export const setPinned = StateEffect.define<boolean>();
export const pinned = StateField.define<boolean>({
	create: () => false,
	update: (v, tr) => {
		for (const e of tr.effects) if (e.is(setPinned)) v = e.value;
		return v;
	},
});
export const face = StateField.define<ChipFace>({
	create: () => "icons",
	update: (v, tr) => {
		for (const e of tr.effects) if (e.is(setFace)) v = e.value;
		return v;
	},
});

/** The chip ⌫ selected, by where it starts (null: none); it lets go once the text or the caret moves. */
export const selectChip = StateEffect.define<number | null>();
export const chipSelection = StateField.define<number | null>({
	create: () => null,
	update: (v, tr) => {
		for (const e of tr.effects) if (e.is(selectChip)) return e.value;
		return tr.docChanged || tr.selection ? null : v;
	},
});

/** A chip's words, as a screen reader hears it and as the line under the box says it. */
export const chipPhrase = (t: Term): string => `${t.key} ${t.value}`.trim();

/**
 * A chip as the box draws it: the kind's icon and the key where the icon cannot tell, or the key in words; the value;
 * its ×. Read out as its phrase. Help draws its examples with it too, so they look as the box does.
 */
export const drawChip = (doc: Document, term: Term, face: ChipFace, selected = false, pinned = false): HTMLElement => {
	const el = doc.createElement("span");
	el.className = `jet-fchip jet-ichip${selected ? " is-selected" : ""}${pinned ? " is-pinned" : ""}`;
	el.setAttribute("role", "img");
	el.setAttribute("aria-label", chipPhrase(term));
	const part = (cls: string, text: string): void => {
		const s = el.appendChild(doc.createElement("span"));
		s.className = cls;
		s.setAttribute("aria-hidden", "true");
		s.textContent = text;
	};
	if (face === "icons") {
		const i = el.appendChild(doc.createElement("span"));
		i.className = "jet-fi";
		i.setAttribute("aria-hidden", "true");
		setIcon(i, KIND_ICON[term.kind]);
		if (term.keyOnIcon) part("jet-fh", term.key);
	} else if (term.key) part("jet-fh", term.key);
	// Beside the tag's icon, the tag without its `#` (as the line under the box writes it).
	part("jet-fv", face === "icons" && term.kind === "tag" ? term.value.replace(/^#/u, "") : term.value);
	// × takes the piece out with its joiner (the box hears the press).
	const x = el.appendChild(doc.createElement("span"));
	x.className = "jet-chx";
	x.setAttribute("aria-hidden", "true");
	setIcon(x, "x");
	return el;
};

/** A finished filter or scope, drawn in place of its text. */
class ChipWidget extends WidgetType {
	constructor(
		readonly term: Term,
		readonly face: ChipFace,
		readonly selected: boolean,
		readonly pinned: boolean,
	) {
		super();
	}

	eq(o: ChipWidget): boolean {
		return (
			o.face === this.face &&
			o.selected === this.selected &&
			o.pinned === this.pinned &&
			o.term.kind === this.term.kind &&
			o.term.key === this.term.key &&
			o.term.value === this.term.value
		);
	}

	toDOM(view: EditorView): HTMLElement {
		return drawChip(view.dom.ownerDocument, this.term, this.face, this.selected, this.pinned);
	}

	ignoreEvent(): boolean {
		return false;
	}
}

const mark = (cls: string): Decoration => Decoration.mark({ class: cls });
const JOIN = mark("jet-q-join");
const OFFER = mark("jet-q-offer");
const BRACKET = mark("jet-q-br");
const TYPING = mark("jet-q-typing");
const MISS = mark("jet-q-miss");

/** The chips and marks of a reading: `chips` alone are atomic (the caret steps over them as one character). */
export const decorate = (
	r: Read | null,
	f: ChipFace,
	selected: number | null,
	pin = false,
): { all: DecorationSet; chips: DecorationSet } => {
	const all: Range<Decoration>[] = [];
	const chips: Range<Decoration>[] = [];
	const chip = (read: Reading, from: number, to: number): void => {
		const d = Decoration.replace({ widget: new ChipWidget(termOf(read), f, selected === from, pin) }).range(
			from,
			to,
		);
		all.push(d);
		chips.push(d);
	};
	for (const t of r?.tokens ?? []) {
		if (t.t === "piece") {
			if (t.read.t === "miss") all.push((t.finished ? MISS : TYPING).range(t.from, t.to));
			else if (t.finished) chip(t.read, t.from, t.to);
			else if (t.head) {
				// The part of a longer date already read stays a chip while the rest is typed.
				chip(t.head.read, t.from, t.head.to);
				if (t.to > t.head.to) all.push(TYPING.range(t.head.to, t.to));
			} else all.push(TYPING.range(t.from, t.to));
		} else if (t.t === "join") {
			if (t.state === "on") all.push(JOIN.range(t.from, t.to));
			else if (t.state === "offer") all.push(OFFER.range(t.from, t.to));
		} else if (t.t === "open" || t.t === "close") all.push(BRACKET.range(t.from, t.to));
	}
	return { all: Decoration.set(all, true), chips: Decoration.set(chips, true) };
};

/** Draws the reading in the box; while an input method composes, the drawing waits for it to end. */
class Chips implements PluginValue {
	all: DecorationSet;
	chips: DecorationSet;
	/** Held back while an input method composed: drawn at the next update after it ends. */
	private behind = false;

	constructor(view: EditorView) {
		const d = decorate(
			view.state.field(reading).read,
			view.state.field(face),
			view.state.field(chipSelection),
			view.state.field(pinned),
		);
		this.all = d.all;
		this.chips = d.chips;
	}

	update(u: ViewUpdate): void {
		const s = u.state;
		const changed =
			s.field(reading) !== u.startState.field(reading) ||
			s.field(face) !== u.startState.field(face) ||
			s.field(chipSelection) !== u.startState.field(chipSelection) ||
			s.field(pinned) !== u.startState.field(pinned);
		if (u.view.composing) {
			// The text moves under the decorations as typed; they are drawn again when composing ends.
			this.all = this.all.map(u.changes);
			this.chips = this.chips.map(u.changes);
			this.behind = true;
			return;
		}
		if (!changed && !u.docChanged && !this.behind) return;
		this.behind = false;
		const d = decorate(s.field(reading).read, s.field(face), s.field(chipSelection), s.field(pinned));
		this.all = d.all;
		this.chips = d.chips;
	}
}

const chipsPlugin = ViewPlugin.fromClass(Chips, {
	decorations: (v) => v.all,
	provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.chips ?? Decoration.none),
});

/** The box's chips in place: their face, the selected one, and the drawing. */
export const boxChips = [face, pinned, chipSelection, chipsPlugin];

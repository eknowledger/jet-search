import { type ChangeDesc, type Range, StateEffect, StateField } from "@codemirror/state";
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
import { type Term, type TermKind, termOf, termWords } from "../query/readout";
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
export const chipPhrase = (t: Term): string => termWords(t);

/**
 * A chip as the box draws it: the kind's icon and the key where the icon cannot tell, or the key in words; the value;
 * its ×. Read out as its phrase. Help draws its examples with it too, so they look as the box does.
 */
export const drawChip = (doc: Document, term: Term, face: ChipFace, selected = false, pinned = false): HTMLElement => {
	const el = doc.createElement("span");
	el.className = `jet-fchip jet-ichip${selected ? " is-selected" : ""}${pinned ? " is-pinned" : ""}`;
	el.setAttribute("role", "img");
	el.setAttribute("aria-label", chipPhrase(term));
	// A scope's chip has its card (on hover, a click, or selected).
	if (term.kind === "scope") el.dataset.kind = "scope";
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
	// One scope of a name another scope has too: its kind, muted, tells it apart; beside the icon, as a pill says it.
	if (term.sub) part("jet-fk", face === "icons" ? `· ${term.sub}` : `(${term.sub})`);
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
			o.term.value === this.term.value &&
			o.term.sub === this.term.sub
		);
	}

	toDOM(view: EditorView): HTMLElement {
		return drawChip(view.dom.ownerDocument, this.term, this.face, this.selected, this.pinned);
	}

	ignoreEvent(): boolean {
		return false;
	}
}

const mark = (cls: string, inclusiveEnd = false): Decoration => Decoration.mark({ class: cls, inclusiveEnd });
const JOIN = mark("jet-q-join");
const OFFER = mark("jet-q-offer");
const BRACKET = mark("jet-q-br");
// The piece being typed grows with each letter typed at its end: the tint takes the letter in, so the mark need
// not be made again for it.
const TYPING = mark("jet-q-typing", true);
const MISS = mark("jet-q-miss");
// A Suggest scope's name among the words: ⇥ makes it the scope.
const NAME = mark("jet-q-name");
const MARKS = { join: JOIN, offer: OFFER, br: BRACKET, typing: TYPING, miss: MISS, name: NAME };

/**
 * What is drawn over the text, and where: a chip (`term` and how it looks, its identity) or a mark. Two shapes
 * that are the same draw the same, so an edit that leaves the shape as it was, mapped, draws nothing new.
 */
export type Shape = Array<{ from: number; to: number; kind: "chip" | keyof typeof MARKS; chip?: string; term?: Term }>;

export const shapeOf = (r: Read | null, f: ChipFace, selected: number | null, pin = false): Shape => {
	const out: Shape = [];
	const chip = (read: Reading, from: number, to: number): void => {
		const term = termOf(read);
		out.push({
			from,
			to,
			kind: "chip",
			term,
			chip: `${f}|${selected === from}|${pin}|${term.kind}|${term.key}|${term.value}|${term.sub ?? ""}`,
		});
	};
	for (const t of r?.tokens ?? []) {
		if (t.t === "piece") {
			if (t.read.t === "miss") out.push({ from: t.from, to: t.to, kind: t.finished ? "miss" : "typing" });
			else if (t.finished) chip(t.read, t.from, t.to);
			else if (t.head) {
				// The part of a longer date already read stays a chip while the rest is typed.
				chip(t.head.read, t.from, t.head.to);
				if (t.to > t.head.to) out.push({ from: t.head.to, to: t.to, kind: "typing" });
			} else out.push({ from: t.from, to: t.to, kind: "typing" });
		} else if (t.t === "join") {
			if (t.state === "on") out.push({ from: t.from, to: t.to, kind: "join" });
			else if (t.state === "offer") out.push({ from: t.from, to: t.to, kind: "offer" });
		} else if (t.t === "open" || t.t === "close") out.push({ from: t.from, to: t.to, kind: "br" });
	}
	for (const s of r?.suggest ?? []) out.push({ from: s.from, to: s.to, kind: "name" });
	return out;
};

/** A shape moved by an edit, as the editor moves its decorations: only the tint of a piece being typed grows at its end. */
export const mapShape = (s: Shape, changes: ChangeDesc): Shape =>
	s.map((x) => ({ ...x, from: changes.mapPos(x.from, 1), to: changes.mapPos(x.to, x.kind === "typing" ? 1 : -1) }));

export const sameShape = (a: Shape, b: Shape): boolean =>
	a.length === b.length &&
	a.every((x, i) => {
		const y = b[i];
		return !!y && x.from === y.from && x.to === y.to && x.kind === y.kind && x.chip === y.chip;
	});

/** The chips and marks of a shape: `chips` alone are atomic (the caret steps over them as one character). */
const drawShape = (
	s: Shape,
	f: ChipFace,
	selected: number | null,
	pin: boolean,
): { all: DecorationSet; chips: DecorationSet } => {
	const all: Range<Decoration>[] = [];
	const chips: Range<Decoration>[] = [];
	for (const x of s) {
		if (x.to <= x.from && x.kind !== "chip") continue;
		if (x.kind === "chip" && x.term) {
			const d = Decoration.replace({ widget: new ChipWidget(x.term, f, selected === x.from, pin) }).range(
				x.from,
				x.to,
			);
			all.push(d);
			chips.push(d);
		} else if (x.kind !== "chip") all.push(MARKS[x.kind].range(x.from, x.to));
	}
	return { all: Decoration.set(all, true), chips: Decoration.set(chips, true) };
};

/** The chips and marks of a reading. */
export const decorate = (
	r: Read | null,
	f: ChipFace,
	selected: number | null,
	pin = false,
): { all: DecorationSet; chips: DecorationSet } => drawShape(shapeOf(r, f, selected, pin), f, selected, pin);

/** Draws the reading in the box; while an input method composes, the drawing waits for it to end. */
class Chips implements PluginValue {
	all: DecorationSet;
	chips: DecorationSet;
	/** What is drawn, as a shape: an edit that leaves it as it was moves the drawing with the text instead. */
	private shape: Shape;
	/** Held back while an input method composed: drawn at the next update after it ends. */
	private behind = false;

	constructor(view: EditorView) {
		const s = view.state;
		this.shape = shapeOf(s.field(reading).read, s.field(face), s.field(chipSelection), s.field(pinned));
		const d = drawShape(this.shape, s.field(face), s.field(chipSelection), s.field(pinned));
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
			this.shape = mapShape(this.shape, u.changes);
			this.behind = true;
			return;
		}
		if (!changed && !u.docChanged && !this.behind) return;
		this.behind = false;
		const [f, sel, pin] = [s.field(face), s.field(chipSelection), s.field(pinned)];
		const next = shapeOf(s.field(reading).read, f, sel, pin);
		const moved = u.docChanged ? mapShape(this.shape, u.changes) : this.shape;
		this.shape = next;
		if (sameShape(moved, next)) {
			// The same chips and marks where the edit moved them (a letter typed onto the piece being typed): the
			// drawing moves with the text, and nothing is drawn again.
			if (u.docChanged) {
				this.all = this.all.map(u.changes);
				this.chips = this.chips.map(u.changes);
			}
			return;
		}
		const d = drawShape(next, f, sel, pin);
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

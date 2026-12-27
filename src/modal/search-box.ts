import {
	cursorCharLeft,
	cursorCharRight,
	cursorGroupLeft,
	cursorGroupRight,
	cursorLineBoundaryBackward,
	cursorLineBoundaryForward,
	cursorLineBoundaryLeft,
	cursorLineBoundaryRight,
	history,
	isolateHistory,
	historyKeymap,
	redo,
	redoDepth,
	selectCharLeft,
	selectCharRight,
	selectGroupLeft,
	selectGroupRight,
	selectLineBoundaryBackward,
	selectLineBoundaryForward,
	selectLineBoundaryLeft,
	selectLineBoundaryRight,
	undo,
	undoDepth,
} from "@codemirror/commands";
import { type ChangeSpec, Compartment, EditorState, type Extension, StateField, Transaction } from "@codemirror/state";
import { EditorView, type KeyBinding, keymap, placeholder } from "@codemirror/view";
import { type ReaderContext, readSearch } from "../query/read";
import type { Read } from "../query/types";
import { boxChips, type ChipFace, chipSelection, face, pinned, selectChip, setFace, setPinned } from "./box-chips";
import type { Edit } from "../query/edit";
import { byJet, finishPiece, reading, setReader, typeAt, written } from "./box-read";

/** What the window hears from the box. */
export type BoxEvents = {
	/** The text changed by your edit: typing, a paste, a cut, ⌫, undo or redo, an input method. */
	edited(): void;
	/** You moved the caret, or the start of a selection, by keys or the pointer; the text stayed. */
	moved(): void;
	/** A click in the box. */
	clicked(): void;
	/** × pressed on the chip of the piece that starts at `from`. */
	removeAt(from: number): void;
	/** A key reached the box: a key the window's own keys took never does. */
	keydown(e: KeyboardEvent): void;
	/** The text scrolled sideways (a search longer than the box). */
	scrolled(): void;
};

export type BoxOptions = {
	placeholder: string;
	/**
	 * The screen reader's attributes of the box (its role, how it completes). Never `aria-activedescendant`: the box
	 * writes that one itself (`setActive`), and the editor would overwrite it.
	 */
	attrs: Record<string, string>;
	/** The lists the box controls, by their ids (`aria-controls`); each window names its own. */
	controls?: string;
	on: BoxEvents;
};

/** The attribute that names the list's selected row for screen readers. */
const ACTIVE = "aria-activedescendant";

/** A place in the box, from the left edge of the box's parent. */
export type Span = { left: number; width: number };

/** The box's `aria-controls`, when a window names lists. */
const listsOf = (ids: string | undefined): Extension =>
	ids ? EditorView.contentAttributes.of({ "aria-controls": ids }) : [];

/** Undo and redo only: the history's other keys (the selection's undo) were never the box's. */
const undoKeys = historyKeymap.filter((b) => b.run === undo || b.run === redo);

/**
 * The keys that move the caret, as the editor's own: the page's caret cannot step over a chip (its text is not
 * editable), the editor's skips it as one character. ← → by letter, ⌥ by word (Ctrl off a Mac), ⌘ or Home/End to
 * either end; ⇧ selects. ↑ ↓ stay the list's.
 */
const motionKeys: KeyBinding[] = [
	{ key: "ArrowLeft", run: cursorCharLeft, shift: selectCharLeft, preventDefault: true },
	{ key: "ArrowRight", run: cursorCharRight, shift: selectCharRight, preventDefault: true },
	{ key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: cursorGroupLeft, shift: selectGroupLeft, preventDefault: true },
	{
		key: "Mod-ArrowRight",
		mac: "Alt-ArrowRight",
		run: cursorGroupRight,
		shift: selectGroupRight,
		preventDefault: true,
	},
	{ mac: "Cmd-ArrowLeft", run: cursorLineBoundaryLeft, shift: selectLineBoundaryLeft, preventDefault: true },
	{ mac: "Cmd-ArrowRight", run: cursorLineBoundaryRight, shift: selectLineBoundaryRight, preventDefault: true },
	{ key: "Home", run: cursorLineBoundaryBackward, shift: selectLineBoundaryBackward, preventDefault: true },
	{ key: "End", run: cursorLineBoundaryForward, shift: selectLineBoundaryForward, preventDefault: true },
];

/** The text a line break would leave in a one-line box. */
export const flatten = (text: string): string => text.replace(/[\r\n]+$/u, "").replace(/\r\n|[\r\n]/gu, " ");

/**
 * One line, as a text input keeps it: a line break pasted or typed inside the text is a space, and the ones it
 * ends with are dropped (so ↵ alone writes nothing).
 */
const oneLine = EditorState.transactionFilter.of((tr) => {
	if (!tr.docChanged) return tr;
	let breaks = false;
	tr.changes.iterChanges((_fa, _ta, _fb, _tb, ins) => {
		if (ins.lines > 1) breaks = true;
	});
	if (!breaks) return tr;
	const changes: ChangeSpec[] = [];
	tr.changes.iterChanges((from, to, _fb, _tb, ins) => {
		changes.push({ from, to, insert: flatten(ins.toString()) });
	});
	const set = tr.startState.changes(changes);
	const userEvent = tr.annotation(Transaction.userEvent);
	return {
		changes: set,
		// The caret after what was written, as typing leaves it.
		selection: tr.startState.selection.map(set, 1),
		scrollIntoView: tr.scrollIntoView,
		effects: tr.effects,
		annotations: [
			...(userEvent === undefined ? [] : [Transaction.userEvent.of(userEvent)]),
			...(tr.annotation(written) ? [written.of(true)] : []),
			...(tr.annotation(Transaction.addToHistory) === false ? [Transaction.addToHistory.of(false)] : []),
		],
	};
});

/**
 * What an edit did to the text: put some in, took some out, or both. The page labels every change it makes as
 * typing (`input.type`), ⌫ and ⌥⌫ too, so the change itself says which it was.
 */
type Shape = "insert" | "delete" | "replace";
const shapeOf = (tr: Transaction): Shape => {
	let ins = false;
	let del = false;
	tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
		if (toA > fromA) del = true;
		if (text.length) ins = true;
	});
	return ins && del ? "replace" : ins ? "insert" : "delete";
};

/** What your last typing or deleting did (null after a paste, a drop or the window's edit): a run of the same is one undo step. */
const lastEdit = StateField.define<Shape | null>({
	create: () => null,
	update: (v, tr) =>
		tr.docChanged ? (tr.isUserEvent("input.type") || tr.isUserEvent("delete") ? shapeOf(tr) : null) : v,
});

/**
 * Undo as in a text field: a run of typing is one step, and so is a run of ⌫ and ⌥⌫, until a pause, a caret
 * move or an edit of another kind starts the next; typing over a selection, a paste, and each edit the window
 * makes, is a step of its own. An input method's composing joins as the editor joins it.
 */
const undoSteps = (): Extension => [
	lastEdit,
	history({
		joinToEvent: (tr, adjacent) => {
			const shape = shapeOf(tr);
			return adjacent && shape !== "replace" && tr.startState.field(lastEdit, false) === shape;
		},
	}),
];

/**
 * Where the text an undo brought back is, when it only brought text back (undoing a deletion), else null. The
 * input selected that text; the editor leaves the caret after it.
 */
const restored = (tr: Transaction): { anchor: number; head: number } | null => {
	if (!tr.isUserEvent("undo") || !tr.docChanged) return null;
	let removes = false;
	let from = -1;
	let to = -1;
	tr.changes.iterChanges((fromA, toA, fromB, toB) => {
		if (toA > fromA) removes = true;
		if (toB > fromB) {
			if (from < 0) from = fromB;
			to = toB;
		}
	});
	return removes || from < 0 ? null : { anchor: from, head: to };
};

/** What the box hears while no window holds it. */
const nobody: BoxEvents = {
	edited: () => {},
	moved: () => {},
	clicked: () => {},
	removeAt: () => {},
	keydown: () => {},
	scrolled: () => {},
};

/**
 * The search box: a one-line CodeMirror editor that holds the search's text. The window reads and writes it as
 * it did an input's value: what it writes is not heard as an edit, and undo starts again from it. One box serves
 * every opening (`BoxKeeper`): each window attaches it, empty, and lets it go when it closes.
 */
export class SearchBox {
	/** The editor; made again when the box moves to another window's document (`shownIn`). */
	private editor: EditorView;
	private on: BoxEvents;
	private readonly undo = new Compartment();
	private readonly hint = new Compartment();
	private shownHint: string;
	/** Another window's lists, over the ones the box was made with (empty while they are the same: nothing more to combine at each edit). */
	private readonly lists = new Compartment();
	private readonly madeWith: string | undefined;
	private shownLists: string | undefined;
	/** The list's selected row the box names for screen readers (null: none). */
	private activeId: string | null = null;

	constructor(parent: HTMLElement, o: BoxOptions) {
		this.on = o.on;
		this.shownHint = o.placeholder;
		this.shownLists = this.madeWith = o.controls;
		const extensions: Extension[] = [
			// First, so it wins over the box's own attributes below.
			this.lists.of([]),
			this.undo.of(undoSteps()),
			keymap.of([...undoKeys, ...motionKeys]),
			oneLine,
			reading,
			boxChips,
			this.hint.of(hintOf(o.placeholder)),
			EditorView.editorAttributes.of({ class: "jet-q" }),
			// The editor turns autocorrect and capitals off for code; a text input has them on a phone's keyboard.
			EditorView.contentAttributes.of({
				...o.attrs,
				...(o.controls ? { "aria-controls": o.controls } : {}),
				"aria-multiline": "false",
				autocorrect: "on",
				autocapitalize: "sentences",
			}),
			EditorView.domEventHandlers({
				mousedown: (e, view) => {
					// The target's own `closest` (a pop-out window's nodes are not this window's Element).
					const t = e.target as Partial<Element> | null;
					const chip = t?.closest?.(".jet-chx")?.closest(".jet-ichip");
					if (!chip) return false;
					e.preventDefault();
					this.on.removeAt(view.posAtDOM(chip));
					return true;
				},
			}),
			EditorView.domEventObservers({
				click: () => this.on.clicked(),
				keydown: (e) => this.on.keydown(e),
				scroll: () => this.on.scrolled(),
			}),
		];
		this.editor = new EditorView({
			parent,
			root: parent.doc,
			state: EditorState.create({ extensions }),
			dispatchTransactions: (trs, view) => this.apply(trs, view),
		});
	}

	get view(): EditorView {
		return this.editor;
	}

	/**
	 * A new window takes the box: it moves into `parent`, as empty as a new one (no text, the caret at the start,
	 * no undo, no row named), with the window's placeholder, and tells that window of your edits from now on.
	 */
	attach(parent: HTMLElement, o: Pick<BoxOptions, "placeholder" | "on" | "controls">): void {
		// Emptied when the last window let go of it; anything written to it since (or a window that never let go)
		// empties it now.
		if (!this.blank()) this.empty();
		this.on = o.on;
		parent.append(this.view.dom);
		this.placeholder = o.placeholder;
		this.setControls(o.controls);
	}

	/** The lists the box controls now (a row above the list came or went). Nothing is done when they are the same. */
	setControls(ids: string | undefined): void {
		if (ids === this.shownLists) return;
		this.shownLists = ids;
		this.view.dispatch({ effects: this.lists.reconfigure(ids === this.madeWith ? [] : listsOf(ids)) });
	}

	/**
	 * The window `on` closed: the box leaves its page, tells it nothing more, and empties for the next window, off
	 * the page (a window that already took it keeps it as it is).
	 */
	release(on: BoxEvents): void {
		if (this.on !== on) return;
		this.on = nobody;
		this.view.dom.remove();
		this.empty();
	}

	/** As empty as a new box. */
	private blank(): boolean {
		const s = this.view.state;
		return (
			!s.doc.length &&
			s.selection.main.head === 0 &&
			this.activeId === null &&
			undoDepth(s) === 0 &&
			redoDepth(s) === 0
		);
	}

	/** As a new box: no text, the caret at the start, no undo, no row named. */
	private empty(): void {
		const empty = this.view.state.update({
			changes: { from: 0, to: this.view.state.doc.length, insert: "" },
			selection: { anchor: 0 },
			effects: this.undo.reconfigure([]),
			annotations: written.of(true),
		});
		this.view.dispatch([empty, empty.state.update({ effects: this.undo.reconfigure(undoSteps()) })]);
		this.setActive(null);
	}

	/** Every update the editor makes; the window hears of yours once it is drawn. */
	private apply(trs: readonly Transaction[], view: EditorView): void {
		const was = view.state.selection.main.from;
		view.update(trs);
		// Undo of a deletion selects the text it brought back, as the input did (not a step of its own).
		const back = trs.length === 1 && trs[0] ? restored(trs[0]) : null;
		// The piece the undo left being typed stays so while its text is selected.
		const open = view.state.field(reading).open;
		if (back)
			view.dispatch({
				selection: back,
				annotations: Transaction.addToHistory.of(false),
				...(open ? { effects: typeAt.of(open.from) } : {}),
			});
		if (trs.some((t) => t.docChanged && !t.annotation(written) && !t.annotation(byJet))) this.on.edited();
		else if (view.state.selection.main.from !== was && trs.some((t) => t.selection && t.isUserEvent("select")))
			this.on.moved();
	}

	/** What the text reads as: words, pieces, joiners and brackets; null while the box reads no syntax. */
	get read(): Read | null {
		return this.view.state.field(reading).read;
	}

	/** Other text read as the box reads its own (null while the box reads no syntax). */
	readOther(text: string): Read | null {
		const ctx = this.view.state.field(reading).ctx;
		return ctx ? readSearch(text, ctx) : null;
	}

	/** What the reader knows now: your keys, the scopes and the settings (null: the box is plain text). */
	get reader(): ReaderContext | null {
		return this.view.state.field(reading).ctx;
	}

	/** What the reader knows: your keys, the scopes and the settings (null: the box is plain text). */
	setReader(ctx: ReaderContext | null): void {
		// The same context, as each opening gives it: nothing to read again.
		if (this.view.state.field(reading).ctx === ctx) return;
		this.view.dispatch({ effects: setReader.of(ctx) });
	}

	/** The finished chips in the text, where each starts and ends. */
	private chips(): Array<{ from: number; to: number }> {
		const r = this.read;
		return (r?.tokens ?? []).flatMap((t) =>
			t.t === "piece" && t.finished && t.read.t !== "miss" ? [{ from: t.from, to: t.to }] : [],
		);
	}

	/** The chip that ends at the caret, or one space before it: ⌫ selects that one. */
	chipBehind(): { from: number; to: number } | null {
		const sel = this.view.state.selection.main;
		if (!sel.empty) return null;
		const at = sel.head;
		const text = this.text;
		return this.chips().find((c) => c.to === at || (c.to === at - 1 && text[c.to] === " ")) ?? null;
	}

	/** The chip ⌫ selected, if any. */
	get chosen(): { from: number; to: number } | null {
		const from = this.view.state.field(chipSelection);
		return from === null ? null : (this.chips().find((c) => c.from === from) ?? null);
	}

	/** Selects the chip that starts at `from` (null: none). */
	choose(from: number | null): void {
		if (this.view.state.field(chipSelection) !== from) this.view.dispatch({ effects: selectChip.of(from) });
	}

	/** The selected chip back into its text, the caret at its end: it is being typed again. */
	unchip(): void {
		const c = this.chosen;
		if (!c) return;
		this.view.dispatch({ selection: { anchor: c.to }, effects: [typeAt.of(c.to), selectChip.of(null)] });
	}

	/** The chips are your last search's filters, kept (Persist filters): drawn pinned while that holds. */
	setPinned(on: boolean): void {
		if (this.view.state.field(pinned) !== on) this.view.dispatch({ effects: setPinned.of(on) });
	}

	/** How chips say what they keep: icons, or the key in words. */
	setFace(f: ChipFace): void {
		if (this.view.state.field(face) === f) return;
		this.view.dispatch({ effects: setFace.of(f) });
	}

	/** The piece being typed is finished where the caret is: ↵, or the window losing focus. */
	finish(): void {
		if (this.view.state.field(reading).open) this.view.dispatch({ effects: finishPiece.of(null) });
	}

	get text(): string {
		return this.view.state.doc.toString();
	}

	/** Where the selection starts and ends (the same with only a caret). */
	get from(): number {
		return this.view.state.selection.main.from;
	}

	get to(): number {
		return this.view.state.selection.main.to;
	}

	/**
	 * The window writes the text, the caret at `caret`. As with an input's value, line breaks are dropped, new text
	 * puts the caret at its end by default, and the same text leaves it where it is.
	 */
	setText(value: string, caret?: number): void {
		const text = value.replace(/[\r\n]/gu, "");
		const now = this.view.state.doc.toString();
		if (now === text) {
			if (caret !== undefined) this.select(caret);
			return;
		}
		// Only what differs, so the rest of the line stays as it is drawn.
		let a = 0;
		while (a < now.length && a < text.length && now[a] === text[a]) a++;
		let b = 0;
		while (b < now.length - a && b < text.length - a && now[now.length - 1 - b] === text[text.length - 1 - b]) b++;
		const at = Math.min(Math.max(0, caret ?? text.length), text.length);
		const write = this.view.state.update({
			changes: { from: a, to: now.length - b, insert: text.slice(a, text.length - b) },
			selection: { anchor: at },
			scrollIntoView: true,
			effects: this.undo.reconfigure([]),
			annotations: written.of(true),
		});
		// Undo starts again from the written text, as it does in an input.
		this.view.dispatch([write, write.state.update({ effects: this.undo.reconfigure(undoSteps()) })]);
	}

	/**
	 * An edit the window makes: a button, the value list, a chip's ×, a recent search, ⇥ on a scope's name. It is an
	 * undo step as your edits are, its pieces are finished at once, and it is not heard as typing (the window
	 * searches itself). The caret goes to `caret`, or to the end of what was written (a list of edits: where the text
	 * moved it); `open`: the piece there is still being typed (a key whose values come next).
	 */
	edit(e: Edit | readonly Edit[], caret?: number, open = false): void {
		// Several edits (a list), each in the places of the text before any of them, are one change and one undo
		// step; the caret moves with the text unless it is given.
		const list: readonly Edit[] = Array.isArray(e) ? e : [e as Edit];
		if (!list.length) return;
		const state = this.view.state;
		const changes = state.changes(list.map((x) => ({ ...x, insert: x.insert.replace(/[\r\n]/gu, "") })));
		const one = Array.isArray(e) ? null : (e as Edit);
		const at = Math.min(
			caret ??
				(one
					? one.from + one.insert.replace(/[\r\n]/gu, "").length
					: changes.mapPos(state.selection.main.head, 1)),
			changes.newLength,
		);
		this.view.dispatch({
			changes,
			selection: { anchor: at },
			scrollIntoView: true,
			annotations: [byJet.of(true), isolateHistory.of("full")],
			...(open ? { effects: typeAt.of(at) } : {}),
		});
	}

	/** The selection from `anchor` to `head` (a caret when they are the same). */
	select(anchor: number, head = anchor): void {
		const n = this.view.state.doc.length;
		const clamp = (x: number): number => Math.min(Math.max(0, x), n);
		const sel = this.view.state.selection.main;
		if (sel.anchor === clamp(anchor) && sel.head === clamp(head)) return;
		this.view.dispatch({ selection: { anchor: clamp(anchor), head: clamp(head) }, scrollIntoView: true });
	}

	selectAll(): void {
		this.select(0, this.view.state.doc.length);
	}

	focus(): void {
		this.view.focus();
	}

	/**
	 * The window opened in `doc`: a pop-out's document, when the window was made in the main one. The editor reads
	 * the selection and focus from there, and its styles go there.
	 */
	shownIn(doc: Document): void {
		const old = this.editor;
		const parent = old.dom.parentElement;
		if (old.root === doc || !parent) return;
		// An editor keeps to the window it was made in: its frames and listeners are that window's, and a frame it
		// booked there may never come once that window closes or hides. In another window's document it is made
		// again, in its place and with the same state; made inside its row there, it books everything on that window.
		const next = old.dom.nextSibling;
		old.destroy();
		this.editor = new EditorView({
			parent,
			root: doc,
			state: old.state,
			dispatchTransactions: (trs, view) => this.apply(trs, view),
		});
		parent.insertBefore(this.editor.dom, next);
		this.nameActive();
	}

	/** The words shown while the box is empty; screen readers name the box by them, as an input's placeholder. */
	set placeholder(text: string) {
		if (text === this.shownHint) return;
		this.shownHint = text;
		this.view.dispatch({ effects: this.hint.reconfigure(hintOf(text)) });
	}

	get placeholder(): string {
		return this.shownHint;
	}

	/** The row the box names for screen readers, by its element's id (null: none). */
	get active(): string | null {
		return this.activeId;
	}

	/**
	 * The list's selected row, by its element's id (null: none). It is an attribute of the editor's content, not
	 * the editor's state: naming a row is no edit, so it runs no editor update. The editor sees the attribute
	 * change and measures once in the next frame, with any measure already booked.
	 */
	setActive(id: string | null): void {
		if (this.activeId === id) return;
		this.activeId = id;
		this.nameActive();
	}

	/** The row named on the editor's content, as `activeId` says (the editor leaves an attribute it did not set). */
	private nameActive(): void {
		const content = this.view.contentDOM;
		if (this.activeId === null) content.removeAttribute(ACTIVE);
		else content.setAttribute(ACTIVE, this.activeId);
	}

	/**
	 * Where the text between each pair of positions is drawn, from the left edge of the box's parent; `draw` gets
	 * them in the editor's next measure, so placing a mark does not make the page lay out again between edits. A
	 * position not drawn reads as the box's left edge.
	 */
	place(key: string, ranges: ReadonlyArray<readonly [number, number]>, draw: (spans: Span[]) => void): void {
		this.view.requestMeasure<Span[]>({
			key: `jet-${key}`,
			read: (view) => {
				const base = (view.dom.parentElement ?? view.dom).getBoundingClientRect().left;
				const edge = view.contentDOM.getBoundingClientRect().left;
				// The text may have grown shorter since: a place past its end is its end.
				const n = view.state.doc.length;
				const x = (pos: number, side: 1 | -1): number => view.coordsAtPos(Math.min(pos, n), side)?.left ?? edge;
				return ranges.map(([from, to]) => {
					const left = x(from, 1);
					return { left: left - base, width: Math.max(0, x(to, -1) - left) };
				});
			},
			write: draw,
		});
	}

	/** Jet is turned off: the editor lets go of its listeners. */
	destroy(): void {
		this.view.destroy();
	}
}

/**
 * The one search box of a session, made at the first opening (never at Obsidian's start) and given to each window
 * in turn; destroyed when Jet is turned off.
 */
export class BoxKeeper {
	private box: SearchBox | null = null;

	/** The box for a new window, in `parent`, empty. `attrs` are the box's own: those it was made with stay. */
	take(parent: HTMLElement, o: BoxOptions): SearchBox {
		if (!this.box) this.box = new SearchBox(parent, o);
		else this.box.attach(parent, o);
		return this.box;
	}

	destroy(): void {
		this.box?.destroy();
		this.box = null;
	}
}

const hintOf = (text: string): Extension => [
	placeholder(text),
	EditorView.contentAttributes.of({ "aria-label": text }),
];

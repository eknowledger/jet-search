import { Annotation, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { type ReaderContext, readSearch } from "../query/read";
import type { Read, Span } from "../query/types";

/**
 * What the box's text reads as, kept with the editor's state: the reader runs once per change of the text, of
 * the piece being typed, or of what the reader knows (your keys, the settings). A caret move costs nothing unless
 * it finishes the piece that was being typed.
 */
type Reading = {
	/** What the reader knows; null: the box is plain text (search in this note). */
	ctx: ReaderContext | null;
	/** Where your last edit typed, while the piece there is still being typed (the caret has not moved on). */
	open: Span | null;
	read: Read | null;
};

/** What the reader knows now (made by the window when the keys, scopes or settings change). */
export const setReader = StateEffect.define<ReaderContext | null>();

/** The piece being typed is finished without moving the caret: ↵, or the window losing focus. */
export const finishPiece = StateEffect.define<null>();

/** The piece ending at this place is being typed again (a chip turned back into its text by ⌫). */
export const typeAt = StateEffect.define<number>();

/**
 * Whether this edit is yours at the caret: typing, a paste, an input method, ⌫ read from the page, undo or redo
 * (the piece at the caret is as you left it, being typed).
 */
const typed = (tr: Transaction): boolean =>
	tr.docChanged && ["input", "delete", "undo", "redo"].some((e) => tr.isUserEvent(e));

const readText = (doc: string, ctx: ReaderContext | null, open: Span | null): Read | null =>
	ctx ? readSearch(doc, ctx, open ?? undefined) : null;

/** Text the window wrote, as a script sets an input's value: no edit is heard, and its pieces are finished. */
export const written = Annotation.define<true>();

/**
 * An edit the window makes (a button, the value list, a chip's ×, a recent search): an undo step like yours, not
 * heard as typing, and its pieces finished at once.
 */
export const byJet = Annotation.define<true>();

/** What the box's text reads as. */
export const reading = StateField.define<Reading>({
	create: () => ({ ctx: null, open: null, read: null }),
	update: (v, tr) => {
		let ctx = v.ctx;
		let finish = false;
		let again: number | null = null;
		for (const e of tr.effects) {
			if (e.is(setReader)) ctx = e.value;
			if (e.is(finishPiece)) finish = true;
			if (e.is(typeAt)) again = e.value;
		}
		const head = tr.state.selection.main.head;
		let open: Span | null;
		if (again !== null) open = { from: again, to: again };
		else if (finish || tr.annotation(written) || tr.annotation(byJet)) open = null;
		else if (typed(tr)) open = { from: head, to: head };
		else if (v.open && tr.selection) open = null;
		else if (v.open && tr.docChanged) {
			const at = tr.changes.mapPos(v.open.from, 1);
			open = { from: at, to: at };
		} else open = v.open;
		const same =
			ctx === v.ctx && !tr.docChanged && (open === v.open || (!!open && !!v.open && open.from === v.open.from));
		if (same) return v;
		return { ctx, open, read: readText(tr.state.doc.toString(), ctx, open) };
	},
});

import { EditorView } from "@codemirror/view";
import type { SearchBox } from "../src/modal/search-box";

/**
 * An edit you make in the search box that leaves `text` in it, the selection from `anchor` to `head` (the end
 * by default): what typing or a paste does.
 */
export const edit = (m: { box: SearchBox }, text: string, anchor = text.length, head = anchor): void => {
	const v = m.box.view;
	v.dispatch({
		changes: { from: 0, to: v.state.doc.length, insert: text },
		selection: { anchor, head },
		userEvent: "input.type",
	});
};

/** You put the caret at `at` (keys or the pointer). */
export const moveCaret = (m: { box: SearchBox }, at: number): void => {
	m.box.view.dispatch({ selection: { anchor: at }, userEvent: "select" });
};

/** The text of the search box shown in the page, or null with none. */
export const shownBox = (): string | null => {
	const el = document.querySelector<HTMLElement>(".jet-modal .jet-q");
	return el ? (EditorView.findFromDOM(el)?.state.doc.toString() ?? null) : null;
};

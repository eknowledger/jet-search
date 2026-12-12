import { Notice } from "obsidian";

/** A notice with Undo, for ten seconds: Never index acts at once and offers this instead of a confirm. */
export const undoNotice = (text: string, undo: () => void, ms = 10_000): Notice => {
	const frag = createFragment();
	frag.appendText(`${text} `);
	const link = frag.createEl("a", { text: "Undo", attr: { href: "#" } });
	const n = new Notice(frag, ms);
	link.addEventListener("click", (e) => {
		e.preventDefault();
		undo();
		n.hide();
	});
	return n;
};

import "./obsidian-mock";
import { describe, expect, it } from "vitest";
import { readerContext } from "../src/query/read";
import type { Read } from "../src/query/types";
import { SearchBox } from "../src/modal/search-box";

const ctx = readerContext({ known: (k) => k === "status", scopes: [], scopeJoin: "any" });
const make = () => {
	const box = new SearchBox(document.body.createDiv(), {
		placeholder: "",
		attrs: {},
		on: { edited: () => {}, moved: () => {}, clicked: () => {}, keydown: () => {}, scrolled: () => {} },
	});
	box.setReader(ctx);
	return box;
};
/** Each character typed at the caret, as keys come. */
const keys = (box: SearchBox, text: string) => {
	for (const ch of text) box.view.dispatch(box.view.state.replaceSelection(ch), { userEvent: "input.type" });
};
/** The pieces as read: their text, and whether they are finished. */
const pieces = (r: Read | null) =>
	(r?.tokens ?? []).flatMap((t) =>
		t.t === "piece" ? [`${r?.text.slice(t.from, t.to)}${t.finished ? "" : "…"}`] : [],
	);

describe("the box reads its text", () => {
	it("reads nothing while it is plain text (no reader given)", () => {
		const box = make();
		box.setReader(null);
		keys(box, "#home ");
		expect(box.read).toBe(null);
	});

	it("a piece typed is being typed while the caret is at its end, and finished by a space", () => {
		const box = make();
		keys(box, "#home");
		expect(pieces(box.read)).toEqual(["#home…"]);
		keys(box, " ");
		expect(pieces(box.read)).toEqual(["#home"]);
	});

	it("a caret move finishes it, and so does ↵ or leaving the window (finish)", () => {
		const box = make();
		keys(box, "kitchen #home");
		box.view.dispatch({ selection: { anchor: 2 }, userEvent: "select" });
		expect(pieces(box.read)).toEqual(["#home"]);
		const b = make();
		keys(b, "#home");
		b.finish();
		expect(pieces(b.read)).toEqual(["#home"]);
	});

	it("a paste at the caret is typed there: its last piece waits, as a typed one does", () => {
		const box = make();
		box.view.dispatch(box.view.state.replaceSelection("tiles #home"), { userEvent: "input.paste" });
		expect(pieces(box.read)).toEqual(["#home…"]);
	});

	it("text the window writes is finished at once", () => {
		const box = make();
		box.setText("tiles #home");
		expect(pieces(box.read)).toEqual(["#home"]);
	});

	it("an edit the window makes is finished at once, even at the caret", () => {
		const box = make();
		box.edit({ from: 0, to: 0, insert: "tiles #home" });
		expect(pieces(box.read)).toEqual(["#home"]);
	});

	it("reads again when what it knows changes, without an edit", () => {
		const box = make();
		box.setText("status:draft tiles");
		expect(pieces(box.read)).toEqual(["status:draft"]);
		box.setReader(readerContext({ known: () => false, scopes: [], scopeJoin: "any" }));
		expect(pieces(box.read)).toEqual([]);
	});

	it("a caret move with nothing being typed does not read again", () => {
		const box = make();
		box.setText("tiles #home ");
		const before = box.read;
		box.view.dispatch({ selection: { anchor: 2 }, userEvent: "select" });
		box.view.dispatch({ selection: { anchor: 4 }, userEvent: "select" });
		expect(box.read).toBe(before);
	});

	it("the same text however it got there: typed key by key, pasted, or written", () => {
		const text = "kitchen status:draft or #home (tiles and grout) created:2026 ";
		const a = make();
		keys(a, text);
		const b = make();
		b.view.dispatch(b.view.state.replaceSelection(text), { userEvent: "input.paste" });
		const c = make();
		c.setText(text);
		expect(a.read?.tokens).toEqual(c.read?.tokens);
		expect(b.read?.tokens).toEqual(c.read?.tokens);
		expect(a.read?.tree).toEqual(c.read?.tree);
	});
});

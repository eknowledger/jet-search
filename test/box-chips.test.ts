import "./obsidian-mock";
import { cursorCharLeft, cursorCharRight, undo } from "@codemirror/commands";
import { describe, expect, it, vi } from "vitest";
import { Decoration } from "@codemirror/view";
import { mapShape, sameShape, selectChip, shapeOf } from "../src/modal/box-chips";
import { ChangeSet } from "@codemirror/state";
import { readSearch } from "../src/query/read";
import { SearchBox } from "../src/modal/search-box";
import { readerContext } from "../src/query/read";

const read = (t: string, c: typeof ctx, open?: { from: number; to: number }) => readSearch(t, c, open);
const ctx = readerContext({ known: (k) => k === "status", scopes: [], scopeJoin: "any" });
const make = (text = "") => {
	const box = new SearchBox(document.body.createDiv(), {
		placeholder: "",
		attrs: {},
		on: {
			edited: () => {},
			moved: () => {},
			clicked: () => {},
			removeAt: () => {},
			keydown: () => {},
			scrolled: () => {},
		},
	});
	box.setReader(ctx);
	if (text) box.setText(text);
	return box;
};
const chips = (box: SearchBox) =>
	[...box.view.contentDOM.querySelectorAll<HTMLElement>(".jet-ichip")].map((c) => c.getAttribute("aria-label"));
const marks = (box: SearchBox, cls: string) =>
	[...box.view.contentDOM.querySelectorAll(`.${cls}`)].map((c) => c.textContent);
const keys = (box: SearchBox, text: string) => {
	for (const ch of text) box.view.dispatch(box.view.state.replaceSelection(ch), { userEvent: "input.type" });
};

describe("chips in the box's text", () => {
	it("draws each finished filter as a chip in its place; the text stays as typed", () => {
		const box = make("kitchen #home status:draft tiles");
		expect(chips(box)).toEqual(["tagged #home", "status draft"]);
		expect(box.text).toBe("kitchen #home status:draft tiles");
	});

	it("a letter typed onto the piece being typed moves its tint with it: nothing is drawn again", () => {
		const box = make();
		keys(box, "kitchen #ho");
		const tint = box.view.contentDOM.querySelector(".jet-q-typing");
		// Drawings made by the box's own chips (the editor makes some of its own on every update).
		const ours: string[] = [];
		const set = Decoration.set.bind(Decoration);
		const built = vi.spyOn(Decoration, "set").mockImplementation((...a: Parameters<typeof Decoration.set>) => {
			if (new Error().stack?.includes("box-chips.ts")) ours.push("drawn");
			return set(...a);
		});
		keys(box, "m");
		expect(ours).toEqual([]);
		built.mockRestore();
		expect(marks(box, "jet-q-typing")).toEqual(["#hom"]);
		expect(box.view.contentDOM.querySelector(".jet-q-typing")).toBe(tint);
		// A chip and a joiner stay as drawn while the word after them is typed.
		keys(box, "e or status:draft tiles");
		const chip = box.view.contentDOM.querySelector(".jet-ichip");
		const join = box.view.contentDOM.querySelector(".jet-q-join");
		keys(box, "x");
		expect(box.view.contentDOM.querySelector(".jet-ichip")).toBe(chip);
		expect(box.view.contentDOM.querySelector(".jet-q-join")).toBe(join);
		expect(chips(box)).toEqual(["tagged #home", "status draft"]);
	});

	it("the shape of what is drawn, moved by an edit, is the next one's when only a typed piece grew", () => {
		const r1 = read("kitchen #ho", ctx, { from: 11, to: 11 });
		const r2 = read("kitchen #hom", ctx, { from: 12, to: 12 });
		const typed = ChangeSet.of({ from: 11, insert: "m" }, 11);
		expect(sameShape(mapShape(shapeOf(r1, "icons", null), typed), shapeOf(r2, "icons", null))).toBe(true);
		// Finished, the piece is a chip: another shape.
		const r3 = read("kitchen #hom ", ctx);
		const space = ChangeSet.of({ from: 12, insert: " " }, 12);
		expect(sameShape(mapShape(shapeOf(r2, "icons", null), space), shapeOf(r3, "icons", null))).toBe(false);
	});

	it("a piece being typed is tinted text, not a chip, until it is finished", () => {
		const box = make();
		keys(box, "kitchen #ho");
		expect(chips(box)).toEqual([]);
		expect(marks(box, "jet-q-typing")).toEqual(["#ho"]);
		keys(box, "me ");
		expect(chips(box)).toEqual(["tagged #home"]);
		expect(marks(box, "jet-q-typing")).toEqual([]);
	});

	it("joiners that join are tinted, an offered one (between plain words only) is dotted, brackets tinted, a miss underlined", () => {
		const box = make("#home or (tiles and grout) created:past 2024");
		expect(marks(box, "jet-q-join")).toEqual(["or", "and"]);
		expect(marks(box, "jet-q-br")).toEqual(["(", ")"]);
		expect(marks(box, "jet-q-miss")).toEqual(["created:past 2024"]);
		const plain = make("bread or butter");
		expect(marks(plain, "jet-q-offer")).toEqual(["or"]);
	});

	it("undoing a ⌫ leaves the piece being typed, as it was before the ⌫", () => {
		const box = make();
		keys(box, "status:draft");
		const at = box.view.state.selection.main.head;
		box.view.dispatch({ changes: { from: at - 1, to: at }, userEvent: "delete.backward" });
		expect(box.text).toBe("status:draf");
		expect(undo(box.view)).toBe(true);
		expect(box.text).toBe("status:draft");
		expect(chips(box)).toEqual([]);
		expect(box.read?.typing).toBe(true);
	});

	it("the caret steps over a chip as one character", () => {
		const box = make("#home tiles");
		box.select(5);
		cursorCharLeft(box.view);
		expect(box.from).toBe(0);
		cursorCharRight(box.view);
		expect(box.from).toBe(5);
	});

	it("the keys that move the caret step over a chip, as typed keys reach the box", () => {
		const mac = /Mac/u.test(navigator.platform);
		const box = make("tiles #home status:draft grout");
		const key = (k: string, mods: { shift?: boolean; alt?: boolean; mod?: boolean } = {}): boolean => {
			const e = new KeyboardEvent("keydown", {
				key: k,
				shiftKey: !!mods.shift,
				altKey: !!mods.alt,
				metaKey: !!mods.mod && mac,
				ctrlKey: !!mods.mod && !mac,
				bubbles: true,
				cancelable: true,
			});
			box.view.contentDOM.dispatchEvent(e);
			return e.defaultPrevented;
		};
		box.select(12);
		expect(key("ArrowLeft")).toBe(true);
		expect(box.from).toBe(11);
		key("ArrowLeft");
		expect(box.from).toBe(6);
		key("ArrowRight");
		expect(box.from).toBe(11);
		key("ArrowRight", { shift: true });
		expect([box.view.state.selection.main.anchor, box.view.state.selection.main.head]).toEqual([11, 12]);
		box.select(24);
		key("ArrowLeft", { shift: true });
		expect(box.view.state.selection.main.head).toBe(12);
		key("Home");
		expect(box.from).toBe(0);
		key("End");
		expect(box.from).toBe(box.text.length);
	});

	it("copies a selection holding chips as its text, as written", () => {
		const box = make("tiles #home status:draft grout");
		box.select(6, 24);
		const sel = box.view.state.selection.main;
		expect(box.view.state.sliceDoc(sel.from, sel.to)).toBe("#home status:draft");
	});

	it("⌘C and ⌘X put the selection on the clipboard as written; pasting it gives the same chips", () => {
		const box = make("tiles #home status:draft grout");
		box.focus();
		const clip = (type: "copy" | "cut"): string => {
			const data = new DataTransfer();
			box.view.contentDOM.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true }));
			return data.getData("text/plain");
		};
		box.select(6, 24);
		expect(clip("copy")).toBe("#home status:draft");
		expect(box.text).toBe("tiles #home status:draft grout");
		const cut = clip("cut");
		expect(cut).toBe("#home status:draft");
		expect(box.text).toBe("tiles  grout");
		const again = make();
		again.view.dispatch(again.view.state.replaceSelection(`${cut} `), { userEvent: "input.paste" });
		expect(chips(again)).toEqual(chips(make("#home status:draft ")));
		expect(chips(again)).toHaveLength(2);
	});

	it("says icons by default, the key only where the icon cannot tell; or the key in words", () => {
		const box = make("#home status:draft");
		const parts = () =>
			[...box.view.contentDOM.querySelectorAll(".jet-ichip")].map((c) =>
				[...c.querySelectorAll(".jet-fh, .jet-fv")].map((x) => x.textContent).join(" "),
			);
		// Beside the tag icon, the tag without its #.
		expect(parts()).toEqual(["home", "status draft"]);
		expect(box.view.contentDOM.querySelectorAll(".jet-ichip .jet-fi")).toHaveLength(2);
		box.setFace("text");
		expect(parts()).toEqual(["tagged #home", "status draft"]);
		expect(box.view.contentDOM.querySelectorAll(".jet-ichip .jet-fi")).toHaveLength(0);
	});

	it("is read out as its phrase, its parts hidden", () => {
		const box = make("#home");
		const c = box.view.contentDOM.querySelector(".jet-ichip");
		expect(c?.getAttribute("role")).toBe("img");
		expect([...(c?.children ?? [])].every((x) => x.getAttribute("aria-hidden") === "true")).toBe(true);
	});

	it("a selected chip is drawn selected, and lets go when the text changes", () => {
		const box = make("#home tiles");
		box.view.dispatch({ effects: selectChip.of(0) });
		expect(box.view.contentDOM.querySelector(".jet-ichip.is-selected")).not.toBeNull();
		keys(box, "x");
		expect(box.view.contentDOM.querySelector(".jet-ichip.is-selected")).toBeNull();
	});

	it("draws the same chips however the text came: typed, pasted or written", () => {
		const text = "kitchen status:draft or #home (tiles and grout) created:2026 ";
		const a = make();
		keys(a, text);
		const b = make();
		b.view.dispatch(b.view.state.replaceSelection(text), { userEvent: "input.paste" });
		const c = make(text);
		expect(chips(a)).toEqual(chips(c));
		expect(chips(b)).toEqual(chips(c));
		expect(chips(c)).toEqual(["status draft", "tagged #home", "created 2026"]);
	});
});

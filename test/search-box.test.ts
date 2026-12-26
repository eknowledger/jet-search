import "./obsidian-mock";
import { redo, undo } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { BoxKeeper, flatten, SearchBox } from "../src/modal/search-box";

const make = (placeholder = "Search notes…") => {
	const parent = document.body.createDiv();
	const heard: string[] = [];
	const box = new SearchBox(parent, {
		placeholder,
		attrs: { role: "combobox", "aria-controls": "jet-list", "aria-expanded": "true", "aria-autocomplete": "list" },
		on: {
			edited: () => heard.push(`edited:${box.text}`),
			moved: () => heard.push(`moved:${box.from}`),
			keydown: (e) => heard.push(`key:${e.key}`),
			scrolled: () => heard.push("scrolled"),
			clicked: () => heard.push("clicked"),
		},
	});
	return { box, heard, parent };
};

/** An edit you make: typing (or `userEvent`) over `from`…`to`. */
const typeIn = (box: SearchBox, insert: string, from = box.from, to = box.to, userEvent = "input.type"): void => {
	box.select(from, to);
	box.view.dispatch(box.view.state.replaceSelection(insert), { userEvent });
};

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe("the search box", () => {
	it("is a one-line editor with the box's class, empty at first", () => {
		const { box, parent } = make();
		expect(box.text).toBe("");
		expect(box.view.dom.classList.contains("jet-q")).toBe(true);
		expect(box.view.dom.parentElement).toBe(parent);
	});

	it("hears an edit you make, once, after the text holds it", () => {
		const { box, heard } = make();
		typeIn(box, "kit");
		expect(heard).toEqual(["edited:kit"]);
	});

	it("hears text typed into the page, as the editor reads it from there", async () => {
		const { box, heard } = make();
		box.setText("kitche");
		const line = box.view.contentDOM.querySelector(".cm-line");
		if (!line) throw new Error("no line");
		line.textContent = "kitchen";
		await tick();
		expect(box.text).toBe("kitchen");
		expect(heard).toEqual(["edited:kitchen"]);
	});

	it("does not hear the text the window writes, and puts the caret at its end", () => {
		const { box, heard } = make();
		box.setText("budget tracker");
		expect(heard).toEqual([]);
		expect(box.text).toBe("budget tracker");
		expect([box.from, box.to]).toEqual([14, 14]);
		box.setText("budget", 3);
		expect([box.from, box.to]).toEqual([3, 3]);
	});

	it("leaves the caret where it is when the window writes the same text", () => {
		const { box } = make();
		box.setText("kitchen tiles");
		box.select(4);
		box.setText("kitchen tiles");
		expect(box.from).toBe(4);
	});

	it("undoes your edits, heard as edits", () => {
		const { box, heard } = make();
		typeIn(box, "kitchen");
		heard.length = 0;
		expect(undo(box.view)).toBe(true);
		expect(box.text).toBe("");
		expect(heard).toEqual(["edited:"]);
	});

	it("starts undo again from text the window wrote, as an input does", () => {
		const { box } = make();
		typeIn(box, "#home ");
		box.setText(" ");
		expect(undo(box.view)).toBe(false);
		expect(box.text).toBe(" ");
		typeIn(box, "x");
		expect(undo(box.view)).toBe(true);
		expect(box.text).toBe(" ");
	});

	it("hears the caret you move as a move, not an edit", () => {
		const { box, heard } = make();
		box.setText("kitchen tiles");
		box.view.dispatch({ selection: { anchor: 3 }, userEvent: "select" });
		box.view.dispatch({ selection: { anchor: 5 }, userEvent: "select.pointer" });
		// The window's own moves are not heard.
		box.select(1);
		expect(heard).toEqual(["moved:3", "moved:5"]);
	});

	it("hears a move only when the caret, or the selection's start, moved", () => {
		const { box, heard } = make();
		box.setText("kitchen tiles");
		box.select(3);
		box.view.dispatch({ selection: { anchor: 3, head: 7 }, userEvent: "select.pointer" });
		box.view.dispatch({ selection: { anchor: 3, head: 9 }, userEvent: "select.pointer" });
		expect(heard).toEqual([]);
		box.view.dispatch({ selection: { anchor: 3, head: 1 }, userEvent: "select" });
		expect(heard).toEqual(["moved:1"]);
	});

	it("drops line breaks from text the window writes, as an input's value does", () => {
		const { box } = make();
		box.setText("kitchen\nreno\r\n");
		expect(box.text).toBe("kitchenreno");
		expect(box.from).toBe(11);
	});

	it("hears the keys that reach it, and its text scrolling", () => {
		const { box, heard } = make();
		box.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
		box.view.scrollDOM.dispatchEvent(new Event("scroll"));
		expect(heard).toContain("key:x");
		expect(heard).toContain("scrolled");
	});

	it("binds only undo and redo of the history's keys", () => {
		const { box } = make();
		// Mod is ⌘ on a Mac and Ctrl elsewhere: whichever the editor reads here.
		const mac = /Mac/u.test(navigator.platform);
		const press = (key: string): boolean => {
			const e = new KeyboardEvent("keydown", {
				key,
				metaKey: mac,
				ctrlKey: !mac,
				bubbles: true,
				cancelable: true,
			});
			box.view.contentDOM.dispatchEvent(e);
			return e.defaultPrevented;
		};
		typeIn(box, "kitchen");
		expect(press("u")).toBe(false);
		expect(box.text).toBe("kitchen");
		expect(press("z")).toBe(true);
		expect(box.text).toBe("");
	});

	it("is made again in the document of a window it moves to (a pop-out), with its text, in its place", () => {
		const { box, parent, heard } = make();
		typeIn(box, "kitchen");
		const before = box.view;
		// A pop-out: another window, with its own document.
		const win = new Window() as unknown as typeof window;
		const other = win.document;
		other.body.append(other.adoptNode(parent));
		// What the editor books from now on: frames and the page's selection, on the pop-out's window.
		const frames = vi.spyOn(win, "requestAnimationFrame");
		const mainFrames = vi.spyOn(window, "requestAnimationFrame");
		const listens = vi.spyOn(other, "addEventListener");
		box.shownIn(other);
		box.place("t", [[0, 0]], () => {});
		expect(frames).toHaveBeenCalled();
		expect(mainFrames).not.toHaveBeenCalled();
		expect(listens.mock.calls.map((c) => c[0])).toContain("selectionchange");
		expect(box.view).not.toBe(before);
		expect(box.view.root).toBe(other);
		expect(box.view.dom.parentElement).toBe(parent);
		expect(parent.querySelectorAll(".jet-q")).toHaveLength(1);
		expect(box.text).toBe("kitchen");
		expect(undo(box.view)).toBe(true);
		heard.length = 0;
		typeIn(box, "x");
		expect(heard).toEqual(["edited:x"]);
		box.shownIn(other);
		expect(box.view.root).toBe(other);
		mainFrames.mockRestore();
	});

	it("keeps a phone keyboard's capitals and autocorrect, as a text input has them", () => {
		const { box } = make();
		expect(box.view.contentDOM.getAttribute("autocorrect")).toBe("on");
		expect(box.view.contentDOM.getAttribute("autocapitalize")).toBe("sentences");
		expect(box.view.contentDOM.getAttribute("spellcheck")).toBe("false");
	});

	it("keeps one line: a pasted line break is a space, the ones at the end are dropped", () => {
		const { box, heard } = make();
		typeIn(box, "kitchen\nreno\r\nvation\n\n", 0, 0, "input.paste");
		expect(box.text).toBe("kitchen reno vation");
		expect(box.from).toBe(19);
		expect(heard).toEqual(["edited:kitchen reno vation"]);
	});

	it("writes nothing for ↵ typed as a line break", () => {
		const { box, heard } = make();
		box.setText("kitchen");
		box.select(3);
		typeIn(box, "\n");
		expect(box.text).toBe("kitchen");
		expect(box.from).toBe(3);
		expect(heard).toEqual([]);
	});

	it("reads a line break the way a text input does", () => {
		expect(flatten("a\nb")).toBe("a b");
		expect(flatten("a\r\nb\rc")).toBe("a b c");
		expect(flatten("a\n\n")).toBe("a");
		expect(flatten("\n")).toBe("");
		expect(flatten("a\n\nb")).toBe("a  b");
	});

	it("selects all, and reads the selection's ends", () => {
		const { box } = make();
		box.setText("site notes");
		box.selectAll();
		expect([box.from, box.to]).toEqual([0, 10]);
		box.select(8, 2);
		expect([box.from, box.to]).toEqual([2, 8]);
	});

	it("is read out as the search's combobox, named by its placeholder", () => {
		const { box } = make();
		const c = box.view.contentDOM;
		expect(c.getAttribute("role")).toBe("combobox");
		expect(c.getAttribute("aria-controls")).toBe("jet-list");
		expect(c.getAttribute("aria-expanded")).toBe("true");
		expect(c.getAttribute("aria-autocomplete")).toBe("list");
		expect(c.getAttribute("aria-multiline")).toBe("false");
		expect(c.getAttribute("aria-label")).toBe("Search notes…");
		box.placeholder = "Search in Cobalt…";
		expect(c.getAttribute("aria-label")).toBe("Search in Cobalt…");
		expect(box.view.dom.querySelector(".cm-placeholder")?.textContent).toBe("Search in Cobalt…");
	});

	it("names the list's selected row, and lets go of it", () => {
		const { box } = make();
		const c = box.view.contentDOM;
		box.setActive("jet-row-2");
		expect(c.getAttribute("aria-activedescendant")).toBe("jet-row-2");
		box.setActive(null);
		expect(c.hasAttribute("aria-activedescendant")).toBe(false);
	});

	it("names a row without an editor update: the screen reader's row is no edit of the box", () => {
		const { box, heard } = make();
		typeIn(box, "kitchen");
		heard.length = 0;
		const state = box.view.state;
		const update = vi.spyOn(box.view, "update");
		box.setActive("jet-row-1");
		box.setActive("jet-row-2");
		box.setActive(null);
		box.setActive("jet-row-0");
		expect(update).not.toHaveBeenCalled();
		expect(box.view.state).toBe(state);
		expect(box.active).toBe("jet-row-0");
		expect(box.view.contentDOM.getAttribute("aria-activedescendant")).toBe("jet-row-0");
		expect(heard).toEqual([]);
		// The editor's own attributes change and its text is written: the row stays named.
		box.placeholder = "Search in Cobalt…";
		box.setControls("jet-list jet-wn-offers");
		box.setText("kitchen tiles");
		typeIn(box, "s");
		expect(box.view.contentDOM.getAttribute("aria-activedescendant")).toBe("jet-row-0");
	});

	it("keeps naming its row when it is made again in a pop-out's document", () => {
		const { box, parent } = make();
		box.setActive("jet-row-3");
		const win = new Window() as unknown as typeof window;
		const other = win.document;
		other.body.append(other.adoptNode(parent));
		box.shownIn(other);
		expect(box.active).toBe("jet-row-3");
		expect(box.view.contentDOM.getAttribute("aria-activedescendant")).toBe("jet-row-3");
		box.setActive(null);
		expect(box.view.contentDOM.hasAttribute("aria-activedescendant")).toBe(false);
	});

	it("places marks at text positions in its next measure, from its parent's left edge", async () => {
		const { box, parent } = make();
		box.setText("budget or kitchen");
		parent.getBoundingClientRect = () => ({ left: 100 }) as DOMRect;
		box.view.coordsAtPos = (pos: number) => ({ left: 120 + 9 * pos, right: 120 + 9 * pos, top: 0, bottom: 20 });
		const got: unknown[] = [];
		box.place("t", [[7, 9]], (s) => got.push(s));
		expect(got).toEqual([]);
		box.view.measure();
		expect(got).toEqual([[{ left: 20 + 63, width: 18 }]]);
	});

	it("lets go of the editor when closed", () => {
		const { box, parent } = make();
		box.destroy();
		expect(parent.querySelector(".jet-q")).toBe(null);
	});
});

describe("one box for every window", () => {
	const events = (log: string[], who: string) => ({
		edited: () => log.push(`${who} edited`),
		moved: () => log.push(`${who} moved`),
		clicked: () => log.push(`${who} clicked`),
		keydown: () => log.push(`${who} key`),
		scrolled: () => log.push(`${who} scrolled`),
	});
	const attrs = { role: "combobox" };

	it("is made at the first window and given to the next one, moved into its row", () => {
		const keeper = new BoxKeeper();
		const log: string[] = [];
		const one = document.body.createDiv();
		const a = keeper.take(one, { placeholder: "Search notes…", attrs, on: events(log, "one") });
		const two = document.body.createDiv();
		const b = keeper.take(two, { placeholder: "Search in this note…", attrs, on: events(log, "two") });
		expect(b).toBe(a);
		expect(b.view.dom.parentElement).toBe(two);
		expect(one.querySelector(".jet-q")).toBe(null);
		keeper.destroy();
	});

	it("names the lists each window gives it, and changes them only when they change", () => {
		const keeper = new BoxKeeper();
		const content = (b: SearchBox) => b.view.contentDOM;
		const a = keeper.take(document.body.createDiv(), {
			placeholder: "Search notes…",
			attrs,
			controls: "jet-list",
			on: events([], "one"),
		});
		expect(content(a).getAttribute("aria-controls")).toBe("jet-list");
		// The next window offers the row above its list: the box names both.
		const b = keeper.take(document.body.createDiv(), {
			placeholder: "Search notes…",
			attrs,
			controls: "jet-list jet-wn-offers",
			on: events([], "two"),
		});
		expect(content(b).getAttribute("aria-controls")).toBe("jet-list jet-wn-offers");
		// The row goes (its ×): the list alone again.
		b.setControls("jet-list");
		expect(content(b).getAttribute("aria-controls")).toBe("jet-list");
		// A window that names what the box already names changes nothing.
		const spy = vi.spyOn(b.view, "dispatch");
		keeper.take(document.body.createDiv(), {
			placeholder: "Search notes…",
			attrs,
			controls: "jet-list",
			on: events([], "three"),
		});
		expect(spy.mock.calls.some(([tr]) => (tr as { effects?: unknown[] }).effects?.length)).toBe(false);
		keeper.destroy();
	});

	it("says which row it names", () => {
		const { box } = make();
		expect(box.active).toBe(null);
		box.setActive("jet-wn-offer");
		expect(box.active).toBe("jet-wn-offer");
		expect(box.view.contentDOM.getAttribute("aria-activedescendant")).toBe("jet-wn-offer");
	});

	it("comes to a new window empty: no text, the caret at the start, no undo, no row named, its placeholder", () => {
		const keeper = new BoxKeeper();
		const a = keeper.take(document.body.createDiv(), {
			placeholder: "Search notes…",
			attrs,
			on: events([], "one"),
		});
		typeIn(a, "kitchen tiles");
		a.select(2, 7);
		a.setActive("jet-row-3");
		const b = keeper.take(document.body.createDiv(), {
			placeholder: "Search in this note…",
			attrs,
			on: events([], "two"),
		});
		expect(b.text).toBe("");
		expect([b.from, b.to]).toEqual([0, 0]);
		expect(undo(b.view)).toBe(false);
		expect(b.text).toBe("");
		expect(b.view.contentDOM.hasAttribute("aria-activedescendant")).toBe(false);
		expect(b.placeholder).toBe("Search in this note…");
		expect(b.view.contentDOM.getAttribute("aria-label")).toBe("Search in this note…");
		keeper.destroy();
	});

	it("empties when its window lets go of it, off the page, so the next window only takes it", () => {
		const keeper = new BoxKeeper();
		const on = events([], "one");
		const box = keeper.take(document.body.createDiv(), { placeholder: "", attrs, on });
		typeIn(box, "kitchen");
		box.setActive("jet-row-1");
		undo(box.view);
		box.release(on);
		expect(box.view.dom.isConnected).toBe(false);
		expect([box.text, box.from, box.to]).toEqual(["", 0, 0]);
		expect(undo(box.view)).toBe(false);
		expect(redo(box.view)).toBe(false);
		expect(box.view.contentDOM.hasAttribute("aria-activedescendant")).toBe(false);
		keeper.destroy();
	});

	it("is emptied when taken after something wrote to it once its window let go", () => {
		const keeper = new BoxKeeper();
		const on = events([], "one");
		const box = keeper.take(document.body.createDiv(), { placeholder: "", attrs, on });
		box.release(on);
		box.setActive("jet-row-4");
		box.setText("late");
		keeper.take(document.body.createDiv(), { placeholder: "", attrs, on: events([], "two") });
		expect(box.text).toBe("");
		expect(box.view.contentDOM.hasAttribute("aria-activedescendant")).toBe(false);
		keeper.destroy();
	});

	it("is emptied when taken while another window still holds it", () => {
		const keeper = new BoxKeeper();
		const box = keeper.take(document.body.createDiv(), { placeholder: "", attrs, on: events([], "one") });
		typeIn(box, "kitchen");
		keeper.take(document.body.createDiv(), { placeholder: "", attrs, on: events([], "two") });
		expect(box.text).toBe("");
		expect(undo(box.view)).toBe(false);
		keeper.destroy();
	});

	it("tells only the window that holds it; a closed window letting go late takes nothing from the next", () => {
		const keeper = new BoxKeeper();
		const log: string[] = [];
		const onOne = events(log, "one");
		const box = keeper.take(document.body.createDiv(), { placeholder: "", attrs, on: onOne });
		box.release(onOne);
		typeIn(box, "a");
		expect(log).toEqual([]);
		const row = document.body.createDiv();
		const onTwo = events(log, "two");
		keeper.take(row, { placeholder: "", attrs, on: onTwo });
		// The first window closes after the second took the box: the box stays where it is.
		box.release(onOne);
		typeIn(box, "b");
		expect(log).toEqual(["two edited"]);
		expect(box.view.dom.parentElement).toBe(row);
		keeper.destroy();
	});

	it("ends when Jet is turned off, and the next window gets a new one", () => {
		const keeper = new BoxKeeper();
		const a = keeper.take(document.body.createDiv(), { placeholder: "", attrs, on: events([], "one") });
		keeper.destroy();
		expect(a.view.dom.isConnected).toBe(false);
		const b = keeper.take(document.body.createDiv(), { placeholder: "", attrs, on: events([], "two") });
		expect(b).not.toBe(a);
		keeper.destroy();
	});
});

describe("undo by runs of one kind of edit, as in a text field", () => {
	/** Each character typed as its own edit, as keys come; `at`: the time the run starts. */
	const keys = (box: SearchBox, text: string, at?: number) => {
		for (const ch of text)
			box.view.dispatch(box.view.state.replaceSelection(ch), {
				userEvent: "input.type",
				...(at === undefined ? {} : { annotations: Transaction.time.of(at) }),
			});
	};
	/** ⌫ or ⌥⌫ before the caret, `n` characters, as the page deletes them: it labels the change as typing. */
	const deleteBack = (box: SearchBox, n: number, userEvent = "input.type") =>
		box.view.dispatch({ changes: { from: box.from - n, to: box.from }, userEvent });
	const steps = (box: SearchBox): string[] => {
		const out = [box.text];
		while (undo(box.view)) out.push(box.text);
		return out;
	};

	it("a run of typing is one step, and a pause starts the next", () => {
		const { box } = make();
		keys(box, "kit");
		expect(steps(box)).toEqual(["kit", ""]);
		const b = make().box;
		keys(b, "kit", 1000);
		keys(b, "chen", 3000);
		expect(steps(b)).toEqual(["kitchen", "kit", ""]);
	});

	it("⌫ after typing is a step of its own, and a run of ⌫ and ⌥⌫ is one, labelled as the page labels them", () => {
		for (const ev of ["input.type", "delete.backward"]) {
			const { box } = make();
			keys(box, "ab cd");
			deleteBack(box, 1, ev);
			deleteBack(box, 1, ev);
			deleteBack(box, 3, ev);
			keys(box, "x");
			expect(steps(box)).toEqual(["x", "", "ab cd", ""]);
		}
	});

	it("typing over a selection is a step of its own", () => {
		const { box } = make();
		keys(box, "kitchen");
		box.select(0, 7);
		keys(box, "t");
		keys(box, "iles");
		expect(steps(box)).toEqual(["tiles", "t", "kitchen", ""]);
	});

	it("a caret move ends a run", () => {
		const { box } = make();
		keys(box, "ab");
		box.select(0);
		box.select(2);
		keys(box, "cd");
		expect(steps(box)).toEqual(["abcd", "ab", ""]);
	});

	it("undo that brings deleted text back selects it; undo of typing leaves the caret", () => {
		const { box } = make();
		keys(box, "kitchen reno");
		deleteBack(box, 4);
		undo(box.view);
		expect([box.text, box.from, box.to]).toEqual(["kitchen reno", 8, 12]);
		undo(box.view);
		expect([box.text, box.from, box.to]).toEqual(["", 0, 0]);
		redo(box.view);
		redo(box.view);
		expect([box.text, box.from]).toEqual(["kitchen ", 8]);
	});

	it("a paste is one step, before typing and after it", () => {
		const { box } = make();
		keys(box, "ab");
		typeIn(box, "tiles", box.from, box.to, "input.paste");
		keys(box, "c");
		expect(steps(box)).toEqual(["abtilesc", "abtiles", "ab", ""]);
	});

	it("each edit the window makes is a step of its own, between runs of typing", () => {
		const { box } = make();
		keys(box, "ab");
		box.edit({ from: 2, to: 2, insert: " #home" });
		keys(box, "c");
		expect(steps(box)).toEqual(["ab #homec", "ab #home", "ab", ""]);
	});
});

describe("edits the window makes", () => {
	it("are undo steps of their own, not heard as typing, the caret after what was written", () => {
		const { box, heard } = make();
		typeIn(box, "kitchen");
		heard.length = 0;
		box.edit({ from: 7, to: 7, insert: " #home " });
		expect(box.text).toBe("kitchen #home ");
		expect(box.from).toBe(14);
		expect(heard).toEqual([]);
		expect(undo(box.view)).toBe(true);
		expect(box.text).toBe("kitchen");
	});

	it("put the caret where asked", () => {
		const { box } = make();
		box.setText("kitchen tiles");
		box.edit({ from: 0, to: 7, insert: "bath" }, 2);
		expect([box.text, box.from]).toEqual(["bath tiles", 2]);
	});
});

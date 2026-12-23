import { afterEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import { undo } from "@codemirror/commands";
import { type Entry, JetModal, type ModalHost } from "../src/modal/jet-modal";
import { reading } from "../src/modal/box-read";
import { BoxKeeper } from "../src/modal/search-box";
import { edit } from "./box";

// One search box for every opening: nothing of a search goes on to the next window.

const item = (path: string): Entry => ({
	type: "item",
	path,
	title: path,
	titleRanges: [],
	crumb: "",
	meta: "",
	icon: "file-text",
});

const host = (placeholder = "Search notes…") => {
	const lists: string[] = [];
	const closed: string[] = [];
	const h: ModalHost = {
		placeholder,
		list: (text, paint) => {
			lists.push(text);
			paint([{ type: "header", label: "Results", count: 2 }, item(`${text}-a.md`), item(`${text}-b.md`)]);
		},
		open: () => {},
		hints: () => [["↵", "Open"]],
		closed: (t) => closed.push(t),
		previewOn: () => false,
		setPreviewOn: () => {},
	};
	return { h, lists, closed };
};
const press = (m: JetModal, key: string) => (m.scope as unknown as { press(k: string): boolean }).press(key);

describe("the search box kept between openings", () => {
	const keeper = new BoxKeeper();
	afterEach(() => {
		keeper.destroy();
		document.body.replaceChildren();
	});

	it("is given the same reader by each opening of one host, so an opening reads nothing again", () => {
		const one = host();
		one.h.filters = {
			find: () => [],
			values: () => [],
			tags: () => [],
			keys: () => [["status", 3]],
			scopes: () => [],
			complete: () => null,
			fix: () => null,
			preview: () => [],
		};
		const m1 = new JetModal(new App() as never, one.h, "", keeper);
		m1.open();
		const ctx = m1.box.view.state.field(reading).ctx;
		m1.close();
		const m2 = new JetModal(new App() as never, one.h, "", keeper);
		let dispatched = 0;
		const dispatch = m2.box.view.dispatch.bind(m2.box.view);
		m2.box.view.dispatch = ((...a: Parameters<typeof dispatch>) => {
			dispatched++;
			dispatch(...a);
		}) as typeof dispatch;
		const before = dispatched;
		m2.box.setReader(ctx);
		m2.box.setFace("icons");
		expect(dispatched).toBe(before);
		m2.open();
		expect(m2.box.view.state.field(reading).ctx).toBe(ctx);
		m2.close();
	});

	it("comes to the next window empty, and hears only it", () => {
		const one = host();
		const m1 = new JetModal(new App() as never, one.h, "", keeper);
		m1.open();
		edit(m1, "kitchen");
		press(m1, "ArrowDown");
		m1.box.select(2, 5);
		m1.close();
		expect(one.closed).toEqual(["kitchen"]);
		// Closed, the window hears nothing more from the box.
		edit(m1, "late");
		expect(one.lists.at(-1)).toBe("kitchen");

		const two = host("Search in this note…");
		const m2 = new JetModal(new App() as never, two.h, "", keeper);
		m2.open();
		expect(m2.box).toBe(m1.box);
		expect(m2.box.text).toBe("");
		expect([m2.box.from, m2.box.to]).toEqual([0, 0]);
		expect(m2.box.placeholder).toBe("Search in this note…");
		expect(two.lists).toEqual([""]);
		// ⌘Z cannot bring the last search back.
		expect(undo(m2.box.view)).toBe(false);
		expect(m2.box.text).toBe("");
		// The row named for screen readers is this window's first row, not the last window's.
		expect(m2.box.view.contentDOM.getAttribute("aria-activedescendant")).toBe(
			m2.modalEl.querySelector(".jet-row.is-selected")?.id,
		);
		expect(m2.box.view.hasFocus).toBe(true);
		edit(m2, "tiles");
		expect(two.lists.at(-1)).toBe("tiles");
		expect(one.lists.at(-1)).toBe("kitchen");
		m2.close();
		expect(one.closed).toEqual(["kitchen"]);
		expect(two.closed).toEqual(["tiles"]);
	});

	it("takes a prefill selected, as a new box did", () => {
		const m1 = new JetModal(new App() as never, host().h, "", keeper);
		m1.open();
		edit(m1, "kitchen");
		m1.close();
		const m2 = new JetModal(new App() as never, host().h, "budget", keeper);
		m2.open();
		expect(m2.box.text).toBe("budget");
		expect([m2.box.from, m2.box.to]).toEqual([0, 6]);
		expect(undo(m2.box.view)).toBe(false);
	});

	it("sits in each window's own row, before its marks, and leaves the closed window", () => {
		const m1 = new JetModal(new App() as never, host().h, "", keeper);
		m1.open();
		m1.close();
		const m2 = new JetModal(new App() as never, host().h, "", keeper);
		m2.open();
		const row = m2.modalEl.querySelector(".jet-in");
		expect(m2.box.view.dom.parentElement).toBe(row);
		expect(m2.box.view.dom.nextElementSibling?.classList.contains("jet-ghostbox")).toBe(true);
		expect(m1.modalEl.querySelector(".jet-q")).toBe(null);
	});
});
